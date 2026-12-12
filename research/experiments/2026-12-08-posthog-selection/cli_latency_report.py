"""Verify the frozen portfolio's ranked paths and report chronological cross-PR cache latency."""
import argparse
import gzip
import json
from pathlib import Path
import numpy as np


def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("plan",type=Path);parser.add_argument("outputs",type=Path)
    parser.add_argument("reference",type=Path);parser.add_argument("out",type=Path)
    parser.add_argument("--model", default="co-edit-initialized portfolio")
    args=parser.parse_args()
    with gzip.open(args.plan,"rt") as fp:cases=json.load(fp)
    rows=[]
    for c in cases:
        rec=json.loads((args.outputs/(c["sha"]+".json")).read_text())
        ref=json.loads((args.reference/(c["sha"]+".json")).read_text())
        assert rec["sha"]==ref["sha"]==c["sha"] and rec["merge_base"]==c["merge_base"]
        order=[v["path"] for v in rec["ranking"]]
        assert len(order)==rec["inventory_files"]==len(set(order)) and set(order)==set(c["paths"])
        k=max(1,int(len(order)*.01));m=max(1,int(len(order)*.10))
        assert rec["files"]==order[:k]
        top=ref["paths"]
        rows.append(dict(sha=c["sha"],day=c["day"],inventory=len(order),k=k,seconds=rec["seconds"],
                         ordered_match_at_one=sum(a==b for a,b in zip(order[:k],top[:k],strict=True)),
                         set_overlap_at_one=len(set(order[:k])&set(top[:k])),
                         ten_percent=m,ordered_match_at_ten=sum(a==b for a,b in zip(order[:m],top[:m],strict=True)),
                         set_overlap_at_ten=len(set(order[:m])&set(top[:m]))))
    warm=np.array([r["seconds"] for r in rows[1:]])
    artifact=dict(hardware="One B300, concurrent CPU and GPU replay/research jobs, fresh process per change",model=args.model,
                  sample="Ten prespecified historical changes spaced chronologically; one empty document/parser cache then nine distinct changes",
                  cold_seconds=rows[0]["seconds"],warm_changes=len(warm),warm_seconds_min_median_p95_max=np.percentile(warm,[0,50,95,100]).tolist(),
                  one_percent_identical_sets=sum(r["k"]==r["set_overlap_at_one"] for r in rows),one_percent_identical_order=sum(r["k"]==r["ordered_match_at_one"] for r in rows),
                  ten_percent_identical_sets=sum(r["ten_percent"]==r["set_overlap_at_ten"] for r in rows),rows=rows)
    args.out.write_text(json.dumps(artifact,indent=2))
    print({k:v for k,v in artifact.items() if k not in {"rows","hardware","sample"}},flush=True)
if __name__=="__main__":main()
