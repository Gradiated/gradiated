"""The frozen world model: simulator prompts in the exact training format, batched sampling on Grad.

A rollout's history is in Anthropic Messages format, the same block structure as the archive, so the
simulator prompt is built by the training formatter itself: build_dataset.convert_run on the history up to
the pending call, then the last build_dataset.windows window (task prompt + ~8k carried history when the
run is long). Prompts from all active rollouts are micro-batched into one Grad sample op; a free render
checks each against the sequence limit and shrinks the carry when a prompt would not leave room to generate.
"""
from __future__ import annotations

import asyncio
import copy
import json
import os
import re
import time
from typing import Any

import common as C  # first: puts the simulator experiment (build_dataset) on sys.path
import build_dataset as B


BEST_RE = re.compile(r"step (\d+) eval/nll ([\d.]+)[^\n]*\n[^\n]*new best -> (ckpt_[0-9a-f]+)")


def resolve_weights(cfg: dict) -> str:
    """stream-best -> checkpoint:<lowest held-out NLL checkpoint of the streaming run>, from its state file or,
    when newer, its log (the state file is only rewritten every few steps); else checkpoint:/artifact: as given."""
    w = cfg["world_model"]["weights"]
    if w == "stream-best":
        best = json.loads(C.rpath(cfg["world_model"]["stream_state"]).read_text())["best"]
        log = C.rpath(cfg["world_model"]["stream_log"]) if cfg["world_model"].get("stream_log") else None
        if log and log.exists():
            for step, nll, ckpt in BEST_RE.findall(log.read_text(errors="replace")):
                if int(step) > best["step"]:
                    best = {"step": int(step), "nll": float(nll), "checkpoint": ckpt}
        return "checkpoint:" + best["checkpoint"]
    if w.startswith("ckpt_"):
        return "checkpoint:" + w
    if "@" in w and not w.startswith("artifact:"):
        return "artifact:" + w
    return w


def _strip(inp: Any, keys: set[str]) -> Any:
    return {k: v for k, v in inp.items() if k not in keys} if isinstance(inp, dict) and keys else inp


def archive_view(history: list[dict], partial: list[dict], pending_id: str, strip_args=(), blank_agent_text=False) -> list[dict]:
    """History up to and including the pending tool call, in archive form (what convert_run reads).
    history ends with the assistant message holding the pending call; partial holds the results already
    produced for that message's earlier calls."""
    keys = set(strip_args)
    msgs = copy.deepcopy(history[:-1])
    last = history[-1]
    blocks = []
    for b in last["content"]:
        blocks.append(b)
        if b.get("type") == "tool_use" and b.get("id") == pending_id:
            break
    else:
        raise ValueError(f"pending tool call {pending_id} not in the last assistant message")
    msgs.append({"role": "assistant", "content": copy.deepcopy(blocks)})
    if partial:
        msgs.append({"role": "user", "content": copy.deepcopy(partial)})
    for m in msgs:
        if m["role"] != "assistant" or isinstance(m["content"], str):
            continue
        out = []
        for b in m["content"]:
            if b.get("type") == "tool_use":
                b = dict(b, input=_strip(b.get("input"), keys))
            elif b.get("type") == "text" and blank_agent_text:
                continue
            out.append(b)
        m["content"] = out
    return msgs


def sim_conv(msgs: list[dict]) -> dict:
    row = {"replay_events": [{"event": "$ai_generation", "input": msgs}], "task_run_id": "rollout", "originating_team_id": "0"}
    conv = B.convert_run(row)
    if conv is None or conv["turns"][-1]["reason"] != "missing":
        raise ValueError("history has no unanswered tool call at its end")
    return conv


def window_prompt(conv: dict, window_est: float, carry_est: float) -> dict | None:
    """The last training-format window, ending with the pending call's user turn; None if even an empty
    window cannot hold the call."""
    k = len(conv["turns"]) - 1
    ws = B.windows(conv, budget=window_est, carry=carry_est)
    if not ws or ws[-1]["turns"][-1]["k"] != k:
        return None
    w = ws[-1]
    msgs = w["messages"][:-1]  # drop the pending call's empty response
    return {"messages": msgs, "k": k, "window": w["window"], "carried": sum(t.get("reason") == "carried" for t in w["turns"]),
            "est_tokens": w["est_tokens"], "hash": C.sha(C.canon(msgs))}


def build_prompt(history, partial, pending_id, wm_cfg: dict, carry: float | None = None) -> dict:
    conv = sim_conv(archive_view(history, partial, pending_id, wm_cfg.get("strip_args", ()), wm_cfg.get("blank_agent_text", False)))
    p = window_prompt(conv, wm_cfg["window_est"], wm_cfg["carry_est"] if carry is None else carry)
    return {"conv": conv, "prompt": p}


# ----------------------------------------------------------------------------- backends


class GradBackend:
    """One Grad sample-only session for the whole run; the frozen LoRA is hot-swapped per op."""

    def __init__(self, cfg: dict, weights: str):
        from grad import Grad

        C.load_env()
        self.client = Grad(api_key=os.environ.get("GRADIATED_API_KEY") or os.environ["AI_GATEWAY_GRADIATED_API_KEY"], timeout=300)
        wm = cfg["world_model"]
        self.cm = self.client.trainers.open_sampler(model=wm["base_model"], max_cost_usd=wm["max_cost_usd"], name="router-cf-world-model")
        self.sampler = self.cm.__enter__()
        self.sampler.wait_ready(timeout_s=3600)
        self.weights = weights

    def render_lengths(self, prompts: list[list[dict]]) -> list[int]:
        """Rendered length of each prompt plus an empty reply turn (free op). If rendering fails, a
        conservative character estimate (2.5 chars per token, below the 3.0 the windows use) stands in."""
        out = []
        for i in range(0, len(prompts), 16):
            chunk = prompts[i:i + 16]
            data = [{"messages": m + [{"role": "assistant", "content": ""}], "train_on": "all_assistant", "thinking": "off"} for m in chunk]
            try:
                out += [len(r.weights) for r in self.sampler.render(data).result().data]
            except Exception:  # noqa: BLE001
                self.render_failures = getattr(self, "render_failures", 0) + 1
                out += [int(sum(len(m["content"]) for m in p) / 2.5) + 8 * len(p) for p in chunk]
        return out

    def sample(self, prompts: list[list[dict]], max_tokens: int, temperature: float, seed: int) -> list[tuple[str, str]]:
        res = self.sampler.sample([{"messages": m} for m in prompts], max_tokens=max_tokens, temperature=temperature,
                                  seed=seed, thinking="off", weights=self.weights).result()
        return [(r.samples[0].text, r.samples[0].finish_reason) for r in res.results]

    def cost(self) -> float:
        return float(dict(self.sampler.usage()).get("cost_usd", 0) or 0)

    def close(self) -> None:
        self.cm.__exit__(None, None, None)


class FakeBackend:
    """Offline stand-in: deterministic text from the prompt, lengths from the training char estimate."""

    def __init__(self, fn=None, fail_times: int = 0):
        self.fn = fn or (lambda msgs: f"(simulated output {C.sha(msgs[-1]['content'], 8)})")
        self.batches: list[int] = []
        self.fail_times = fail_times
        self._cost = 0.0

    def render_lengths(self, prompts):
        return [int(sum(len(m["content"]) for m in p) / B.CHARS_PER_TOKEN) + 8 * len(p) for p in prompts]

    def sample(self, prompts, max_tokens, temperature, seed):
        if self.fail_times:
            self.fail_times -= 1
            raise RuntimeError("fake sampler failure")
        self.batches.append(len(prompts))
        self._cost += 0.002 * len(prompts)
        return [(self.fn(p), "stop") for p in prompts]

    def cost(self):
        return self._cost

    def close(self):
        pass


# ----------------------------------------------------------------------------- the batching client


class SimulatorError(RuntimeError):
    pass


class WorldModel:
    def __init__(self, cfg: dict, backend, ledger: C.Ledger | None = None, seed: int = 7):
        self.cfg, self.wm = cfg, cfg["world_model"]
        self.backend, self.ledger, self.seed = backend, ledger, seed
        self.queue: list[tuple[dict, asyncio.Future]] = []
        self.wake = asyncio.Event()
        self.task: asyncio.Task | None = None
        self.calls = 0
        self.last_cost = backend.cost()

    async def simulate(self, history, partial, pending_id) -> dict:
        built = build_prompt(history, partial, pending_id, self.wm)
        if built["prompt"] is None:
            return {"text": None, "overflow": True, "finish": "overflow"}
        fut = asyncio.get_running_loop().create_future()
        self.queue.append((built, fut))
        self.wake.set()
        if self.task is None or self.task.done():
            self.task = asyncio.create_task(self._loop())
        return await fut

    async def _loop(self) -> None:
        while self.queue:
            await asyncio.sleep(self.wm["batch_wait_s"])  # let concurrent rollouts add their calls
            batch, self.queue = self.queue[: self.wm["max_batch"]], self.queue[self.wm["max_batch"]:]
            t0 = time.monotonic()
            for attempt in range(4):
                try:
                    results = await asyncio.to_thread(self._run_batch, [b for b, _ in batch])
                    break
                except Exception as e:  # noqa: BLE001 - sampler/network errors: retry the whole batch
                    if attempt == 3:
                        for _, fut in batch:
                            if not fut.done():
                                fut.set_exception(SimulatorError(f"{type(e).__name__}: {e}"))
                        results = None
                        break
                    await asyncio.sleep(5 * 2 ** attempt)
            if results is None:
                continue
            cost = self.backend.cost()
            delta, self.last_cost = max(0.0, cost - self.last_cost), cost
            if self.ledger and delta:
                self.ledger.add("simulator", delta)
            dt = time.monotonic() - t0
            for (_, fut), r in zip(batch, results):
                if not fut.done():
                    fut.set_result(r | {"latency": round(dt, 3), "batch": len(batch), "cost_usd": delta / max(1, len(batch))})

    def _run_batch(self, built: list[dict]) -> list[dict]:
        """Fit every prompt (shrinking the carry if a render says it is too long), then one sample op."""
        limit = self.wm["max_seq"] - self.wm["max_tokens"] - 8
        prompts = [b["prompt"] for b in built]
        lengths = self.backend.render_lengths([p["messages"] for p in prompts])
        for i, n in enumerate(lengths):
            for carry in (self.wm["carry_est"] / 2, 0):
                if n <= limit:
                    break
                p = window_prompt(built[i]["conv"], self.wm["window_est"], carry)
                if p is None:
                    break
                prompts[i] = p
                n = self.backend.render_lengths([p["messages"]])[0]
            lengths[i] = n
        ok = [i for i, n in enumerate(lengths) if n <= limit]
        outs = self.backend.sample([prompts[i]["messages"] for i in ok], self.wm["max_tokens"], self.wm["temperature"],
                                   self.seed + self.calls) if ok else []
        self.calls += 1
        got = dict(zip(ok, outs))
        res = []
        for i, p in enumerate(prompts):
            meta = {"window": p["window"], "carried": p["carried"], "prompt_hash": p["hash"], "prompt_tokens": lengths[i], "k": p["k"]}
            if i in got:
                res.append({"text": got[i][0], "finish": got[i][1], "overflow": False, **meta})
            else:
                res.append({"text": None, "finish": "overflow", "overflow": True, **meta})
        return res

    async def close(self) -> None:
        if self.task:
            await asyncio.gather(self.task, return_exceptions=True)
        self.backend.close()
