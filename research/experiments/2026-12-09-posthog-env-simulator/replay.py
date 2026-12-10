"""Teacher-forced replay: mock every tool call of a few held-out traces with the base model and the LoRA.

For each turn the model sees the real history up to that call (not its own earlier mocks) and
predicts the response greedily. Output feeds viz.py.

Writes .agents/runtime/learning-env/probe/replay.json (private; ignored).
Usage: python replay.py [--convs 3] [--artifact NAME@VERSION] [--max-cost 3]
"""
from __future__ import annotations

import argparse
import collections
import json
import os

from grad import Grad

from train import DATASET, h, load

OUT = DATASET.parent / "probe"


def pick(evals, n: int) -> list[dict]:
    """Short-to-medium held-out traces with the most distinct tools, deterministic."""
    pool = [c for c in evals if 8 <= len(c["turns"]) <= 16 and c["est_tokens"] <= 20_000]
    pool.sort(key=lambda c: (-len({t["label"] for t in c["turns"]}), h("replay", c["task_run_id"])))
    out, teams = [], set()
    for c in pool:
        if c["team"] not in teams:
            out.append(c)
            teams.add(c["team"])
        if len(out) == n:
            break
    return out


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--convs", type=int, default=3)
    ap.add_argument("--artifact", default="posthog-env-sim-qwen35-4b@2026-12-09-1")
    ap.add_argument("--max-cost", type=float, default=3.0)
    args = ap.parse_args()
    convs = pick(load(DATASET / "eval.jsonl"), args.convs)
    prompts = [(ci, k) for ci, c in enumerate(convs) for k in range(len(c["turns"]))]
    print(f"{len(convs)} traces, {len(prompts)} calls: {collections.Counter(t['label'] for c in convs for t in c['turns'])}", flush=True)
    client = Grad(api_key=os.environ.get("GRADIATED_API_KEY") or os.environ["AI_GATEWAY_GRADIATED_API_KEY"], timeout=120)
    mocks = {}
    with client.trainers.open_sampler(model="qwen/qwen3.5-4b", max_cost_usd=args.max_cost, name="posthog-env-sim-replay") as sampler:
        sampler.wait_ready(timeout_s=3600)
        futs = {name: sampler.sample([{"messages": convs[ci]["messages"][: 2 + 2 * k]} for ci, k in prompts],
                                     max_tokens=1024, temperature=0.0, thinking="off", weights=w)
                for name, w in (("base", "base"), ("sft", f"artifact:{args.artifact}"))}
        for name, fut in futs.items():
            mocks[name] = [(r.samples[0].text, r.samples[0].finish_reason) for r in fut.result().results]
        usage = dict(sampler.usage())
    out = {"usage": usage, "traces": []}
    for ci, c in enumerate(convs):
        turns = []
        for j, (cj, k) in enumerate(prompts):
            if cj != ci:
                continue
            turns.append({**c["turns"][k], "user": c["messages"][1 + 2 * k]["content"], "real": c["messages"][2 + 2 * k]["content"],
                          "sft": mocks["sft"][j][0], "sft_finish": mocks["sft"][j][1],
                          "base": mocks["base"][j][0], "base_finish": mocks["base"][j][1]})
        out["traces"].append({"task_run_id": c["task_run_id"], "turns": turns})
    (OUT / "replay.json").write_text(json.dumps(out))
    print(f"wrote {OUT / 'replay.json'}; usage {usage}")


if __name__ == "__main__":
    main()
