"""Phase 5: export the counterfactual router dataset.

One record per (task, repetition) pair of Opus and Sonnet rollouts, rejected pairs included and flagged.
dR = Astra quality(Opus) - quality(Sonnet), on the judge's 0-10 scale, kept continuous. dC = agent cost
(Opus) - agent cost (Sonnet) in USD, agent tokens only (simulator and judge costs are separate). Splits are
deterministic and grouped by team, so no team, and therefore no task, is in two splits. Every record is
simulation_only: rewards come from simulated environments, not production outcomes.

Usage: python dataset.py --run RUN [--fake]
"""
from __future__ import annotations

import argparse
import collections
import json
from pathlib import Path

import common as C  # first: puts the simulator experiment on sys.path
import astra as J


def rollout_summary(events: list[dict]) -> dict:
    start, end = events[0], events[-1]
    agent = [e for e in events if e["type"] == "agent"]
    tools = [e for e in events if e["type"] == "tool"]
    usage = collections.Counter()
    for e in agent:
        for k in ("input_tokens", "cache_creation_input_tokens", "cache_read_input_tokens", "output_tokens"):
            usage[k] += e["usage"].get(k) or 0
    tot = end.get("totals", {})
    answers = end.get("answers") or {}
    pres = answers.get("presentation") or {}
    pri = answers.get("priority") or {}
    return {
        "rollout_id": start["rollout_id"], "arm": start["arm"], "model": start.get("model"), "termination": end["termination"],
        "completed": end["termination"] == "completed", "agent_calls": len(agent),
        "agent_cost_usd": round(sum(e["cost"] for e in agent), 6), "agent_usage": dict(usage),
        "agent_latency_s": round(sum(e["latency"] for e in agent), 2),
        "tool_calls": len(tools), "bash_calls": sum(e["name"] == "Bash" for e in tools),
        "sim_calls": tot.get("sim", 0), "cache_hits": tot.get("cache_hit", 0), "harness_calls": tot.get("harness", 0),
        "sim_cost_usd": tot.get("sim_cost", 0.0), "sim_overflow": tot.get("overflow", 0),
        "stage_reached": tot.get("stage"), "actionability": end.get("actionability"),
        "priority": pri.get("priority") if isinstance(pri, dict) else None,
        "title": pres.get("title") if isinstance(pres, dict) else None,
    }


def load(rd: Path, suffix: str = "") -> dict:
    tasks = {t["task_id"]: t for t in C.read_jsonl(rd / "tasks.jsonl")}
    rollouts = {}
    for p in sorted((rd / f"rollouts{suffix}").glob("*.jsonl")):
        ev = C.read_jsonl(p)
        if ev and ev[0].get("type") == "start" and ev[-1].get("type") == "end":
            rollouts[ev[0]["rollout_id"]] = ev
    jd = rd / f"judgments{suffix}"
    judg = {k: {} for k in ("validity", "pair", "compare", "retest")}
    for k in judg:
        for p in sorted((jd / k).glob("*.json")) if (jd / k).exists() else []:
            judg[k][p.stem] = json.loads(p.read_text())
    return {"tasks": tasks, "rollouts": rollouts, "judgments": judg}


def assign_splits(cfg: dict, teams: dict[str, int]) -> dict[str, str]:
    """Teams in seeded order, each to the split furthest below its target share of tasks."""
    target = cfg["splits"]
    total = sum(teams.values())
    have = {s: 0 for s in target}
    out = {}
    for team in sorted(teams, key=lambda t: C.h(cfg["seed"], "split", t)):
        s = max(target, key=lambda k: (target[k] * total - have[k], k))
        out[team] = s
        have[s] += teams[team]
    return out


def validity_of(j: dict | None) -> dict:
    p = (j or {}).get("parsed") or {}
    return {"verdict": p.get("verdict"), "score": p.get("validity_score"), "first_critical_failure": p.get("first_critical_failure"),
            "issues": len(p.get("issues") or [])}


def unblind(cmp: dict | None, x: str, y: str) -> dict | None:
    """Judge output in A/B terms -> arms x and y."""
    if not cmp or not cmp.get("parsed"):
        return None
    p = cmp["parsed"]
    x_is_a = cmp["A"].split(".")[-2] == x
    qx, qy = (p["quality_a"], p["quality_b"]) if x_is_a else (p["quality_b"], p["quality_a"])
    pref = p["preferred"]
    if pref in ("A", "B"):
        pref = x if (pref == "A") == x_is_a else y
    return {f"quality_{x}": qx, f"quality_{y}": qy, "preferred": pref, "confidence": p["confidence"], "comparable": p["comparable"],
            "justification": p.get("justification"), "order": f"{x}_first" if x_is_a else f"{y}_first"}


def build(cfg: dict, data: dict) -> list[dict]:
    tasks, ro, jg = data["tasks"], data["rollouts"], data["judgments"]
    acc = cfg["acceptance"]
    ok_verdicts = {"valid"} | ({"uncertain"} if acc["min_validity"] == "uncertain" else set())
    weights = next(iter(ro.values()))[0].get("weights") if ro else None
    bash_shares = sorted((t["profile"]["n_bash"] or 0) / max(1, t["profile"]["n_tool_calls"] or 1) for t in tasks.values())
    median_bash = bash_shares[len(bash_shares) // 2] if bash_shares else 0
    teams = collections.Counter(t["group_id"] for t in tasks.values())
    splits = assign_splits(cfg, dict(teams))
    rows = []
    for pr in J.pairs_for(cfg, sorted(tasks.values(), key=lambda t: t["rank"]), ro):
        x, y = pr["arms"]
        t = tasks[pr["task_id"]]
        sx, sy = rollout_summary(ro[f"{t['task_id']}.{x}.r{pr['rep']}"]), rollout_summary(ro[f"{t['task_id']}.{y}.r{pr['rep']}"])
        vx, vy = validity_of(jg["validity"].get(sx["rollout_id"])), validity_of(jg["validity"].get(sy["rollout_id"]))
        pair = (jg["pair"].get(pr["pair_id"]) or {}).get("parsed") or {}
        cmp = unblind(jg["compare"].get(pr["pair_id"]), x, y)
        reasons = []
        censored = [s["termination"] for s in (sx, sy) if s["termination"] in set(acc.get("reject_terminations", []))]
        if censored:
            reasons.append("censored:" + ",".join(censored))
        if vx["verdict"] not in ok_verdicts or vy["verdict"] not in ok_verdicts:
            reasons.append("invalid_rollout" if "invalid" in (vx["verdict"], vy["verdict"]) else "validity_missing_or_uncertain")
        if acc["pair_compatible"] and pair.get("compatible") is not True:
            reasons.append("incompatible_pair" if pair else "pair_check_missing")
        if cmp is None:
            reasons.append("comparison_missing")
        elif acc["comparable"] and (not cmp["comparable"] or cmp["preferred"] == "abstain"):
            reasons.append("not_comparable")
        dR = (cmp[f"quality_{x}"] - cmp[f"quality_{y}"]) if cmp else None
        bash_share = (t["profile"]["n_bash"] or 0) / max(1, t["profile"]["n_tool_calls"] or 1)
        rows.append({
            "pair_id": pr["pair_id"], "kind": pr["kind"], "task_id": t["task_id"], "group_id": t["group_id"], "rep": pr["rep"],
            "split": splits[t["group_id"]], "arms": [x, y],
            "router_input": {"system": t["system"], "messages": [{"role": "user", "content": t["opening"]}]},
            "features": {"n_signals": t["profile"]["n_signals"], "original_tool_calls": t["profile"]["n_tool_calls"],
                         "original_bash_share": round(bash_share, 4), "bash_heavy": bash_share >= median_bash,
                         "production_cost_usd": t["production"]["cost_usd"], "day": t["archive"]["day"]},
            x: sx | {"validity": vx}, y: sy | {"validity": vy},
            "pair_check": {"compatible": pair.get("compatible"), "score": pair.get("compatibility_score")},
            "comparison": cmp,
            "delta_R": dR, "delta_R_norm": None if dR is None else dR / 10,
            "delta_C": round(sx["agent_cost_usd"] - sy["agent_cost_usd"], 6),
            "cost_ratio": round(sx["agent_cost_usd"] / sy["agent_cost_usd"], 4) if sy["agent_cost_usd"] else None,
            "accepted": not reasons, "rejection_reasons": reasons, "simulation_only": True,
            "provenance": {"config_hash": cfg["_hash"], "world_model": weights, "judge_model": cfg["judge"]["model"],
                           "judge_prompts": {k: (jg["compare"].get(pr["pair_id"]) or {}).get("prompt_sha") for k in ("compare",)}},
        })
    return rows


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("--run", required=True)
    ap.add_argument("--config", default=None)
    ap.add_argument("--fake", action="store_true")
    args = ap.parse_args()
    cfg = C.load_config(args.config)
    rd = C.run_dir(cfg, args.run)
    suffix = "_fake" if args.fake else ""
    rows = build(cfg, load(rd, suffix))
    out = rd / f"dataset{suffix}"
    out.mkdir(exist_ok=True)
    C.write_jsonl(out / "pairs.jsonl", rows)
    main_rows = [r for r in rows if r["kind"] == "main"]
    for s in cfg["splits"]:
        C.write_jsonl(out / f"{s}.jsonl", [r for r in main_rows if r["accepted"] and r["split"] == s])
    C.write_jsonl(out / "control.jsonl", [r for r in rows if r["kind"] == "control"])
    meta = {"pairs": len(main_rows), "accepted": sum(r["accepted"] for r in main_rows),
            "rejections": collections.Counter(x for r in main_rows for x in r["rejection_reasons"]),
            "splits": collections.Counter(r["split"] for r in main_rows if r["accepted"]),
            "control_pairs": sum(r["kind"] == "control" for r in rows), "config_hash": cfg["_hash"]}
    C.write_json(out / "meta.json", meta)
    print(json.dumps(meta, indent=2, default=str))


if __name__ == "__main__":
    main()
