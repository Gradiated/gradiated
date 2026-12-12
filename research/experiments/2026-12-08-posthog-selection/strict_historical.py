"""Recheck the earlier reference failures using the fresh assertion-level replay protocol."""
import argparse
from collections import Counter
import json
from pathlib import Path


def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("cases",type=Path)
    parser.add_argument("out",type=Path)
    parser.add_argument("--results",type=Path)
    args=parser.parse_args()
    cases=json.loads(args.cases.read_text())
    if not args.results:
        with args.out.open("w") as fp:
            for c in cases:
                row=dict(sid="historical-strict:"+c["sha"],sha=c["sha"],base_tip=c["merge_base"],branch=c["branch"],
                         pr=None,created=c["day"],src="historical_positive_recheck",sampled_tests=c["gold"])
                fp.write(json.dumps(row)+"\n")
        return
    reasons=Counter()
    strict=[]
    for c in cases:
        f=args.results/(c["sha"]+".result.json")
        if not f.exists():
            reasons["pending"]+=1
            continue
        r=json.loads(f.read_text())
        if r.get("error"):
            reasons["replay_error"]+=1
            continue
        assert r["base"]==c["merge_base"] and r["n"]==c["n_universe_run"] and r["tested"]==len(c["gold"])
        positives=set(r["positive"])
        assert positives<=set(c["gold"])
        reasons["rechecked_cases"]+=1
        reasons["rechecked_files"]+=r["tested"]
        reasons["observed_positive_files"]+=len(positives)
        reasons["inconclusive_initial_files"]+=r["n_other"]
        if positives:
            strict.append(dict(c,gold=sorted(positives)))
        else:
            reasons["no_reconfirmed_positive"]+=1
    args.out.write_text(json.dumps(strict))
    print(dict(reasons),"strict cases",len(strict),flush=True)


if __name__=="__main__":
    main()
