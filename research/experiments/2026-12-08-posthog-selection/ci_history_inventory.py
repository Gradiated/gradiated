"""Count unique public workflow runs in the archived frontend metadata and document the sampling frame."""
import argparse
from collections import Counter
import json
from pathlib import Path


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("data",type=Path);parser.add_argument("out",type=Path)
    args=parser.parse_args()
    base=args.data; union={}; frames={}
    def add(name,rows,only_failures=False):
        seen={}; kinds=Counter()
        for r in rows:
            if r.get("wf","frontend")!="frontend":continue
            ident=r["run"];day=r.get("created",r.get("day",""))[:10]
            assert len(day)==10
            record=seen.setdefault(ident,day);assert record==day
            assert union.setdefault(ident,day)==day
            kinds[r.get("conclusion","listed_failure" if only_failures else "unspecified")]+=1
        days=sorted(set(seen.values()))
        frames[name]=dict(unique_runs=len(seen),days_with_rows=len(days),earliest=days[0],latest=days[-1],row_conclusions=dict(kinds))
    for name in ("runs_frontend","ci_frontend","failed_frontend_runs","failed_harvest"):
        with (base/(name+".jsonl")).open() as fp:add(name,map(json.loads,fp),name in ("failed_frontend_runs","failed_harvest"))
    archives=base/"night/archived-shards/days"
    add("april_may_failed_frontend",(r for p in sorted(archives.glob("*.json")) for r in json.loads(p.read_bytes())),True)
    months=Counter(day[:7] for day in union.values())
    result=dict(metadata_sources=frames,union_unique_workflow_runs=len(union),union_days_with_rows=len(set(union.values())),
                union_months=dict(sorted(months.items())),earliest=min(union.values()),latest=max(union.values()),
                scope="Deduplicated by public frontend workflow run ID across the five specified local archives. Coverage may be partial within a day. Workflow metadata alone does not establish a per-file regression. Separate prospective PR sampling frames are recorded independently.")
    args.out.write_text(json.dumps(result,indent=2)+"\n")
    print(result["union_unique_workflow_runs"],result["union_months"])


if __name__=="__main__":
    main()
