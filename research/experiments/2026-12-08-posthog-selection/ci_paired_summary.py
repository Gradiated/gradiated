"""Describe paired full-suite failures from the predeclared CI-enriched sample, once per head."""
import argparse
from collections import defaultdict
import json
from pathlib import Path

import numpy as np
from fresh_report import permutation


def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("panel",type=Path);parser.add_argument("out",type=Path)
    a=parser.parse_args();panel=json.loads(a.panel.read_text())
    names=("ci_full","ci_forward_reserve","october_checks","october_replication")
    data={};missing=set();ref=None;candidate=None;per={}
    for name in names:
        g=panel.get(name,{})
        per[name]={k:g.get(k,0) for k in ("planned","reported_attempts","completed_changes","zero_confirmed","eligible","paired")}
        missing.update(g.get("eligible_without_predictions",[]))
        for row in g.get("per_change",[]):
            sha=row["sha"]
            if sha in data:assert row==data[sha]
            data[sha]=row
        if g.get("paired"):
            ref=g["paired_reference"];candidate,=set(g["metrics"])-{ref}
    rows=list(data.values());grouped=defaultdict(list)
    for i,r in enumerate(rows):grouped[r["pr"]].append(i)
    result=dict(by_source=per,eligible_unique_heads=len(set(data)|missing),paired_unique_heads=len(rows),
                paired_prs=len(grouped),reference=ref,candidate=candidate)
    if rows:
        branches=list(grouped.values());rng=np.random.default_rng(907)
        draws=[np.concatenate([branches[j] for j in rng.integers(len(branches),size=len(branches))]) for _ in range(5000)]
        a_counts=np.asarray([r["files"][candidate] for r in rows]);b_counts=np.asarray([r["files"][ref] for r in rows])
        delta=(a_counts>0).astype(int)-(b_counts>0).astype(int)
        result["known_failing_files"]=sum(len(r["gold"]) for r in rows)
        result["methods"]={m:dict(caught=(c>0).sum(0).tolist(),files=c.sum(0).tolist()) for m,c in ((candidate,a_counts),(ref,b_counts))}
        result["only_candidate"]=(delta>0).sum(0).tolist();result["only_reference"]=(delta<0).sum(0).tolist()
        result["difference_95pp"]=np.percentile([delta[ix].mean(0)*100 for ix in draws],[2.5,97.5],axis=0).tolist()
        result["paired_pr_permutation_p"]=permutation(delta,rows)
    a.out.write_text(json.dumps(result,indent=2)+"\n")


if __name__=="__main__":main()
