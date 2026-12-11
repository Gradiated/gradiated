"""Dry-run cost and time estimate for a run, before any paid stage. Refuses (exit 2) past a budget cap.

Grounded in the sampled tasks' own production numbers: Opus cost per task is the production cost times a
simulation length factor; Sonnet uses Sonnet list prices on a similar token volume with more steps;
simulator calls follow production tool calls; judge tokens follow transcript sizes. Ranges are low/mid/high.

Usage: python estimate_costs.py --run RUN [--tasks N] [--control N] [--retest N]
"""
from __future__ import annotations

import argparse
import json
import statistics
import sys

import common as C

# low / mid / high multipliers
LENGTH = (0.8, 1.0, 1.4)        # simulated run length vs production (fabricated leads lengthen runs)
SONNET_STEPS = (1.0, 1.15, 1.5)  # Sonnet calls vs Opus calls on the same task
SIM_PROMPT_TOK = (9_000, 14_000, 20_000)  # rendered simulator prompt per call (window <= ~29.8k)
SIM_OUT_TOK = 350


def estimate(cfg: dict, tasks: list[dict], n_control: int, n_retest: int) -> dict:
    p = cfg["prices"]
    po, ps = p["claude-opus-5-5"], p["claude-sonnet-5-5"]
    sonnet_per_opus = ps["output"] / po["output"]  # every Sonnet token price is half of Opus
    prod = [t["production"]["cost_usd"] for t in tasks]
    calls = [t["profile"]["n_tool_calls"] for t in tasks]
    ctrl = [t["production"]["cost_usd"] for t in tasks[:n_control]]
    out = {}
    for i, lvl in enumerate(("low", "mid", "high")):
        opus = sum(prod) * LENGTH[i] + sum(ctrl) * LENGTH[i]
        sonnet = sum(prod) * LENGTH[i] * SONNET_STEPS[i] * sonnet_per_opus
        n_calls = (sum(calls) * (2 + SONNET_STEPS[i] - 1) + sum(calls[:n_control])) * LENGTH[i]
        sim = n_calls * (SIM_PROMPT_TOK[i] + SIM_OUT_TOK) * p["simulator"]["per_token"] / 1e6
        # judge: one validity per rollout (~view tokens), pair + compare per pair (two views each), retests
        rollouts = 2 * len(tasks) + n_control
        view_tok = 20_000 * LENGTH[i] * (0.8 + 0.2 * i)
        pairs = len(tasks) + n_control
        judge_in = rollouts * view_tok + pairs * 2 * (2 * view_tok) + n_retest * 2 * view_tok
        judge_out = (rollouts + 2 * pairs + n_retest) * 2500
        jp = p[cfg["judge"]["model"]]
        judge = (judge_in * jp["input"] + judge_out * jp["output"]) / 1e6
        out[lvl] = {"agents_usd": round(opus + sonnet, 2), "opus_usd": round(opus, 2), "sonnet_usd": round(sonnet, 2),
                    "simulator_usd": round(sim, 2), "simulator_calls": int(n_calls), "judge_usd": round(judge, 2),
                    "judge_tokens_m": round((judge_in + judge_out) / 1e6, 1), "total_usd": round(opus + sonnet + sim + judge, 2)}
    agent_calls = sum(t["production"]["n_model_calls"] for t in tasks) * (2 + 0.15) + sum(t["production"]["n_model_calls"] for t in tasks[:n_control])
    conc = cfg["agents"]["agent_concurrency"]
    out["time"] = {"agent_calls": int(agent_calls), "hours_at_concurrency": [round(agent_calls * s / conc / 3600, 1) for s in (20, 40)],
                   "assumption": "20-40 s per agent call including simulator waits"}
    out["inputs"] = {"tasks": len(tasks), "control": n_control, "retest": n_retest,
                     "production_cost_per_task": {"mean": round(statistics.fmean(prod), 3), "median": round(statistics.median(prod), 3)},
                     "production_tool_calls_median": statistics.median(calls), "judge_price_assumed": p[cfg["judge"]["model"]]}
    return out


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("--run", required=True)
    ap.add_argument("--config", default=None)
    ap.add_argument("--tasks", type=int, default=None, help="first N tasks (default all)")
    ap.add_argument("--control", type=int, default=None)
    ap.add_argument("--retest", type=int, default=None)
    args = ap.parse_args()
    cfg = C.load_config(args.config)
    rd = C.run_dir(cfg, args.run)
    tasks = sorted(C.read_jsonl(rd / "tasks.jsonl"), key=lambda t: t["rank"])[: args.tasks or None]
    n_control = min(len(tasks), cfg["agents"]["opus_control_tasks"] if args.control is None else args.control)
    n_retest = min(len(tasks), cfg["judge"]["retest_pairs"] if args.retest is None else args.retest)
    est = estimate(cfg, tasks, n_control, n_retest)
    print(json.dumps(est, indent=2))
    b = cfg["budget"]
    high = est["high"]
    over = [k for k, cap in (("agents_usd", b["agents_usd"]), ("simulator_usd", b["simulator_usd"]), ("judge_usd", b["judge_usd"]), ("total_usd", b["total_usd"]))
            if high[k] > cap]
    if over:
        print(f"high estimate exceeds the cap for: {over}", file=sys.stderr)
        sys.exit(2)


if __name__ == "__main__":
    main()
