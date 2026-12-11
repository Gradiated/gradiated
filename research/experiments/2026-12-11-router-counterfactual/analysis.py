"""Phase 6: the report. Answers the brief's eight questions from rollouts, judgments and the dataset.

Writes report.json and REPORT.md (aggregates only, no trace content) next to the dataset. Intervals are
95% bootstrap intervals over tasks (seeded).

Usage: python analysis.py --run RUN [--fake]
"""
from __future__ import annotations

import argparse
import collections
import json
import random
import statistics

import common as C  # first: puts the simulator experiment on sys.path
import astra as J
import dataset as D


def mean(xs):
    xs = [x for x in xs if x is not None]
    return statistics.fmean(xs) if xs else None


def boot(xs, fn=mean, n=1000, seed=7):
    xs = [x for x in xs if x is not None]
    if len(xs) < 2:
        return None
    rng = random.Random(seed)
    vals = sorted(fn([rng.choice(xs) for _ in xs]) for _ in range(n))
    return [round(vals[int(0.025 * n)], 4), round(vals[int(0.975 * n) - 1], 4)]


def pct(k, n):
    return round(100 * k / n, 1) if n else None


def quantiles(xs):
    xs = sorted(x for x in xs if x is not None)
    if not xs:
        return None
    q = lambda p: xs[min(len(xs) - 1, int(p * (len(xs) - 1) + 0.5))]  # noqa: E731
    return {"n": len(xs), "mean": round(statistics.fmean(xs), 3), "sd": round(statistics.pstdev(xs), 3), "min": xs[0],
            "p10": q(0.1), "p25": q(0.25), "median": q(0.5), "p75": q(0.75), "p90": q(0.9), "max": xs[-1]}


def step_tool(events: list[dict], step: int | None, jcfg: dict, task: dict) -> str | None:
    """Tool name at a judge step number (call or result), via the same numbering as astra.view."""
    if step is None:
        return None
    _, steps = J.view(events, task, jcfg)
    i = steps.get(step)
    if i is None:
        return None
    ev = events[i]
    if ev["type"] == "tool":
        return ev["name"]
    if ev["type"] == "agent":
        uses = [b for b in ev["content"] if b.get("type") == "tool_use"]
        return uses[0]["name"] if len(uses) == 1 else "agent"
    return ev["type"]


def policies(rows: list[dict]) -> dict:
    """Quality and agent cost per routing policy on accepted pairs (quality on the judge's 0-10 scale)."""
    if not rows:
        return {}
    qo = [r["comparison"]["quality_opus"] for r in rows]
    qs = [r["comparison"]["quality_sonnet"] for r in rows]
    co = [r["opus"]["agent_cost_usd"] for r in rows]
    cs = [r["sonnet"]["agent_cost_usd"] for r in rows]
    oracle_q, oracle_c, oracle_opus = [], [], 0
    for a, b, x, y in zip(qo, qs, co, cs):
        pick_opus = a > b or (a == b and x < y)
        oracle_q.append(a if pick_opus else b)
        oracle_c.append(x if pick_opus else y)
        oracle_opus += pick_opus
    out = {
        "always_sonnet": {"quality": mean(qs), "cost_usd": mean(cs)},
        "always_opus": {"quality": mean(qo), "cost_usd": mean(co)},
        "random_50_50": {"quality": (mean(qo) + mean(qs)) / 2, "cost_usd": (mean(co) + mean(cs)) / 2},
        "oracle": {"quality": mean(oracle_q), "cost_usd": mean(oracle_c), "share_routed_to_opus": round(oracle_opus / len(rows), 3)},
    }
    for v in out.values():
        v["quality"], v["cost_usd"] = round(v["quality"], 3), round(v["cost_usd"], 4)
        v["quality_vs_opus"] = round(v["quality"] / out["always_opus"]["quality"], 3) if out["always_opus"]["quality"] else None
        v["cost_vs_opus"] = round(v["cost_usd"] / out["always_opus"]["cost_usd"], 3) if out["always_opus"]["cost_usd"] else None
    return out


def analyse(cfg: dict, data: dict, rows: list[dict]) -> dict:
    tasks, ro, jg = data["tasks"], data["rollouts"], data["judgments"]
    summ = {rid: D.rollout_summary(ev) for rid, ev in ro.items()}
    by_arm = collections.defaultdict(list)
    for rid, s in summ.items():
        by_arm[s["arm"]].append(rid)
    rep: dict = {"config_hash": cfg["_hash"], "tasks": len(tasks), "rollouts": len(ro)}

    # Q1 completion, Q2 validity, Q4 simulator vs agent
    q1, q2, q4 = {}, {}, {}
    for arm, rids in sorted(by_arm.items()):
        n = len(rids)
        done = [summ[r]["completed"] for r in rids]
        q1[arm] = {"n": n, "completed_pct": pct(sum(done), n), "terminations": collections.Counter(summ[r]["termination"] for r in rids)}
        vs = [D.validity_of(jg["validity"].get(r)) for r in rids]
        judged = [v for v in vs if v["verdict"]]
        q2[arm] = {"judged": len(judged), "valid_pct": pct(sum(v["verdict"] == "valid" for v in judged), len(judged)),
                   "uncertain_pct": pct(sum(v["verdict"] == "uncertain" for v in judged), len(judged)),
                   "invalid_pct": pct(sum(v["verdict"] == "invalid" for v in judged), len(judged)),
                   "mean_validity_score": round(mean([v["score"] for v in judged]) or 0, 3), "ci": boot([v["score"] for v in judged])}
        dims = collections.defaultdict(list)
        for r in rids:
            p = (jg["validity"].get(r) or {}).get("parsed") or {}
            for d, v in (p.get("dimensions") or {}).items():
                if isinstance(v, dict) and isinstance(v.get("score"), (int, float)):
                    dims[d].append(v["score"])
        q4[arm] = {d: round(mean(v), 3) for d, v in sorted(dims.items())}
    rep["q1_completion"], rep["q2_validity"], rep["q4_validity_dimensions_by_arm"] = q1, q2, q4

    # Q3 Bash: where invalid rollouts first break, and validity by the agent's own Bash use
    first_tool, by_share = collections.Counter(), collections.defaultdict(list)
    for rid, ev in ro.items():
        p = (jg["validity"].get(rid) or {}).get("parsed") or {}
        if not p:
            continue
        share = summ[rid]["bash_calls"] / max(1, summ[rid]["tool_calls"])
        by_share["bash_light" if share < 0.34 else "bash_mid" if share < 0.67 else "bash_heavy"].append(p.get("verdict") == "valid")
        f = p.get("first_critical_failure")
        if p.get("verdict") == "invalid" and isinstance(f, dict):
            first_tool[step_tool(ev, f.get("step"), cfg["judge"], tasks[ev[0]["task_id"]]) or "unknown"] += 1
    n_inv = sum(first_tool.values())
    rep["q3_bash"] = {"invalid_rollouts": n_inv, "first_critical_failure_at_tool": dict(first_tool.most_common()),
                      "bash_caused_pct": pct(first_tool.get("Bash", 0), n_inv),
                      "valid_pct_by_rollout_bash_share": {k: {"n": len(v), "valid_pct": pct(sum(v), len(v))} for k, v in sorted(by_share.items())},
                      "note": "every eligible held-out task used Bash in production, so tasks split by Bash share, not Bash vs none"}

    main = [r for r in rows if r["kind"] == "main"]
    acc = [r for r in main if r["accepted"]]
    rep["q5_pairs"] = {"pairs": len(main), "accepted": len(acc), "accepted_pct": pct(len(acc), len(main)),
                       "rejections": collections.Counter(x for r in main for x in r["rejection_reasons"])}
    rep["q6_delta_R"] = {"accepted": quantiles([r["delta_R"] for r in acc]), "all_compared": quantiles([r["delta_R"] for r in main]),
                         "mean_ci": boot([r["delta_R"] for r in acc]),
                         "histogram": collections.Counter(round(r["delta_R"]) for r in acc if r["delta_R"] is not None)}
    pref = collections.Counter(r["comparison"]["preferred"] for r in acc)
    rep["q7_preferences"] = {"opus_better": pref.get("opus", 0), "sonnet_better": pref.get("sonnet", 0), "tie": pref.get("tie", 0),
                             "opus_better_pct": pct(pref.get("opus", 0), len(acc)), "sonnet_better_pct": pct(pref.get("sonnet", 0), len(acc)),
                             "confident_only": collections.Counter(r["comparison"]["preferred"] for r in acc if r["comparison"]["confidence"] >= 0.7)}
    rep["q8_routing"] = {"all": policies(acc), "bash_heavy": policies([r for r in acc if r["features"]["bash_heavy"]]),
                         "bash_light": policies([r for r in acc if not r["features"]["bash_heavy"]]),
                         "delta_C": quantiles([r["delta_C"] for r in acc])}

    # Noise floors: Opus vs Opus, judge test-retest
    ctrl = [r for r in rows if r["kind"] == "control" and r["comparison"]]
    rep["noise_opus_vs_opus"] = {"pairs": len(ctrl), "abs_delta_R": quantiles([abs(r["delta_R"]) for r in ctrl if r["delta_R"] is not None]),
                                 "abs_delta_R_main": quantiles([abs(r["delta_R"]) for r in main if r["delta_R"] is not None]),
                                 "preferences": collections.Counter(r["comparison"]["preferred"] for r in ctrl)}
    agree, diffs = [], []
    for pid, rt in jg["retest"].items():
        first = jg["compare"].get(pid)
        a, b = D.unblind(first, "opus", "sonnet"), D.unblind(rt, "opus", "sonnet")
        if a and b:
            agree.append(a["preferred"] == b["preferred"])
            diffs.append(abs((a["quality_opus"] - a["quality_sonnet"]) - (b["quality_opus"] - b["quality_sonnet"])))
    rep["noise_judge_retest"] = {"pairs": len(agree), "same_preference_pct": pct(sum(agree), len(agree)), "abs_delta_R_change": quantiles(diffs)}

    # Cost realism: simulated Opus agent cost vs the production run on the same task
    ratios = []
    for rid in by_arm.get("opus", []):
        t = tasks[ro[rid][0]["task_id"]]
        if t["production"]["cost_usd"] and summ[rid]["completed"]:
            ratios.append(summ[rid]["agent_cost_usd"] / t["production"]["cost_usd"])
    rep["cost_realism"] = {"opus_sim_over_production": quantiles(ratios),
                           "agent_cost_by_arm": {arm: quantiles([summ[r]["agent_cost_usd"] for r in rids]) for arm, rids in by_arm.items()},
                           "agent_calls_by_arm": {arm: quantiles([summ[r]["agent_calls"] for r in rids]) for arm, rids in by_arm.items()}}
    sims = list(summ.values())
    rep["simulator"] = {"tool_calls": sum(s["tool_calls"] for s in sims), "simulated": sum(s["sim_calls"] for s in sims),
                        "cache_hits": sum(s["cache_hits"] for s in sims), "harness": sum(s["harness_calls"] for s in sims),
                        "overflow": sum(s["sim_overflow"] for s in sims), "cost_usd": round(sum(s["sim_cost_usd"] for s in sims), 3)}
    return rep


def markdown(rep: dict) -> str:
    L = ["# Counterfactual router dataset: report", "", f"Config `{rep['config_hash']}`; {rep['tasks']} tasks, {rep['rollouts']} rollouts. "
         "All rewards come from simulated environments (simulation_only).", ""]
    L += ["## 1. Completion", "", "| Arm | Rollouts | Completed | Terminations |", "|---|---|---|---|"]
    L += [f"| {a} | {v['n']} | {v['completed_pct']}% | {dict(v['terminations'])} |" for a, v in rep["q1_completion"].items()]
    L += ["", "## 2. Validity (Astra)", "", "| Arm | Judged | Valid | Uncertain | Invalid | Mean score (95% CI) |", "|---|---|---|---|---|---|"]
    L += [f"| {a} | {v['judged']} | {v['valid_pct']}% | {v['uncertain_pct']}% | {v['invalid_pct']}% | {v['mean_validity_score']} {v['ci']} |"
          for a, v in rep["q2_validity"].items()]
    q3 = rep["q3_bash"]
    L += ["", "## 3. Bash", "", f"{q3['invalid_rollouts']} invalid rollouts; the first critical failure was at a Bash step in {q3['bash_caused_pct']}% of them. "
          f"First failures by tool: {q3['first_critical_failure_at_tool']}. Validity by the agent's Bash share: {q3['valid_pct_by_rollout_bash_share']}. ({q3['note']}.)"]
    L += ["", "## 4. Simulator by agent", "", "Mean dimension scores per arm (1 = no problem):", "", "```", json.dumps(rep["q4_validity_dimensions_by_arm"], indent=1), "```"]
    q5 = rep["q5_pairs"]
    L += ["", "## 5. Valid comparable pairs", "", f"{q5['accepted']} of {q5['pairs']} pairs accepted ({q5['accepted_pct']}%). Rejections: {dict(q5['rejections'])}."]
    L += ["", "## 6. ΔR (quality Opus − Sonnet, 0–10 scale)", "", f"Accepted: {rep['q6_delta_R']['accepted']}; mean 95% CI {rep['q6_delta_R']['mean_ci']}."]
    q7 = rep["q7_preferences"]
    L += ["", "## 7. Which agent did better", "", f"Opus better {q7['opus_better']} ({q7['opus_better_pct']}%), Sonnet better {q7['sonnet_better']} "
          f"({q7['sonnet_better_pct']}%), tie {q7['tie']}. Confident (≥0.7) only: {dict(q7['confident_only'])}."]
    L += ["", "## 8. Routing quality vs cost (accepted pairs)", ""]
    for split, pol in rep["q8_routing"].items():
        if split == "delta_C" or not pol:
            continue
        L += [f"**{split}**", "", "| Policy | Quality | Agent cost | Quality vs Opus | Cost vs Opus |", "|---|---|---|---|---|"]
        L += [f"| {k} | {v['quality']} | ${v['cost_usd']} | {v['quality_vs_opus']} | {v['cost_vs_opus']} |" for k, v in pol.items()]
        L += [""]
    n1, n2 = rep["noise_opus_vs_opus"], rep["noise_judge_retest"]
    L += ["## Noise floors", "", f"Opus vs Opus ({n1['pairs']} pairs): |ΔR| {n1['abs_delta_R']} against main pairs {n1['abs_delta_R_main']}; preferences {dict(n1['preferences'])}.",
          f"Judge test–retest ({n2['pairs']} pairs, order swapped): same preference {n2['same_preference_pct']}%, |ΔR| change {n2['abs_delta_R_change']}.", ""]
    L += ["## Cost realism and simulator", "", f"Simulated Opus cost / production cost on the same task: {rep['cost_realism']['opus_sim_over_production']}.",
          f"Simulator: {rep['simulator']}.", ""]
    return "\n".join(L)


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("--run", required=True)
    ap.add_argument("--config", default=None)
    ap.add_argument("--fake", action="store_true")
    args = ap.parse_args()
    cfg = C.load_config(args.config)
    rd = C.run_dir(cfg, args.run)
    suffix = "_fake" if args.fake else ""
    data = D.load(rd, suffix)
    rows = D.build(cfg, data)
    rep = analyse(cfg, data, rows)
    out = rd / f"dataset{suffix}"
    out.mkdir(exist_ok=True)
    C.write_json(out / "report.json", json.loads(json.dumps(rep, default=dict)))
    (out / "REPORT.md").write_text(markdown(rep))
    print(markdown(rep))


if __name__ == "__main__":
    main()
