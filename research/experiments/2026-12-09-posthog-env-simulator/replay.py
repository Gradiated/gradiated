"""Teacher-forced replay: mock every tool call of a few held-out traces (or windows) with several models.

For each call the model sees the real history up to that call (not its own earlier mocks) and predicts
the response greedily. All models run in one sample-only session by hot-swapping weights: "base", an
exported artifact ("artifact:NAME@VER") or a training checkpoint ("checkpoint:ID"). On a windows build,
half the picks are later windows of long runs (history carried); carried turns are context, not mocked.

Writes a private JSON (ignored) for viz.py / replay_view.py.
Usage: python replay.py [--dataset DIR] [--out FILE] [--convs 3] [--models name=weights,...] [--max-cost 3]
"""
from __future__ import annotations

import argparse
import collections
import json
import os
from pathlib import Path

from grad import Grad

from train import DATASET, h, load

DEFAULT_MODELS = "base=base,sft=artifact:posthog-env-sim-qwen35-4b@2026-12-09-1"


def calls(c: dict) -> list[int]:
    return [k for k, t in enumerate(c["turns"]) if t.get("reason") != "carried"]


def pick(evals: list[dict], n: int) -> list[dict]:
    """Held-out traces/windows with 6-16 calls to mock and the most distinct tools, one per team."""
    pool = [c for c in evals if 6 <= len(calls(c)) <= 16 and c["est_tokens"] <= 26_000]
    pool.sort(key=lambda c: (-len({c["turns"][k]["label"] for k in calls(c)}), h("replay", c["task_run_id"])))
    late = n // 2 if any(c.get("window", 0) for c in pool) else 0
    out, teams = [], set()
    for want_late in [True] * late + [False] * (n - late):
        for c in pool:
            if c["team"] not in teams and bool(c.get("window", 0)) == want_late:
                out.append(c)
                teams.add(c["team"])
                break
    return out


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--dataset", default=str(DATASET), help="build whose eval.jsonl holds the held-out traces/windows")
    ap.add_argument("--out", default=str(DATASET.parent / "probe" / "replay.json"))
    ap.add_argument("--convs", type=int, default=3)
    ap.add_argument("--models", default=DEFAULT_MODELS, help="name=weights,... with base, artifact:NAME@VER or checkpoint:ID")
    ap.add_argument("--max-cost", type=float, default=3.0)
    ap.add_argument("--temps", default="", help="name=temperature;... (default 0 = greedy), e.g. stream_t1=1.0")
    args = ap.parse_args()
    models = dict(m.split("=", 1) for m in args.models.split(","))
    temps = {n: 0.0 for n in models} | {k: float(v) for k, v in (x.split("=", 1) for x in args.temps.split(";") if "=" in x)}
    convs = pick(load(Path(args.dataset) / "eval.jsonl"), args.convs)
    prompts = [(ci, k) for ci, c in enumerate(convs) for k in calls(c)]
    print(f"{len(convs)} sequences, {len(prompts)} calls: {collections.Counter(c['turns'][k]['label'] for ci, c in enumerate(convs) for k in calls(c))}", flush=True)
    client = Grad(api_key=os.environ.get("GRADIATED_API_KEY") or os.environ["AI_GATEWAY_GRADIATED_API_KEY"], timeout=120)
    mocks = {}
    with client.trainers.open_sampler(model="qwen/qwen3.5-4b", max_cost_usd=args.max_cost, name="posthog-env-sim-replay") as sampler:
        sampler.wait_ready(timeout_s=3600)
        futs = {name: sampler.sample([{"messages": convs[ci]["messages"][: 2 + 2 * k]} for ci, k in prompts],
                                     max_tokens=1024, temperature=temps[name], seed=7, thinking="off", weights=w)
                for name, w in models.items()}
        for name, fut in futs.items():
            mocks[name] = [(r.samples[0].text, r.samples[0].finish_reason) for r in fut.result().results]
        usage = dict(sampler.usage())
    out = {"usage": usage, "models": models, "temperatures": temps, "traces": []}
    for ci, c in enumerate(convs):
        turns = []
        for j, (cj, k) in enumerate(prompts):
            if cj != ci:
                continue
            t = {**c["turns"][k], "user": c["messages"][1 + 2 * k]["content"], "real": c["messages"][2 + 2 * k]["content"],
                 "mocks": {name: mocks[name][j][0] for name in models}, "finish": {name: mocks[name][j][1] for name in models}}
            for name in ("sft", "base"):  # keys viz.py reads
                if name in models:
                    t[name], t[f"{name}_finish"] = mocks[name][j]
            turns.append(t)
        out["traces"].append({"task_run_id": c["task_run_id"], "window": c.get("window", 0),
                              "carried_turns": len(c["turns"]) - len(calls(c)), "turns": turns})
    Path(args.out).parent.mkdir(parents=True, exist_ok=True)
    Path(args.out).write_text(json.dumps(out))
    print(f"wrote {args.out}; usage {usage}")


if __name__ == "__main__":
    main()
