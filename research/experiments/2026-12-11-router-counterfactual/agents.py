"""Candidate agents: Claude Opus 5.5 and Claude Sonnet 5.5 through the Internal AI Gateway (Anthropic Messages).

Both get the same system prompt, tools and limits; only the model differs. Adaptive thinking at the
configured effort, streamed, top-level automatic prompt caching. The history is append-only: every
response's content goes back unchanged (thinking blocks with their signatures), so preserved thinking holds.
No server-side model fallback: a refusal ends the rollout instead of mixing another model into it.

  python agents.py --check     # paid, a few cents: both models, effort, caching fields, ToolSearch deferred loading
"""
from __future__ import annotations

import argparse
import asyncio
import json
import os
import time

import common as C


def to_param(block) -> dict:
    """Response content block -> request block, field for field (what the API accepts back)."""
    d = block if isinstance(block, dict) else block.model_dump(mode="json", exclude_none=True)
    t = d.get("type")
    if t == "text":
        return {"type": "text", "text": d.get("text", "")}
    if t == "thinking":
        return {"type": "thinking", "thinking": d.get("thinking", ""), "signature": d.get("signature", "")}
    if t == "redacted_thinking":
        return {"type": "redacted_thinking", "data": d.get("data", "")}
    if t == "tool_use":
        return {"type": "tool_use", "id": d["id"], "name": d["name"], "input": d.get("input") or {}}
    return d


class AgentError(RuntimeError):
    def __init__(self, msg: str, retryable: bool):
        super().__init__(msg)
        self.retryable = retryable


class AgentClient:
    def __init__(self, cfg: dict, arm: str):
        import anthropic

        C.load_env()
        a = cfg["agents"]["arms"][arm]
        self.arm, self.model, self.effort = arm, a["model"], a["effort"]
        self.max_tokens = cfg["agents"]["max_tokens"]
        self.cache_control = {"type": "ephemeral", "ttl": cfg["agents"].get("cache_ttl", "5m")}
        self.prices = cfg["prices"]
        os.environ.pop("ANTHROPIC_API_KEY", None)  # the gateway takes a Bearer token, not x-api-key
        self.client = anthropic.AsyncAnthropic(base_url=C.gateway_base(cfg), auth_token=os.environ["INTERNAL_AI_GATEWAY_API_KEY"],
                                               max_retries=4, timeout=900)
        self.anthropic = anthropic

    async def call(self, system: str, tools: list[dict], messages: list[dict]) -> dict:
        a = self.anthropic
        t0 = time.monotonic()
        try:
            async with self.client.messages.stream(
                model=self.model, max_tokens=self.max_tokens, system=[{"type": "text", "text": system}], tools=tools,
                messages=messages, thinking={"type": "adaptive"}, output_config={"effort": self.effort},
                cache_control=self.cache_control,
            ) as stream:
                msg = await stream.get_final_message()
        except a.RateLimitError as e:
            raise AgentError(f"rate_limited: {e}", True) from e
        except a.InternalServerError as e:
            raise AgentError(f"server_error: {e}", True) from e
        except a.APIConnectionError as e:
            raise AgentError(f"connection: {e}", True) from e
        except a.APIStatusError as e:
            raise AgentError(f"http_{e.status_code}: {str(e)[:500]}", False) from e
        usage = msg.usage.model_dump(mode="json", exclude_none=True)
        return {
            "content": [to_param(b) for b in msg.content],
            "stop_reason": msg.stop_reason,
            "stop_details": msg.stop_details.model_dump(mode="json") if getattr(msg, "stop_details", None) else None,
            "usage": usage,
            "cost": C.cost_anthropic(self.prices, self.model, usage),
            "latency": round(time.monotonic() - t0, 3),
            "model": msg.model,
            "id": msg.id,
        }


class FakeAgent:
    """Offline stand-in: script(messages) -> (content blocks, stop_reason); fixed usage per call."""

    def __init__(self, arm: str, script, model: str = "claude-opus-5-5", prices: dict | None = None):
        self.arm, self.model, self.script = arm, model, script
        self.prices = prices or {model: {"input": 4.0, "cache_write": 5.0, "cache_write_1h": 8.0, "cache_read": 0.2, "output": 20.0}}
        self.calls = 0

    async def call(self, system, tools, messages) -> dict:
        self.calls += 1
        content, stop = self.script(messages)
        if isinstance(content, Exception):
            raise content
        usage = {"input_tokens": 100, "cache_creation_input_tokens": 0, "cache_read_input_tokens": 1000, "output_tokens": 200}
        return {"content": content, "stop_reason": stop, "stop_details": None, "usage": usage,
                "cost": C.cost_anthropic(self.prices, self.model, usage), "latency": 0.01, "model": self.model, "id": f"fake{self.calls}"}


# ----------------------------------------------------------------------------- model check (paid, tiny)


async def check(cfg: dict) -> dict:
    """Both models answer through the gateway with the run's settings, and ToolSearch loads a deferred tool."""
    import harness as H

    manifest = H.load_manifest()
    search = next(t for t in manifest["core"] if t["name"] == H.TOOL_SEARCH)
    exec_def = manifest["deferred"]["mcp__posthog__exec"]
    tools = [search, {"name": "mcp__posthog__exec", "description": exec_def["description"], "input_schema": exec_def["input_schema"], "defer_loading": True}]
    system = ("You test a tool harness. The following deferred tools are now available via ToolSearch. Their schemas are NOT loaded. "
              "Use ToolSearch with query \"select:<name>\" to load them:\nmcp__posthog__exec\n")
    out = {}
    for arm in ("opus", "sonnet"):
        agent = AgentClient(cfg, arm)
        msgs = [{"role": "user", "content": [{"type": "text", "text": "Load the PostHog exec tool, then run the command `tools` with it. Do nothing else."}]}]
        steps = []
        for _ in range(3):
            r = await agent.call(system, tools, msgs)
            steps.append({"stop": r["stop_reason"], "blocks": [b["type"] + (":" + b["name"] if b["type"] == "tool_use" else "") for b in r["content"]],
                          "usage": r["usage"], "cost": round(r["cost"], 5), "latency": r["latency"], "model": r["model"]})
            msgs.append({"role": "assistant", "content": r["content"]})
            uses = [b for b in r["content"] if b["type"] == "tool_use"]
            if not uses:
                break
            results = []
            for b in uses:
                if b["name"] == H.TOOL_SEARCH:
                    results.append({"type": "tool_result", "tool_use_id": b["id"], "content": H.tool_search(b["input"], tools)})
                else:
                    results.append({"type": "tool_result", "tool_use_id": b["id"], "content": "exec\nexecute-sql\nquery-trends"})
            msgs.append({"role": "user", "content": results + [{"type": "text", "text": H.TOOL_LOADED}]})
            if any(b["name"] == "mcp__posthog__exec" for b in uses):
                break
        out[arm] = {"steps": steps, "deferred_tool_called": any("tool_use:mcp__posthog__exec" in s["blocks"] for s in steps),
                    "cost": round(sum(s["cost"] for s in steps), 5)}
    return out


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("--check", action="store_true", help="paid model check (a few cents)")
    ap.add_argument("--config", default=None)
    args = ap.parse_args()
    if args.check:
        print(json.dumps(asyncio.run(check(C.load_config(args.config))), indent=2))


if __name__ == "__main__":
    main()
