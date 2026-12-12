"""Measure how always scheduling edited Jest tests changes a fixed-budget selector."""
import argparse
from collections import Counter
import json
from pathlib import Path
import zlib

import numpy as np
from dependency import git


def main():
    parser=argparse.ArgumentParser()
    for arg in ("repo","cases","out"):
        parser.add_argument(arg,type=Path)
    parser.add_argument("methods",nargs="+")
    args=parser.parse_args()
    cases=json.loads(args.cases.read_text())
    dirs={k:Path(v) for k,v in (s.split("=",1) for s in args.methods)}
    result={k:{pct:Counter() for pct in (1,5,10)} for k in dirs}
    edits=[]
    for c in cases:
        sha=c["sha"]
        raw=git(args.repo,"diff","--name-only","--no-renames","-z",c["merge_base"],sha)
        changed={r.decode(errors="surrogateescape") for r in raw.split(b"\0") if r}
        inventory=None
        for method,folder in dirs.items():
            r=json.loads((folder/(sha+".json")).read_text())
            n=len(r["paths"])
            assert n==c["n_universe_run"] and len(r["scores"])==n
            if inventory is None:
                inventory=set(r["paths"])
                edits.append(len(inventory&changed))
            assert inventory==set(r["paths"])
            touched=inventory&changed
            gold=set(c["gold"])
            assert not gold&touched
            tie=np.random.default_rng(zlib.crc32(sha.encode())).random(n)
            rank=np.lexsort((tie,-np.asarray(r["scores"])))
            paths=[r["paths"][i] for i in rank]
            mandatory=[p for p in paths if p in touched]+[p for p in paths if p not in touched]
            for pct in (1,5,10):
                k=max(1,int(n*(pct/100)))
                raw_top=set(paths[:k])
                strict=set(mandatory[:k]);union=raw_top|touched
                row=result[method][pct]
                row.update(changes=1,selected_files=k,baseline_caught=int(bool(gold&raw_top)),baseline_gold_files=len(gold&raw_top),
                           edited_inside_baseline=len(touched&raw_top),baseline_plus_edited_files=len(union),
                           baseline_plus_edited_caught=int(bool(gold&union)),mandatory_within_budget_caught=int(bool(gold&strict)),
                           mandatory_within_budget_gold_files=len(gold&strict),changes_edited_exceed_budget=int(len(touched)>k))
    report=dict(changes=len(cases),edited_files_total=sum(edits),changes_with_edits=sum(bool(i) for i in edits),
                median_edits=float(np.median(edits)),max_edits=max(edits),methods=result)
    args.out.write_text(json.dumps(report,indent=2)+"\n")
    for name,b in result.items():
        print(name,[(k,b[k]["baseline_caught"],b[k]["mandatory_within_budget_caught"],
                     b[k]["baseline_plus_edited_files"]-b[k]["selected_files"]) for k in b])


if __name__=="__main__":
    main()
