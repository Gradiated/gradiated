"""Measure edited-suite inclusion under fixed and additional test budgets."""
import argparse
from collections import Counter
import datetime as dt
import gzip
import json
from pathlib import Path
import subprocess
import zlib

import numpy as np


def read(p):return json.loads(p.read_bytes())


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    for name in ("repo","data","out"):parser.add_argument(name,type=Path)
    parser.add_argument("--initial",type=Path);parser.add_argument("--followon",type=Path)
    a=parser.parse_args();n=a.data/"night";f=n/"fresh-v2";cache={};result={}
    def group(name,root,cases,methods):
        report={}
        for label,folder in methods.items():
            ctr=Counter(registered=len(cases));modes={k:Counter() for k in ("original","edited_inside","edited_plus_one_percent","original_on_feasible")}
            for c in cases:
                s=c["sha"];p=folder/(s+".json")
                if not p.is_file():ctr["missing_prediction"]+=1;continue
                with gzip.open(root/"inputs"/(s+".json.gz"),"rt") as fp:universe=json.load(fp)["paths"]
                eligible=set(universe);y=set(c.get("gold",[]));assert y<=eligible
                if s not in cache:
                    raw=subprocess.check_output(["git","-C",str(a.repo),"diff","--name-only","--no-renames","-z",c["merge_base"],s],timeout=60)
                    cache[s]={v.decode() for v in raw.split(b"\0") if v}
                edited=cache[s]&eligible
                assert not y&edited
                pred=read(p);paths=pred["paths"];k=max(1,len(universe)//100)
                if "scores" in pred:
                    assert paths==universe
                    tie=np.random.default_rng(zlib.crc32(s.encode())).random(len(paths))
                    paths=[paths[i] for i in np.lexsort((tie,-np.asarray(pred["scores"])))]
                unchanged=[p for p in paths if p not in edited]
                if len(unchanged)<min(k,len(universe)-len(edited)):
                    ctr["ranking_too_short"]+=1;continue
                sets={"original":set(paths[:k]),"edited_plus_one_percent":edited|set(unchanged[:k])}
                if len(edited)<=k:
                    sets["original_on_feasible"]=sets["original"];sets["edited_inside"]=edited|set(unchanged[:k-len(edited)])
                else:ctr["infeasible_edited_inside"]+=1
                ctr.update(with_edited_tests=int(bool(edited)),edited_files=len(edited),edited_already_in_original=len(edited&sets["original"]))
                for kind,selection in sets.items():
                    count=len(selection&y);modes[kind].update(changes=1,selected=len(selection),eligible_files=len(universe),known_failing_files=len(y),
                                     changes_with_known_failure=int(bool(y)),caught=int(count>0),failing_files_selected=count)
            report[label]=dict(flow=ctr,policies=modes)
        result[name]=report
    root=a.data/"resume/allfiles"
    group("retrospective",root,read(root/"cases.json"),{"focused":n/"portfolio-failure-focused/retro","astra_two_pass_coverage":n/"ref-module-astra-retro","astra_all_file_coverage":n/"astra-shard-module-retro"})
    for scope,rep in (("initial",a.initial),("followon",a.followon)):
        if not rep:continue
        cutoff=dt.datetime(2026,12,8,4,0,tzinfo=dt.timezone.utc) if scope=="initial" else dt.datetime(2026,12,8,5,45,tzinfo=dt.timezone.utc)
        assert dt.datetime.now(dt.timezone.utc)>=cutoff
        cases={c["sha"]:c for c in read(f/"blind-cases.json")}
        data=read(rep/"ref-module-astra.json")
        groups={key:rows.get("per_change",[]) for key,rows in data.items()}
        if scope=="initial":
            groups["unique_ci_changes"]=list({r["sha"]:r for key in ("ci_full","ci_forward_reserve","october_checks","october_replication") for r in groups.get(key,[])}.values())
        for key,rows in groups.items():
            group(scope+"/"+key,f,[dict(cases[r["sha"]],gold=r["gold"]) for r in rows],{"focused":f/"portfolio-failure-focused/fresh","astra_two_pass_coverage":f/"ref-module-astra","astra_all_file_coverage":f/"astra-shard-module"})
    a.out.write_text(json.dumps(result,indent=2)+"\n")


if __name__=="__main__":main()
