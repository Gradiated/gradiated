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

from train import DATASET, h, islands, load

MAX_SEQ, MAX_NEW = 32_768, 1024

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


def pick_runs(evals: list[dict], n: int) -> list[dict]:
    """Whole held-out long runs: every window of n runs with 2-3 windows, one run per team, in window order."""
    by = collections.defaultdict(list)
    for c in evals:
        by[c.get("source_run", c["task_run_id"])].append(c)
    runs = [sorted(ws, key=lambda c: c["window"]) for ws in by.values() if 2 <= len(ws) <= 3 and sum(len(calls(c)) for c in ws) <= 40]
    runs.sort(key=lambda ws: (-len({c["turns"][k]["label"] for c in ws for k in calls(c)}), h("runs", ws[0]["task_run_id"])))
    out, teams = [], set()
    for ws in runs:
        if ws[0]["team"] not in teams:
            out += ws
            teams.add(ws[0]["team"])
        if len(teams) == n:
            break
    return out


def replay(convs: list[dict], models: dict[str, str], temps: dict[str, float], max_cost: float) -> dict:
    """Mock every non-carried call of these sequences with each model (hot-swapped in one sample-only
    session); a call whose prompt leaves no room to generate within max_seq_len is kept but skipped."""
    prompts = [(ci, k) for ci, c in enumerate(convs) for k in calls(c)]
    print(f"{len(convs)} sequences, {len(prompts)} calls: {collections.Counter(c['turns'][k]['label'] for ci, c in enumerate(convs) for k in calls(c))}", flush=True)
    client = Grad(api_key=os.environ.get("GRADIATED_API_KEY") or os.environ["AI_GATEWAY_GRADIATED_API_KEY"], timeout=120)
    mocks = {}
    with client.trainers.open_sampler(model="qwen/qwen3.5-4b", max_cost_usd=max_cost, name="posthog-env-sim-replay") as sampler:
        sampler.wait_ready(timeout_s=3600)
        # A prompt must leave room to generate: measure each sequence with the worker's own render (free)
        rendered = []
        for i in range(0, len(convs), 16):
            rendered += sampler.render([{"messages": c["messages"], "train_on": "all_assistant", "thinking": "off"} for c in convs[i:i + 16]]).result().data
        starts = [[a for a, _ in islands([float(x) for x in rd.weights])] for rd in rendered]
        fits = {(ci, k) for ci, k in prompts if k < len(starts[ci]) and starts[ci][k] + 8 + MAX_NEW <= MAX_SEQ}
        sample = [p for p in prompts if p in fits]
        print(f"{len(prompts) - len(sample)} of {len(prompts)} calls skipped: prompt too long to sample", flush=True)
        futs = {name: sampler.sample([{"messages": convs[ci]["messages"][: 2 + 2 * k]} for ci, k in sample],
                                     max_tokens=MAX_NEW, temperature=temps[name], seed=7, thinking="off", weights=w)
                for name, w in models.items()}
        for name, fut in futs.items():
            got = dict(zip(sample, ((r.samples[0].text, r.samples[0].finish_reason) for r in fut.result().results)))
            mocks[name] = [got.get(p, ("", "skipped")) for p in prompts]
        usage = dict(sampler.usage())
    out = {"usage": usage, "models": models, "temperatures": temps, "traces": []}
    for ci, c in enumerate(convs):
        turns = []
        for j, (cj, k) in enumerate(prompts):
            if cj != ci:
                continue
            t = {**c["turns"][k], "k": c["turns"][k].get("k", k), "skipped": (ci, k) not in fits, "user": c["messages"][1 + 2 * k]["content"], "real": c["messages"][2 + 2 * k]["content"],
                 "mocks": {name: mocks[name][j][0] for name in models}, "finish": {name: mocks[name][j][1] for name in models}}
            for name in ("sft", "base"):  # keys viz.py reads
                if name in models:
                    t[name], t[f"{name}_finish"] = mocks[name][j]
            turns.append(t)
        carried = [{"k": t.get("k"), "label": t["label"], "user": c["messages"][1 + 2 * i]["content"], "real": c["messages"][2 + 2 * i]["content"]}
                   for i, t in enumerate(c["turns"]) if t.get("reason") == "carried"]
        out["traces"].append({"task_run_id": c["task_run_id"], "source_run": c.get("source_run", c["task_run_id"]),
                              "window": c.get("window", 0), "carried_turns": len(carried), "carried": carried, "turns": turns})
    return out


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--dataset", default=str(DATASET), help="build whose eval.jsonl holds the held-out traces/windows")
    ap.add_argument("--out", default=str(DATASET.parent / "probe" / "replay.json"))
    ap.add_argument("--convs", type=int, default=3)
    ap.add_argument("--whole-runs", type=int, default=0, help="instead of --convs: every window of this many long runs")
    ap.add_argument("--models", default=DEFAULT_MODELS, help="name=weights,... with base, artifact:NAME@VER or checkpoint:ID")
    ap.add_argument("--max-cost", type=float, default=3.0)
    ap.add_argument("--temps", default="", help="name=temperature;... (default 0 = greedy), e.g. stream_t1=1.0")
    args = ap.parse_args()
    models = dict(m.split("=", 1) for m in args.models.split(","))
    temps = {n: 0.0 for n in models} | {k: float(v) for k, v in (x.split("=", 1) for x in args.temps.split(";") if "=" in x)}
    evals = load(Path(args.dataset) / "eval.jsonl")
    convs = pick_runs(evals, args.whole_runs) if args.whole_runs else pick(evals, args.convs)
    out = replay(convs, models, temps, args.max_cost)
    Path(args.out).parent.mkdir(parents=True, exist_ok=True)
    Path(args.out).write_text(json.dumps(out))
    print(f"wrote {args.out}; usage {out['usage']}")


if __name__ == "__main__":
    main()
