"""Admit additional training failures after a full replay and a branch-identity check."""
import argparse
from collections import Counter
import json
from pathlib import Path
import shutil
import subprocess
import sys


def main():
    parser=argparse.ArgumentParser()
    for arg in ("repo","data","incoming","out"):
        parser.add_argument(arg,type=Path)
    args=parser.parse_args()
    night=args.data/"night"
    code=Path(__file__).parent
    original=json.loads((args.data/"resume/expanded/cohort.json").read_text())
    excluded={r["branch"] for r in original}
    excluded_shas={r["sha"] for r in original}
    excluded_prs=set(map(int,json.loads((night/"branch-audit.json").read_text())["details"]))
    for file in (night/"run-metadata").glob("*.json"):
        row=json.loads(file.read_text())
        if not isinstance(row,dict) or row.get("branch") not in excluded:
            continue
        assoc=file.parent/("associated-"+row["sha"]+".json")
        excluded_prs.update(p["number"] for p in row["prs"]+(json.loads(assoc.read_text()) if assoc.exists() else []))
    for audit in ("fresh-states.jsonl","fixup-states.jsonl","forward-reserve.jsonl","random-recent.jsonl"):
        for r in map(json.loads,(night/audit).open()):
            excluded.add(r["branch"])
            excluded_shas.add(r["sha"])
    selected={}
    seen=set()
    counts=Counter()
    for file in sorted(args.incoming.glob("*.result.json")):
        r=json.loads(file.read_text())
        counts["attempts"]+=1
        if r.get("error"):
            counts["replay_error"]+=1
            continue
        if r["src"]!="additional_training_ci" or r["created"]>="2026-10-01" or r["pr"] in excluded_prs or r["branch"] in excluded or r["sha"] in excluded_shas or r["pr"] in seen:
            counts["excluded_identity"]+=1
            continue
        if not r["full"] or r["n"]!=r["tested"]:
            counts["incomplete_replay"]+=1
            continue
        gold=sorted(set(r["positive"]))
        if not 1<=len(gold)<=5:
            counts["zero_or_over_five"]+=1
            continue
        if r["n_other"]>.03*r["n"]:
            counts["more_than_three_percent_inconclusive"]+=1
            continue
        assert all(g in r["stable"] and r["base_status"][g]=="pass" for g in gold)
        inv=json.loads((args.incoming/(r["sha"]+".inventory.json")).read_text())
        assert len(inv["paths"])==r["n"] and not set(inv["changed"])&set(gold)
        seen.add(r["pr"])
        selected[r["sha"]]=r
    args.out.mkdir(exist_ok=True,parents=True)
    raw=args.out/"inventories"
    raw.mkdir(exist_ok=True)
    for sha in selected:
        shutil.copyfile(args.incoming/(sha+".inventory.json"),raw/(sha+".inventory.json"))
    states=args.out/"states.jsonl"
    states.write_text("".join(json.dumps({k:r[k] for k in ("sha","created","branch","pr","src")})+"\n" for r in selected.values()))
    args.out.joinpath("admission.json").write_text(json.dumps(dict(**counts,admitted=len(selected),changes=list(selected)),indent=2))
    print("admission",dict(counts),"admitted",len(selected),flush=True)
    if not selected:
        return
    subprocess.run([sys.executable,str(code/"prepare_blind.py"),str(args.repo),str(raw),str(args.out),"--states",str(states)],check=True)
    cases=json.loads((args.out/"blind-cases.json").read_text())
    assert {r["sha"] for r in cases}==selected.keys()
    for case in cases:
        r=selected[case["sha"]]
        case.update(gold=sorted(r["positive"]),source="additional_training_ci",full=True,set="extra_replay",sid=r["sid"])
    (args.out/"cases.json").write_text(json.dumps(cases))
    combined=args.out/"combined"
    (combined/"night/mining").mkdir(exist_ok=True,parents=True)
    earlier=json.loads((night/"mining/cases.json").read_text())
    (combined/"night/mining/cases.json").write_text(json.dumps(earlier+cases))
    for rel,target in (("resume",args.data/"resume"),("night/portable",night/"portable"),("night/dependencies",night/"dependencies")):
        link=combined/rel
        if not link.exists():
            link.symlink_to(target.resolve(),target_is_directory=True)


if __name__=="__main__":
    main()
