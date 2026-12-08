"""Recount matched selectors using only assertion identities reproduced in all six control runs."""
import argparse
from collections import Counter, defaultdict
import json
from pathlib import Path

from first_failure_rank import ranking


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("night", type=Path)
    parser.add_argument("out", type=Path)
    args = parser.parse_args()
    n = args.night
    audit = n / "alternating-audit"
    expected = json.loads((audit / "frame.json").read_bytes())
    totals = Counter(registered=len(expected))
    groups = defaultdict(list)
    detailed = []
    methods = {"focused": n/"fresh-v2/portfolio-failure-focused/fresh", "astra_sharded_coverage": n/"fresh-v2/astra-shard-module",
               "astra_two_pass_coverage": n/"fresh-v2/ref-module-astra"}
    meta = {r["sha"]:r for r in json.loads((n/"fresh-v2/blind-cases.json").read_bytes())}
    for c in expected:
        p = audit/"results"/(c["sha"]+".json")
        if not p.exists():
            totals["pending"] += 1
            continue
        r = json.loads(p.read_bytes())
        assert all(r[k] == c[k] for k in c)
        if "error" in r:
            totals["errors"] += 1
            continue
        totals["completed"] += 1
        passed, verdicts = [], {}
        for file in c["suites"]:
            head = [q["head"][file] for q in r["rounds"]]
            base = [q["base"][file] for q in r["rounds"]]
            shared = sorted(set.intersection(*(set(q["failures"]) for q in head)))
            conclusive = all(q["status"] == "fail" for q in head) and all(q["status"] == "pass" for q in base) and bool(shared)
            totals["original_confirmed_files"] += 1
            totals["after_alternating_audit"] += int(conclusive)
            if conclusive:
                passed.append(file)
            verdicts[file] = dict(head=[q["status"] for q in head],base=[q["status"] for q in base],
                                  common_head_failed_assertions=shared,confirmed=conclusive)
        totals["retained_heads"] += bool(passed)
        scores = {}
        for name, folder in methods.items():
            dest = folder / (c["sha"] + ".json")
            if dest.is_file():
                order = ranking(dest)
                size = meta[c["sha"]]["n_universe_run"]
                scores[name] = [len(set(passed).intersection(order[:max(1,int(b*size))])) for b in (.01,.05,.1)]
        group = ("ci_identified" if any(k in {"ci_full","ci_forward_reserve","october_checks","october_replication"} for k in c["cohorts"])
                 else c["cohorts"][0])
        entry = dict(sha=c["sha"],pr=c["pr"],cohort=group,confirmed=passed,suites=verdicts,files_selected=scores)
        groups[group].append(entry)
        detailed.append(entry)
    summaries = {}
    for group, records in groups.items():
        valid = [r for r in records if r["confirmed"]]
        comparisons = {}
        for ref in ("astra_sharded_coverage","astra_two_pass_coverage"):
            paired = [r for r in valid if ref in r["files_selected"] and "focused" in r["files_selected"]]
            comparisons[ref] = dict(paired=len(paired),known_files=sum(len(r["confirmed"]) for r in paired),
                                    methods={m:dict(caught=[sum(r["files_selected"][m][j]>0 for r in paired) for j in range(3)],
                                                    files=[sum(r["files_selected"][m][j] for r in paired) for j in range(3)]) for m in ("focused",ref)})
        summaries[group] = dict(completed=len(records),retained=len(valid),retained_prs=len({r["pr"] for r in valid}),comparisons=comparisons)
    args.out.write_text(json.dumps(dict(budgets_percent=[1,5,10],totals=totals,cohorts=summaries,changes=detailed),indent=2)+"\n")


if __name__ == "__main__":
    main()
