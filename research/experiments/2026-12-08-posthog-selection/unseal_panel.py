"""Collect one frozen prospective panel, compare the predeclared methods, and report attrition."""
import argparse
import datetime as dt
import hashlib
import json
from pathlib import Path
import subprocess
import sys
import tarfile
import tempfile

from freeze_campaign import digest,predict_dir

DIRECTORIES={"initial":["fresh-replay","fresh-retry","rollup-replay","reserve-replay-0","reserve-replay-1","fresh-edit-full",
                        "sampled-replay","random-replay","repair-replay-0","repair-replay-1","repair-replay-2","october-check-replay"],
             "followon":[f"followon-{batch}-replay-{i}" for batch in ("first","rest") for i in range(3)]+["frontend-repair-full","frontend-repair-targeted-0","frontend-repair-targeted-1"]}


def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("night",type=Path);parser.add_argument("lock",type=Path);parser.add_argument("panel",choices=DIRECTORIES)
    parser.add_argument("out",type=Path);parser.add_argument("--cached",action="store_true")
    args=parser.parse_args();n=args.night;f=n/"fresh-v2";out=args.out;code=Path(__file__).resolve().parent
    utc=dt.datetime.now(dt.timezone.utc)
    opening=dt.datetime(2026,12,8,4 if args.panel=="initial" else 5,0 if args.panel=="initial" else 45,tzinfo=dt.timezone.utc)
    if utc<opening:parser.error("This panel is still sealed")
    lock=json.loads((args.lock/"lock.json").read_text())
    assert not lock["preview"] and dt.datetime.fromisoformat(lock["locked_at"])<=utc
    backup=json.loads((n/"freeze-archive/verified.json").read_text())
    assert backup["verified_bytes"] > 0 and digest(n/"freeze-archive/retrieval-and-coverage.tar.gz")==backup["sha256"]
    for name in (args.panel,"predictions"):assert digest(args.lock/(name+".json"))==lock["panels"][name]
    out.mkdir(exist_ok=True,parents=True);raw=n/("opened-"+args.panel);raw.mkdir(exist_ok=True)
    if not args.cached:
        allowed=DIRECTORIES[args.panel]
        command="cd ~/night && for d in "+" ".join(allowed)+'; do if test -d "$d"; then find "$d" -maxdepth 1 -name "*.result.json" -print0; fi; done | tar --null -T - -czf -'
        with tempfile.TemporaryFile() as temp:
            subprocess.run(["tools/gradctl/gradctl","compute","ssh","--provider","nebius","tsel-exec-js6","--",command],stdout=temp,check=True,timeout=240)
            temp.seek(0)
            with tarfile.open(fileobj=temp,mode="r:gz") as archive:
                for m in archive:
                    p=Path(m.name)
                    assert m.isfile() and len(p.parts)==2 and p.parts[0] in allowed and p.name.endswith(".result.json")
                    dest=raw/p;dest.parent.mkdir(exist_ok=True);data=archive.extractfile(m).read()
                    if dest.exists(): assert data==dest.read_bytes()
                    else: dest.write_bytes(data)
    primary=lock["primary_candidate"];challenger=lock["retrospective_challenger"];ref=lock["reference"]
    pairs=[("primary",primary,ref,"eligible",[]),("primary-strict",primary,ref,"eligible",["--max-other","0"]),
           ("one-head-per-pr",primary,ref,"eligible",["--one-head-per-pr"]),
           ("listed-current-heads",primary,ref,"eligible",["--require-current-heads"]),
           ("newly-created",primary,ref,"eligible",["--newly-created-only"]),
           ("earlier-tree","dependency_tree","astra-code","tree_eligible",[]),
           ("retrospective-challenger",challenger,ref,"eligible",[]),
           ("cpu-control","mix-coverage-cpu",ref,"eligible",[])]
    pairs.extend((r,primary,r,"eligible",[]) for r in lock["references_also_reported"])
    for label,model,against,identity,extra in pairs:
        spec=out/(label+"-comparison.json");spec.write_text(json.dumps(dict(primary_candidate=model,reference=against)))
        cmd=[sys.executable,str(code/"fresh_report.py"),str(spec),str(f/"blind-cases.json"),str(raw),str(out/(label+".json")),
             model+"="+str(predict_dir(f,model)),against+"="+str(predict_dir(f,against)),"--panel",str(args.lock/(args.panel+".json")),
             "--commitments",str(args.lock/"predictions.json"),"--audit",str(n/"branch-audit.json"),"--identity",identity,*extra]
        subprocess.run(cmd,check=True,timeout=420)
    if args.panel=="initial":
        subprocess.run([sys.executable,str(code/"ci_paired_summary.py"),str(out/"primary.json"),str(out/"ci-unique-paired.json")],
                       check=True,timeout=240)
    (out/"as-of.json").write_text(json.dumps(dict(collected_at=utc.isoformat(),panel=args.panel,lock_sha256=digest(args.lock/"lock.json"))))
    summary=json.loads((out/"primary.json").read_text())
    # Only change IDs enter the provider queue. Test paths and replay outcomes stay in this evaluator.
    missing=set(sha for group in summary.values() for sha in group["eligible_without_predictions"])
    priority=[row["sha"] for group in json.loads((args.lock/(args.panel+".json")).read_text())["cohorts"].values() for row in group if row["sha"] in missing]
    path=n/("priority-"+args.panel+".json");temp=path.with_suffix(".tmp")
    temp.write_text(json.dumps(list(dict.fromkeys(priority))));temp.replace(path)
    print({k:(r["planned"],r["completed_changes"],r["eligible"],r["paired"],{m:v["caught"] for m,v in r.get("metrics",{}).items()}) for k,r in summary.items()},flush=True)

if __name__=="__main__":main()
