"""Phase 1: sample counterfactual tasks from teams the world model never trained on.

A task is one archived Signals research run: the router's input (system prompt + first user message) plus
the orchestrator's stage prompts, which depend only on the report. The original trajectory is written to
originals/ for audit and the viewer; it is never given to an agent.

  scan    every shard, held-out teams only -> candidates.jsonl (metadata) + bank.json (stage prompts)
  sample  seeded, at most max_per_team per team, after exclusions and dedupe
  write   tasks.jsonl + originals/<task_id>.json for the sample (re-reads only the sampled shards)

Usage: python tasks.py --run RUN_ID [--n 100] [--workers 14] [--rescan]
"""
from __future__ import annotations

import argparse
import collections
import glob
import json
import os
import sys
from concurrent.futures import ProcessPoolExecutor
from functools import partial
from pathlib import Path

import common as C  # first: puts the simulator experiment (build_dataset) on sys.path
import archive as AR
import build_dataset as B
import orchestrator as O

RERUN_MARKERS = ("previous_finding_correct: true", "## Previous finding for this signal", "previous_assessment_correct")


def held_out_teams(cfg: dict) -> set[str]:
    return {r["team"] for r in C.read_jsonl(C.rpath(cfg["held_out_eval"]))}


def analyse(row: dict, shard: str) -> tuple[dict, list[dict], dict | None]:
    """-> (candidate metadata with exclusion reasons, bank items, full record or None)."""
    meta = {"task_run_id": row["task_run_id"], "task_id": row.get("task_id"), "team": str(row["originating_team_id"]),
            "shard": os.path.relpath(shard, os.path.dirname(os.path.dirname(shard))), "day": shard.split("/")[-2], "exclude": []}
    gens = AR.generations(row)
    meta["n_gens"] = len(gens)
    if not gens:
        meta["exclude"].append("no_generations")
        return meta, [], None
    full = AR.full_messages(gens)
    system, opening = AR.opening(row, full)
    final = AR.output_text(gens[-1])
    turns = O.original_turns(full, final, AR.outputs_by_len(gens))
    calls = [b for m in full if m["role"] == "assistant" for b in AR.blocks(m["content"]) if b.get("type") == "tool_use"]
    labels = collections.Counter(B.tool_label(b["name"], b.get("input") or {}) for b in calls)
    conv = B.convert_run(row)
    meta |= {
        "n_tool_calls": len(calls), "labels": dict(labels), "has_bash": any(b["name"] == "Bash" for b in calls),
        "n_bash": sum(b["name"] == "Bash" for b in calls), "est_tokens": conv["est_tokens"] if conv else 0,
        "cost_usd": round(sum(float(g.get("total_cost_usd") or 0) for g in gens), 6),
        "models": sorted({g.get("model") or "" for g in gens}), "n_turns": len(turns),
        "stages": [t["stage"] for t in turns], "first_ts": gens[0]["timestamp"],
    }
    ex = meta["exclude"]
    if not system:
        ex.append("no_system")
    if not opening or not any(b.get("type") == "text" for b in opening):
        ex.append("no_opening")
    if not final:
        ex.append("no_final")
    if not turns:
        ex.append("no_turns")
        return meta, [], None
    opening_text = opening[-1].get("text", "") if opening else ""
    plan = O.plan_from_turns(turns, opening_text)
    meta["n_signals"] = plan["n_signals"]
    meta["opening_hash"] = C.sha(C.canon([b.get("text") for b in (opening or [])]))
    prompts = [opening_text] + [t["user"] for t in turns[1:]]
    cut = sorted({t["stage"] for t in turns[1:] if AR.TRUNC_MARK in t["user"] and t["stage"] not in ("retry", "other")})
    if (opening and any(AR.TRUNC_MARK in (b.get("text") or "") for b in opening)) or "finding" in cut:
        ex.append("prompt_truncated")  # signal data is run-specific: no repair
    elif cut:
        meta["repair"] = cut  # report-level stage prompts: repaired from the bank (tasks.repair_plan)
    if any(t["stage"] == "other" for t in turns):
        meta["harness_notice"] = True  # e.g. production's budget notice; the task itself is unaffected
    if plan.get("update") or any(mk in p for p in prompts for mk in RERUN_MARKERS):
        ex.append("rerun")
    texts = [b.get("text") or "" for m in full for b in AR.blocks(m["content"]) if b.get("type") == "text"]
    texts += [(b.get("content") if isinstance(b.get("content"), str) else " ".join(x.get("text") or "" for x in (b.get("content") or [])))
              for m in full for b in AR.blocks(m["content"]) if b.get("type") == "tool_result"]
    if any(B.THINK_TAG.search(t) for t in texts):
        ex.append("think_tags")
    # Complete = replaying the original answers through the replica ends exactly at the last turn.
    orch, complete = O.Orchestrator(plan), True
    for i, t in enumerate(turns):
        if t["stage"] == "other":
            continue
        try:
            act = orch.on_turn_end(t["answer"])
        except RuntimeError:
            complete = False
            break
        nxt = next((u for u in turns[i + 1:] if u["stage"] != "other"), None)
        if nxt is None:
            complete = act["action"] == "done"
        elif act.get("text") != nxt["user"]:
            complete = False
            break
    meta["complete"] = complete
    if not complete:
        ex.append("incomplete")
    meta["production_actionability"] = orch.actionability
    bank = []
    if not plan.get("update"):
        for stage in ("actionability", "priority", "presentation", "verification"):
            text = plan.get(stage)
            if text and AR.TRUNC_MARK not in text:
                bank.append({"stage": stage, "team": meta["team"], "day": meta["day"], "n_signals": plan["n_signals"],
                             "rerun": False, "text": text, "source": row["task_run_id"]})
    record = {"system": system, "opening": opening, "plan": plan, "full": full, "turns": turns, "final": final,
              "generations": [{"model": g.get("model"), "cost_usd": g.get("total_cost_usd"), "input_tokens": g.get("input_tokens"),
                               "cache_read": g.get("cache_read_input_tokens"), "cache_write": g.get("cache_creation_input_tokens"),
                               "output_tokens": g.get("output_tokens"), "latency": g.get("latency")} for g in gens]}
    return meta, bank, record


def scan_shard(path: str, teams: set[str]) -> tuple[list[dict], list[dict]]:
    metas, bank = [], []
    for row in AR.iter_shard(path, teams):
        meta, items, _ = analyse(row, path)
        metas.append(meta)
        bank += items
    return metas, bank


def scan(cfg: dict, workers: int) -> tuple[list[dict], list[dict]]:
    teams = held_out_teams(cfg)
    days = sorted(d for d in os.listdir(cfg["archive"]) if os.path.exists(f"{cfg['archive']}/{d}/manifest.json"))
    shards = [p for d in days for p in sorted(glob.glob(f"{cfg['archive']}/{d}/replay-*.jsonl.zst"))]
    print(f"{len(days)} days, {len(shards)} shards, {len(teams)} held-out teams", file=sys.stderr, flush=True)
    by_run: dict[str, dict] = {}
    bank: dict[str, dict] = {}
    with ProcessPoolExecutor(workers) as pool:
        for i, (metas, items) in enumerate(pool.map(partial(scan_shard, teams=teams), shards, chunksize=8)):
            for m in metas:  # a run crossing midnight is in two days: keep the copy with more generations
                prev = by_run.get(m["task_run_id"])
                if prev is None or m["n_gens"] > prev["n_gens"]:
                    by_run[m["task_run_id"]] = m
            for it in items:
                bank.setdefault(C.sha(it["stage"] + it["team"] + it["text"]), it)
            if len(bank) > 20000:  # keep memory flat: a few prompts per (stage, team, n) are enough
                bank = {C.sha(it["stage"] + it["team"] + it["text"]): it for it in O.PromptBank.prune(list(bank.values()))}
            if i % 1000 == 0:
                print(f"  {i}/{len(shards)} shards, {len(by_run)} held-out runs", file=sys.stderr, flush=True)
    return list(by_run.values()), O.PromptBank.prune(list(bank.values()))


def eligible(cfg: dict, metas: list[dict]) -> tuple[list[dict], collections.Counter]:
    s = cfg["sampling"]
    reasons = collections.Counter()
    out = []
    for m in metas:
        ex = list(m["exclude"])
        if not s.get("exclude_rerun", True):
            ex = [e for e in ex if e != "rerun"]
        if not s.get("exclude_think_tags", True):
            ex = [e for e in ex if e != "think_tags"]
        if not s.get("require_complete", True):
            ex = [e for e in ex if e != "incomplete"]
        if m.get("repair") and not s.get("repair_truncated_prompts", True):
            ex.append("prompt_truncated_stage")
        if m.get("n_tool_calls", 0) < s["min_tool_calls"]:
            ex.append("few_tool_calls")
        for e in ex:
            reasons[e] += 1
        if not ex:
            out.append(m)
    # Dedupe: one run per report task (the earliest), one run per identical opening.
    out.sort(key=lambda m: m.get("first_ts", ""))
    seen_task, seen_open, kept = set(), set(), []
    for m in out:
        if "task_id" in s.get("dedupe", []) and m.get("task_id") in seen_task:
            reasons["dup_task"] += 1
            continue
        if "opening" in s.get("dedupe", []) and m.get("opening_hash") in seen_open:
            reasons["dup_opening"] += 1
            continue
        seen_task.add(m.get("task_id"))
        seen_open.add(m.get("opening_hash"))
        kept.append(m)
    return kept, reasons


def sample(cfg: dict, pool: list[dict], n: int) -> list[dict]:
    order = sorted(pool, key=lambda m: C.h(cfg["seed"], "task", m["task_run_id"]))
    per_team, out = collections.Counter(), []
    for m in order:
        if per_team[m["team"]] >= cfg["sampling"]["max_per_team"]:
            continue
        out.append(m)
        per_team[m["team"]] += 1
        if len(out) == n:
            break
    return out


def repair_plan(plan: dict, bank: O.PromptBank) -> dict | None:
    """Replace stage prompts the archive cut short with a spliced copy (own head + bank tail)."""
    sources = {}
    for stage in ("actionability", "priority", "presentation", "verification"):
        text = plan.get(stage)
        if not text or AR.TRUNC_MARK not in text:
            continue
        fixed = bank.splice(stage, text, plan["n_signals"], plan["team"], plan["day"])
        if fixed is None:
            return None
        plan[stage] = fixed["text"]
        sources[stage] = {"source": fixed["source"], "head_chars": fixed["head_chars"]}
    plan["prompt_repairs"] = sources
    return plan


def write_tasks(cfg: dict, rd: Path, chosen: list[dict], bank: O.PromptBank) -> list[dict]:
    """Re-read the sampled runs and write tasks.jsonl (agent inputs) and originals/ (audit only)."""
    (rd / "originals").mkdir(exist_ok=True)
    want = {m["task_run_id"]: (rank, m) for rank, m in enumerate(chosen)}
    by_shard = collections.defaultdict(set)
    for m in chosen:
        by_shard[m["shard"]].add(m["task_run_id"])
    tasks: dict[str, dict] = {}
    n_control = cfg["agents"]["opus_control_tasks"]
    for shard, ids in sorted(by_shard.items()):
        path = os.path.join(cfg["archive"], shard)
        for row in AR.iter_shard(path, {want[i][1]["team"] for i in ids}):
            if row["task_run_id"] not in ids:
                continue
            meta, _, rec = analyse(row, path)
            rank, m = want[row["task_run_id"]]
            tid = row["task_run_id"]
            plan = repair_plan(dict(rec["plan"], team=m["team"], day=m["day"]), bank)
            if plan is None:
                raise SystemExit(f"{tid}: a truncated stage prompt could not be repaired from the bank")
            tasks[tid] = {
                "task_id": tid, "group_id": m["team"], "rank": rank, "control": rank < n_control,
                "archive": {"task_run_id": tid, "report_task_id": m["task_id"], "shard": m["shard"], "day": m["day"]},
                "system": rec["system"], "opening": rec["opening"], "plan": plan,
                "profile": {k: meta.get(k) for k in ("n_signals", "n_tool_calls", "n_bash", "has_bash", "labels", "est_tokens", "n_turns", "stages")},
                "production": {"cost_usd": meta["cost_usd"], "n_model_calls": meta["n_gens"], "models": meta["models"],
                               "actionability": meta.get("production_actionability")},
            }
            C.write_json(rd / "originals" / f"{tid}.json", {"task_id": tid, "messages": rec["full"], "turns": rec["turns"],
                                                             "final": rec["final"], "generations": rec["generations"]})
    missing = [m["task_run_id"] for m in chosen if m["task_run_id"] not in tasks]
    if missing:
        raise SystemExit(f"{len(missing)} sampled runs not found on re-read: {missing[:3]}")
    rows = sorted(tasks.values(), key=lambda t: t["rank"])
    C.write_jsonl(rd / "tasks.jsonl", rows)
    return rows


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("--run", required=True, help="run id: output under <runtime>/<run>/")
    ap.add_argument("--config", default=None)
    ap.add_argument("--n", type=int, default=None, help="tasks to sample (default sampling.n_tasks)")
    ap.add_argument("--workers", type=int, default=14)
    ap.add_argument("--rescan", action="store_true", help="rescan the archive even if candidates.jsonl exists")
    args = ap.parse_args()
    cfg = C.load_config(args.config)
    rd = C.run_dir(cfg, args.run)
    cache = C.rpath(cfg["runtime"]) / "candidates.jsonl"
    bank_path = C.rpath(cfg["runtime"]) / "bank.json"
    if args.rescan or not cache.exists():
        metas, bank = scan(cfg, args.workers)
        C.write_jsonl(cache, metas)
        C.write_json(bank_path, bank)
    metas, bank = C.read_jsonl(cache), json.loads(bank_path.read_text())
    pool, reasons = eligible(cfg, metas)
    n = args.n or cfg["sampling"]["n_tasks"]
    bank_obj = O.PromptBank(bank)
    pool = [m for m in pool if all(bank_obj.get(st, m.get("n_signals", 1), m["team"], m["day"]) for st in m.get("repair", []))]
    chosen = sample(cfg, pool, n)
    rows = write_tasks(cfg, rd, chosen, bank_obj)
    C.write_json(rd / "bank.json", bank)
    meta = {
        "config_hash": cfg["_hash"], "seed": cfg["seed"], "held_out_teams": len(held_out_teams(cfg)),
        "held_out_runs": len(metas), "eligible": len(pool), "exclusions": dict(reasons.most_common()),
        "sampled": len(rows), "teams": len({t["group_id"] for t in rows}), "control_tasks": sum(t["control"] for t in rows),
        "repaired_prompts": collections.Counter(st for t in rows for st in t["plan"].get("prompt_repairs", {})),
        "with_bash": sum(bool(t["profile"]["has_bash"]) for t in rows), "bank_prompts": collections.Counter(b["stage"] for b in bank),
        "production_cost_usd": {"mean": round(sum(t["production"]["cost_usd"] for t in rows) / max(1, len(rows)), 3)},
        "production_actionability": collections.Counter(t["production"]["actionability"] for t in rows),
        "signals": collections.Counter(t["profile"]["n_signals"] for t in rows),
    }
    C.write_json(rd / "tasks_meta.json", meta)
    print(json.dumps(meta, indent=2, default=str))


if __name__ == "__main__":
    main()
