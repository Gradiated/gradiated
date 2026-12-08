"""Evaluate frozen, label-blind predictions against recent replay results, separated by ascertainment."""
import argparse
from collections import Counter,defaultdict
import itertools
import gzip
import hashlib
import json
from pathlib import Path

import numpy as np
from compare import measure

def permutation(rows,cases):
    grouped=defaultdict(list)
    for count,case in zip(rows,cases,strict=True):
        grouped[case["pr"]].append(count)
    # The null swaps the methods together for every change in a PR.
    effects=np.array([np.sum(v,axis=0) for v in grouped.values()])
    p=[]
    for col in effects.T:
        nonzero=col[col!=0]
        if len(nonzero)<=18:
            vals=[abs(np.dot(s,nonzero)) for s in itertools.product((-1,1),repeat=len(nonzero))]
            p.append(float(np.mean(np.array(vals)>=abs(col.sum()))))
        else:
            rng=np.random.default_rng(907)
            vals=np.abs(rng.choice([-1,1],(25000,len(nonzero)))@nonzero)
            p.append(float((1+sum(vals>=abs(col.sum())))/(1+len(vals))))
    return p
def main():
    p=argparse.ArgumentParser()
    p.add_argument("lock",type=Path,help="Pre-outcome JSON with primary_candidate and reference directory keys")
    p.add_argument("blind_cases",type=Path)
    p.add_argument("results",type=Path)
    p.add_argument("out",type=Path)
    p.add_argument("methods",nargs="+",help="method=folder, both frozen primary methods are required")
    p.add_argument("--audit",required=True,type=Path,help="Label-free PR identity audit")
    p.add_argument("--state",action="append",default=[],help="cohort=state-manifest; repeated for multiple batches")
    p.add_argument("--identity",choices=("eligible","tree_eligible"),default="eligible")
    p.add_argument("--panel",type=Path,help="Frozen cohort membership and identity audit")
    p.add_argument("--commitments",type=Path,help="Pre-unseal input and prediction SHA256 manifest")
    p.add_argument("--one-head-per-pr",action="store_true",help="Choose one registered head per PR by SHA hash before considering its outcome")
    p.add_argument("--max-other",type=int,help="Sensitivity analysis on initially unclassified tests")
    a=p.parse_args()
    audit=json.loads(a.audit.read_text())["details"]
    planned=defaultdict(set)
    for spec in a.state:
        name,filename=spec.split("=",1)
        planned[name].update(r["sha"] for r in map(json.loads,Path(filename).open()))
    registry=None; ordinal={}; representatives={}
    if a.panel:
        snapshot=json.loads(a.panel.read_text());audit=snapshot["audit"];registry=snapshot["cohorts"]
        for name,group in registry.items():
            planned[name].update(row["sha"] for row in group)
            for row in group:
                ordinal[name,row["sha"]]=row["pr"]
                key=name,row["pr"]
                representatives[key]=min(representatives.get(key,row["sha"]),row["sha"],key=lambda s:hashlib.sha256(s.encode()).digest())
    if a.one_head_per_pr and registry is None:p.error("A frozen panel is required for one-head-per-PR evaluation")
    commitments=json.loads(a.commitments.read_text()) if a.commitments else None
    attempts=defaultdict(set)
    lock=json.loads(a.lock.read_text())
    labels={r["sha"]:r for r in json.loads(a.blind_cases.read_text())}
    methods=dict((k,Path(v)) for k,v in (s.split("=",1) for s in a.methods))
    primary,reference=lock["primary_candidate"],lock["reference"]
    assert {primary,reference}<=methods.keys() and primary!=reference
    ordered={reference:methods[reference],primary:methods[primary]}
    records=defaultdict(dict)
    rejected=defaultdict(Counter)
    for f in sorted(a.results.rglob("*.result.json")):
        r=json.loads(f.read_text())
        name=("repair_followon" if r["src"]=="later_test_repair_parent" else "october_checks" if r["src"]=="october_check_run" else "repair_parents" if r["src"]=="october_test_repair_parent" else "october_replication" if r["src"]=="october_unseen_ci_jest_fail" else "random_recent" if r["src"]=="random_recent_frontend" else "ci_forward_reserve" if r["src"]=="reserved_ci_jest_fail" else "ci_full" if r["src"]=="ci_jest_fail" else
              ("edit_targeted" if f.parent.name=="sampled-replay" else "edit_full"))
        s=r["sha"]
        if registry is not None:
            if name not in registry or s not in planned[name]:raise ValueError(f"Unregistered replay in this panel: {name}/{s}")
            assert r["pr"]==ordinal[name,s]
        attempts[name].add(s)
        if a.one_head_per_pr and representatives[name,r["pr"]]!=s:
            rejected[name]["nonrepresentative_head_attempts"]+=1
            continue
        if r.get("error"):
            rejected[name]["replay_error_attempts"]+=1
            continue
        if not audit.get(str(r["pr"]),{}).get(a.identity):
            rejected[name]["unverified_branch_identity"]+=1
            continue
        if s not in labels:
            rejected[name]["missing_blind_inventory"]+=1
            continue
        c=labels[s]
        assert c["merge_base"]==r["base"] and c["n_universe_run"]==r["n"]
        if name!="edit_targeted" and r["tested"]!=r["n"]:
            rejected[name]["incomplete_suite"]+=1
            continue
        if a.max_other is not None and r["n_other"]>a.max_other:
            rejected[name]["unknown_suite_statuses"]+=1
            continue
        gold=sorted(set(r["positive"]))
        assert all(r["base_status"][test]=="pass" and test in r["stable"] for test in gold)
        if s in records[name]:
            assert records[name][s]["gold"]==gold
        records[name][s]=dict(c,gold=gold,n_other=r["n_other"],pr=r["pr"],branch=r["branch"])
    output={}
    for name in sorted(set(records)|set(rejected)|set(planned)):
        cases=list(records[name].values())
        eligible=[c for c in cases if 1<=len(c["gold"])<=5]
        paired=[c for c in eligible if all((f/(c["sha"]+".json")).is_file() for f in ordered.values())]
        report={"planned":len(planned[name]),"reported_attempts":len(attempts[name]),"without_final_attempt":sorted(planned[name]-attempts[name]),"completed_changes":len(cases),"completed_prs":len({c["pr"] for c in cases}),
                "zero_confirmed":sum(not c["gold"] for c in cases),"over_five_confirmed":sum(len(c["gold"])>5 for c in cases),
                "eligible":len(eligible),"paired":len(paired),"paired_prs":len({c["pr"] for c in paired}),
                "eligible_without_predictions":[c["sha"] for c in eligible if c not in paired],
                "sum_other_test_statuses":sum(c["n_other"] for c in cases),"exclusions":dict(rejected[name])}
        report["model_availability"]={k:sum((v/(c["sha"]+".json")).is_file() for c in eligible) for k,v in ordered.items()}
        if paired:
            before_lock=Counter()
            for c in paired:
                source=a.blind_cases.parent/"inputs"/(c["sha"]+".json.gz")
                if commitments and c["sha"] in commitments["inputs"]:
                    assert hashlib.sha256(source.read_bytes()).hexdigest()==commitments["inputs"][c["sha"]]
                with gzip.open(source,"rt") as fp: universe=json.load(fp)["paths"]
                assert len(universe)==len(set(universe))==c["n_universe_run"] and set(c["gold"])<=set(universe)
                for folder in ordered.values():
                    raw=(folder/(c["sha"]+".json")).read_bytes()
                    pred=json.loads(raw)
                    if commitments:
                        method=next(k for k,v in ordered.items() if v==folder)
                        checksum=commitments["predictions"].get(method,{}).get(c["sha"])
                        if checksum:
                            assert hashlib.sha256(raw).hexdigest()==checksum
                            before_lock[method]+=1
                    assert pred["sha"]==c["sha"] and set(pred["paths"])<=set(universe)
                    if "scores" in pred: assert pred["paths"]==universe
            data,counts=measure([dict(c,branch="pr-"+str(c["pr"])) for c in paired],ordered)
            delta=(counts[primary]>0).astype(int)-(counts[reference]>0).astype(int)
            report.update(data)
            if commitments:report["paired_predictions_already_committed"]={k:before_lock[k] for k in ordered}
            report["only_primary"]=(delta>0).sum(axis=0).tolist()
            report["only_astra"]=(delta<0).sum(axis=0).tolist()
            report["paired_pr_permutation_p"]=permutation(delta,paired)
            report["per_change"]=[dict(sha=c["sha"],pr=c["pr"],gold=c["gold"],n=c["n_universe_run"],
                                       files={k:v[i].tolist() for k,v in counts.items()}) for i,c in enumerate(paired)]
        report["eligible_prs"]=len({c["pr"] for c in eligible})
        report["eligible_known_failing_files"]=sum(len(c["gold"]) for c in eligible)
        report["eligible_zero_other"]=sum(c["n_other"]==0 for c in eligible)
        output[name]=report
    a.out.write_text(json.dumps(output,indent=2))
if __name__=="__main__":
    main()
