"""Measure returning a ready-PR native selection when it already fits the file allowance."""
import argparse
from collections import Counter
import datetime as dt
import gzip
import json
from pathlib import Path


def read(path):
    return json.loads(path.read_bytes())


def measure(cases,root,model,native):
    totals=[Counter() for _ in range(3)]
    known=Counter();seen=set()
    for c in cases:
        s=c["sha"]
        if s in seen:continue
        seen.add(s)
        inp=root/"inputs"/(s+".json.gz");raw=native/(s+".json");pred=model/(s+".json")
        if not inp.exists():
            known["missing_inventory"]+=1;continue
        if not raw.exists() or read(raw).get("error") or read(raw).get("resolverError"):
            known["missing_or_failed_native"]+=1;continue
        if not pred.exists():
            known["missing_model"]+=1;continue
        with gzip.open(inp,"rt") as fp: universe=set(json.load(fp)["paths"])
        rec=read(raw);rank=read(pred)
        assert s==rec["sha"]==rank["sha"] and rank["n"]==len(universe)
        if rec["mode"]=="full":nat=universe
        elif rec["mode"]=="selective":nat=set(rec["paths"])&universe
        else:known["other_native_mode"]+=1;continue
        truth=set(c.get("gold",[]));assert truth<=universe
        known["matched"]+=1;known["matched_with_known_failure"]+=bool(truth)
        for t,frac in zip(totals,(.01,.05,.10),strict=True):
            k=max(1,int(len(universe)*frac));base=set(rank["paths"][:k]);assert len(base)==k and base<=universe
            use=len(nat)<=k;actual=nat if use else base
            t.update(model_calls_skipped=int(use),baseline_files=k,shortcut_files=len(actual),available_files=len(universe))
            if truth:
                b=len(base&truth);a=len(actual&truth)
                t.update(known_files=len(truth),base_changes=int(b>0),shortcut_changes=int(a>0),base_failing_files=b,
                         shortcut_failing_files=a,only_base=int(b>0 and a==0),only_shortcut=int(a>0 and b==0))
    return dict(registered=len(seen),flow=known,by_budget=dict(zip(("1","5","10"),totals)))


def main():
    parser=argparse.ArgumentParser(description=__doc__);parser.add_argument("data",type=Path);parser.add_argument("out",type=Path)
    parser.add_argument("--initial",type=Path);parser.add_argument("--followon",type=Path)
    args=parser.parse_args();n=args.data/"night";vis={"retrospective":args.data/"resume/allfiles","october":args.data/"resume/qwen-ft/dev"}
    result={}
    for name,p in vis.items():
        phase="retro" if name=="retrospective" else "dev"
        result[name]=measure(read(p/"cases.json"),p,n/"portfolio-failure-focused"/phase,n/"native-sets")
    f=n/"fresh-v2";base=f/"portfolio-failure-focused/fresh"
    for panel,path in (("initial",args.initial),("followon",args.followon)):
        if not path:continue
        opening=dt.datetime(2026,12,8,4,0,tzinfo=dt.timezone.utc) if panel=="initial" else dt.datetime(2026,12,8,5,45,tzinfo=dt.timezone.utc)
        assert dt.datetime.now(dt.timezone.utc)>=opening
        for group,rec in read(path/"ref-module-astra.json").items():
            result[panel+"/"+group]=measure(rec.get("per_change",[]),f,base,f/"native")
        if panel=="initial":
            frame=read(n/"finalist-lock/initial.json")["cohorts"]
            key=next(k for k in frame if "random" in k)
            result["random_registered_call_frequency"]=measure(frame[key],f,base,f/"native")
    args.out.write_text(json.dumps(result,indent=2)+"\n")


if __name__=="__main__":main()
