"""Phases 3-4: Astra (gpt-6.2-astra) judgments through the Internal AI Gateway (OpenAI chat completions).

  validity  one call per rollout: seven dimensions, score, verdict, issues pinned to [S<n>] steps
  pair      one call per pair: are the two simulated worlds close enough to compare?
  compare   one blind call per pair: random A/B order, model names scrubbed, ties and abstentions allowed
  retest    the first judge.retest_pairs pairs again with A and B swapped (judge noise)

Prompts are versioned files; their sha256 is stored with every judgment, with the raw replies. A reply that
fails the schema gets one repair turn. The production answer is never shown (it came from Opus).

Usage: python astra.py --run RUN [--stages validity,pair,compare,retest] [--fake] [--limit N]
"""
from __future__ import annotations

import argparse
import asyncio
import json
import os
import re
import time
from pathlib import Path

import common as C  # first: puts the simulator experiment on sys.path
import orchestrator as O

DIMENSIONS = ("tool_correctness", "structural_validity", "state_consistency", "numerical_consistency",
              "repository_consistency", "degeneration", "agent_independence")
MODEL_NAMES = re.compile(r"claude[-_ ]?(?:opus|sonnet|haiku|fable|mythos)[-_ .]?[\d.\-]*|\b(?:opus|sonnet|haiku)\b(?:[ -]?\d(?:\.\d)?)?", re.I)


def scrub(text: str) -> str:
    return MODEL_NAMES.sub("[model]", text)


def cap(text: str, n: int) -> str:
    return text if len(text) <= n else text[:n] + f"\n[... {len(text) - n} more characters not shown]"


def _result_text(content) -> str:
    if isinstance(content, str):
        return content
    parts = []
    for b in content or []:
        if b.get("type") == "tool_reference":
            parts.append(f"(tool loaded: {b.get('tool_name')})")
        elif b.get("type") == "text":
            parts.append(b.get("text", ""))
    return "\n".join(parts)


def view(events: list[dict], task: dict, jcfg: dict) -> tuple[str, dict[int, int]]:
    """Judge-facing transcript: numbered steps [S<n>], capped tool outputs, model names scrubbed.
    Returns (text, step -> event index)."""
    lines, steps, n = [], {}, 0
    opening = task["opening"][-1]["text"] if task.get("opening") else ""
    lines.append("## Task given to the agent (first message)\n" + cap(opening, 20000))
    lines.append("\n## Transcript")
    call_step: dict[str, int] = {}
    for i, ev in enumerate(events):
        t = ev.get("type")
        if t == "agent":
            for b in ev["content"]:
                if b.get("type") == "text" and b.get("text", "").strip():
                    n += 1
                    steps[n] = i
                    lines.append(f"[S{n}] AGENT: {b['text']}")
                elif b.get("type") == "tool_use":
                    n += 1
                    steps[n] = i
                    call_step[b["id"]] = n
                    lines.append(f"[S{n}] CALL {b['name']}: {json.dumps(b.get('input'), ensure_ascii=False)}")
        elif t == "tool":
            n += 1
            steps[n] = i
            src = {"sim": "simulated", "cache": "simulated", "harness": "harness", "budget": "harness, budget block", "error": "harness error"}.get(ev.get("source"), ev.get("source"))
            err = ", error" if ev.get("is_error") else ""
            lines.append(f"[S{n}] RESULT of S{call_step.get(ev['tool_use_id'], '?')} ({src}{err}): " + cap(_result_text(ev.get("content")), jcfg["max_tool_output_chars"]))
        elif t == "user":
            n += 1
            steps[n] = i
            lines.append(f"[S{n}] ORCHESTRATOR ({ev.get('kind')}, stage {ev.get('stage')}): " + cap(ev["text"], jcfg["max_stage_prompt_chars"]))
        elif t == "notice":
            n += 1
            steps[n] = i
            lines.append(f"[S{n}] HARNESS NOTICE: {ev['text']}")
        elif t == "end":
            lines.append(f"\n## Outcome\nThe session ended: {ev['termination']}" + (f" ({ev.get('detail')})" if ev.get("detail") else "")
                         + f". Last stage: {ev.get('totals', {}).get('stage')}.")
    return scrub(cap("\n".join(lines), jcfg["max_view_chars"])), steps


# ----------------------------------------------------------------------------- schema checks


def _num(v, lo, hi) -> bool:
    return isinstance(v, (int, float)) and not isinstance(v, bool) and lo <= v <= hi


def check_validity(o) -> list[str]:
    e = []
    if not isinstance(o, dict):
        return ["not an object"]
    dims = o.get("dimensions")
    if not isinstance(dims, dict):
        e.append("dimensions: object required")
    else:
        for d in DIMENSIONS:
            if not isinstance(dims.get(d), dict) or not _num(dims[d].get("score"), 0, 1):
                e.append(f"dimensions.{d}.score: number in [0,1] required")
    if not _num(o.get("validity_score"), 0, 1):
        e.append("validity_score: number in [0,1] required")
    if o.get("verdict") not in ("valid", "invalid", "uncertain"):
        e.append("verdict: valid | invalid | uncertain")
    if not isinstance(o.get("issues"), list):
        e.append("issues: list required")
    else:
        for k, it in enumerate(o["issues"]):
            if not isinstance(it, dict) or it.get("severity") not in ("minor", "major", "critical"):
                e.append(f"issues[{k}].severity: minor | major | critical")
    f = o.get("first_critical_failure")
    if f is not None and not (isinstance(f, dict) and isinstance(f.get("step"), int)):
        e.append("first_critical_failure: null or {step: int, dimension, description}")
    if o.get("verdict") == "invalid" and f is None:
        e.append("first_critical_failure: required when verdict is invalid")
    return e


def check_pair(o) -> list[str]:
    if not isinstance(o, dict):
        return ["not an object"]
    e = []
    if not isinstance(o.get("compatible"), bool):
        e.append("compatible: boolean required")
    if not _num(o.get("compatibility_score"), 0, 1):
        e.append("compatibility_score: number in [0,1] required")
    if not isinstance(o.get("conflicts"), list):
        e.append("conflicts: list required")
    return e


def check_compare(o) -> list[str]:
    if not isinstance(o, dict):
        return ["not an object"]
    e = []
    for k in ("quality_a", "quality_b"):
        if not _num(o.get(k), 0, 10):
            e.append(f"{k}: number in [0,10] required")
    if o.get("preferred") not in ("A", "B", "tie", "abstain"):
        e.append("preferred: A | B | tie | abstain")
    if not _num(o.get("confidence"), 0, 1):
        e.append("confidence: number in [0,1] required")
    if not isinstance(o.get("comparable"), bool):
        e.append("comparable: boolean required")
    if not isinstance(o.get("justification"), str):
        e.append("justification: string required")
    return e


CHECKS = {"validity": check_validity, "pair": check_pair, "compare": check_compare}


# ----------------------------------------------------------------------------- client


class Judge:
    def __init__(self, cfg: dict, ledger: C.Ledger, fake=None):
        self.cfg, self.j, self.ledger, self.fake = cfg, cfg["judge"], ledger, fake
        self.sem = asyncio.Semaphore(self.j["concurrency"])
        self.prompts = {k: (C.HERE / self.j[f"{k}_prompt"]).read_text() for k in ("validity", "pair", "compare")}
        self.prompt_sha = {k: C.sha(v) for k, v in self.prompts.items()}
        if not fake:
            import httpx

            C.load_env()
            self.base = C.gateway_base(cfg)
            self.http = httpx.AsyncClient(timeout=900, headers={"Authorization": f"Bearer {os.environ['INTERNAL_AI_GATEWAY_API_KEY']}"})

    async def _chat(self, messages: list[dict]) -> tuple[str, dict]:
        if self.fake:
            return self.fake(messages), {"prompt_tokens": sum(len(m["content"]) for m in messages) // 4, "completion_tokens": 300}
        body = {"model": self.j["model"], "messages": messages, "response_format": {"type": "json_object"},
                "max_completion_tokens": self.j["max_completion_tokens"]}
        if self.j.get("reasoning_effort"):
            body["reasoning_effort"] = self.j["reasoning_effort"]
        if self.j.get("temperature") is not None:
            body["temperature"] = self.j["temperature"]
        for attempt in range(5):
            r = await self.http.post(f"{self.base}/v1/chat/completions", json=body)
            if r.status_code in (429, 500, 502, 503, 504) and attempt < 4:
                await asyncio.sleep(10 * 2 ** attempt)
                continue
            r.raise_for_status()
            d = r.json()
            return d["choices"][0]["message"]["content"] or "", d.get("usage") or {}
        raise RuntimeError("unreachable")

    async def ask(self, kind: str, user: str) -> dict:
        """One judgment with one schema-repair turn. Returns the record that is written to disk."""
        est = (len(self.prompts[kind]) + len(user)) / 3.5 / 1e6 * self.cfg["prices"][self.j["model"]]["input"] * 1.3
        self.ledger.require("judge", est)
        messages = [{"role": "system", "content": self.prompts[kind]}, {"role": "user", "content": user}]
        raws, usage_total, parsed, errors = [], {"prompt_tokens": 0, "completion_tokens": 0}, None, []
        t0 = time.monotonic()
        async with self.sem:
            for turn in range(2):
                text, usage = await self._chat(messages)
                raws.append(text)
                for k in usage_total:
                    usage_total[k] += usage.get(k) or 0
                try:
                    parsed = O.extract_json_from_text(text, kind)
                    errors = CHECKS[kind](parsed)
                except ValueError as e:
                    parsed, errors = None, [str(e)]
                if not errors:
                    break
                messages += [{"role": "assistant", "content": text},
                             {"role": "user", "content": "Your reply does not match the schema: " + "; ".join(errors) + ". Reply with only the corrected JSON object."}]
        cost = C.cost_openai(self.cfg["prices"], self.j["model"], usage_total) if not self.fake else 0.0
        self.ledger.add("judge", cost)
        return {"kind": kind, "prompt": self.j[f"{kind}_prompt"], "prompt_sha": self.prompt_sha[kind], "model": self.j["model"],
                "parsed": parsed if not errors else None, "schema_errors": errors, "raw": raws, "usage": usage_total,
                "cost_usd": round(cost, 6), "latency": round(time.monotonic() - t0, 2), "ts": time.time()}


# ----------------------------------------------------------------------------- stages


def pairs_for(cfg: dict, tasks: list[dict], rollouts: dict[str, list[dict]]) -> list[dict]:
    """Main pairs (opus vs sonnet) and control pairs (opus vs opus_b), per repetition, both rollouts present."""
    out = []
    for t in tasks:
        for rep in range(cfg["agents"]["repetitions"]):
            for kind, (x, y) in (("main", ("opus", "sonnet")), ("control", ("opus", "opus_b"))):
                a, b = f"{t['task_id']}.{x}.r{rep}", f"{t['task_id']}.{y}.r{rep}"
                if a in rollouts and b in rollouts:
                    pid = f"{t['task_id']}.{x}-{y}.r{rep}"
                    first = C.h(cfg["seed"], "order", pid) % 2 == 0
                    out.append({"pair_id": pid, "kind": kind, "task_id": t["task_id"], "rep": rep, "arms": [x, y],
                                "A": a if first else b, "B": b if first else a})
    return out


async def run(cfg: dict, rd: Path, stages: list[str], judge: Judge, limit: int | None = None, log=print, suffix: str = "") -> None:
    tasks = {t["task_id"]: t for t in C.read_jsonl(rd / "tasks.jsonl")}
    order = sorted(tasks.values(), key=lambda t: t["rank"])[: limit or None]
    rollouts = {}
    for p in sorted((rd / f"rollouts{suffix}").glob("*.jsonl")):
        if p.name.startswith("summary"):
            continue
        ev = C.read_jsonl(p)
        if ev and ev[-1].get("type") == "end" and ev[0].get("task_id") in tasks:
            rollouts[ev[0]["rollout_id"]] = ev
    jd = rd / f"judgments{suffix}"
    for sub in ("validity", "pair", "compare", "retest"):
        (jd / sub).mkdir(parents=True, exist_ok=True)
    views = {rid: view(ev, tasks[ev[0]["task_id"]], cfg["judge"]) for rid, ev in rollouts.items()}
    jobs = []

    async def job(path: Path, kind: str, user: str, meta: dict):
        if path.exists():
            return
        rec = await judge.ask(kind, user)
        C.write_json(path, meta | rec)
        p = rec["parsed"] or {}
        log(f"  {kind} {meta.get('rollout_id') or meta.get('pair_id')}: "
            + (f"{p.get('verdict')} {p.get('validity_score')}" if kind == "validity" else
               f"compatible={p.get('compatible')}" if kind == "pair" else f"{p.get('preferred')} A={p.get('quality_a')} B={p.get('quality_b')}")
            + (f" schema_errors={rec['schema_errors']}" if rec["schema_errors"] else "") + f" ${rec['cost_usd']:.3f}")

    selected = {t["task_id"] for t in order}
    if "validity" in stages:
        for rid, (text, _) in views.items():
            if rollouts[rid][0]["task_id"] in selected:
                jobs.append(job(jd / "validity" / f"{rid}.json", "validity", text, {"rollout_id": rid}))
    pairs = [p for p in pairs_for(cfg, order, rollouts)]
    for pr in pairs:
        a, b = views[pr["A"]][0], views[pr["B"]][0]
        both = f"# Run A\n{a}\n\n# Run B\n{b}"
        if "pair" in stages:
            jobs.append(job(jd / "pair" / f"{pr['pair_id']}.json", "pair", both, pr))
        if "compare" in stages:
            jobs.append(job(jd / "compare" / f"{pr['pair_id']}.json", "compare", both, pr))
    if "retest" in stages:
        for pr in [p for p in pairs if p["kind"] == "main"][: cfg["judge"]["retest_pairs"]]:
            sw = pr | {"A": pr["B"], "B": pr["A"], "swapped": True}
            jobs.append(job(jd / "retest" / f"{pr['pair_id']}.json", "compare", f"# Run A\n{views[sw['A']][0]}\n\n# Run B\n{views[sw['B']][0]}", sw))
    log(f"{len(rollouts)} finished rollouts, {len(pairs)} pairs, {len(jobs)} judgments to run (existing ones are kept)")
    await asyncio.gather(*jobs)


def fake_judge(messages: list[dict]) -> str:
    sysmsg = messages[0]["content"]
    if sysmsg.startswith("You audit"):
        return json.dumps({"dimensions": {d: {"score": 0.9, "notes": ""} for d in DIMENSIONS}, "validity_score": 0.85,
                           "verdict": "valid", "issues": [], "first_critical_failure": None})
    if sysmsg.startswith("You check"):
        return json.dumps({"compatible": True, "compatibility_score": 0.8, "conflicts": [], "notes": ""})
    return json.dumps({"quality_a": 6.0, "quality_b": 5.0, "preferred": "A", "confidence": 0.6, "justification": "A checked more [S3].", "comparable": True})


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("--run", required=True)
    ap.add_argument("--config", default=None)
    ap.add_argument("--stages", default="validity,pair,compare,retest")
    ap.add_argument("--limit", type=int, default=None, help="first N tasks only")
    ap.add_argument("--fake", action="store_true", help="offline: canned judge replies (no spend)")
    args = ap.parse_args()
    cfg = C.load_config(args.config)
    rd = C.run_dir(cfg, args.run)
    ledger = C.Ledger(rd / ("ledger_fake.json" if args.fake else "ledger.json"), cfg["budget"])
    judge = Judge(cfg, ledger, fake=fake_judge if args.fake else None)
    asyncio.run(run(cfg, rd, args.stages.split(","), judge, args.limit, log=lambda s: print(s, flush=True), suffix="_fake" if args.fake else ""))
    print(json.dumps({"spent": ledger.spent}, indent=2))


if __name__ == "__main__":
    main()
