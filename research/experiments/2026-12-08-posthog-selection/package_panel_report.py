"""Open the independently registered package-change sample and measure only verified failures."""
import argparse
from collections import Counter
import datetime as dt
import json
from pathlib import Path
import subprocess
import tarfile
import tempfile
import zlib

import numpy as np
from freeze_campaign import digest
from package_fallback import trigger

CONFIG={"package.json","pnpm-lock.yaml","pnpm-workspace.yaml"}


def main():
    parser=argparse.ArgumentParser(description=__doc__);parser.add_argument("panel",type=Path);parser.add_argument("out",type=Path)
    a=parser.parse_args();f=a.panel;now=dt.datetime.now(dt.timezone.utc)
    if now<dt.datetime(2026,12,8,6,15,tzinfo=dt.timezone.utc):parser.error("The package outcomes are still sealed")
    spec=json.loads(Path(__file__).with_name("package_fallback_lock.json").read_text())
    assert dt.datetime.fromisoformat(spec["locked_at"])<dt.datetime(2026,12,8,6,15,tzinfo=dt.timezone.utc)
    frame=json.loads((f/"frame.json").read_text())
    assert frame["frame_sha256"]==digest(f/"states.jsonl")
    states=list(map(json.loads,(f/"states.jsonl").open()))
    if (f/"ci-supplement.jsonl").exists():states.extend(map(json.loads,(f/"ci-supplement.jsonl").open()))
    registry={r["sha"]:r for r in states};assert len(registry)==len(states)==len({r["pr"] for r in states})
    raw=f/"opened";raw.mkdir(exist_ok=True)
    cmd='cd ~/night/package-panel && for d in replays extra; do if test -d "$d"; then find "$d" -maxdepth 1 -name "*.result.json" -print0; fi; done | tar --null -T - -czf -'
    with tempfile.TemporaryFile() as temp:
        subprocess.run(["tools/gradctl/gradctl","compute","ssh","--provider","nebius","tsel-exec-js6","--",cmd],stdout=temp,check=True,timeout=240)
        temp.seek(0)
        with tarfile.open(fileobj=temp,mode="r:gz") as archive:
            for m in archive:
                p=Path(m.name)
                assert m.isfile() and len(p.parts)==2 and p.parts[0] in {"replays","extra"} and p.name.endswith(".result.json")
                content=archive.extractfile(m).read();dest=raw/p.name
                if dest.exists():assert dest.read_bytes()==content
                else:dest.write_bytes(content)
    blind={c["sha"]:c for c in json.loads((f/"blind-cases.json").read_text())} if (f/"blind-cases.json").is_file() else {}
    identity=json.loads((f/"identity-audit.json").read_bytes())["details"]
    assert set(identity)==set(registry)
    output={};details=[]
    for src in ("package_ci_failure","package_uncertain_check"):
        subset=[c for c in states if c["src"]==src];count=Counter(registered=len(subset));samples=[]
        for c in subset:
            sha=c["sha"];dest=raw/(sha+".result.json")
            if identity[sha]["issues"]:count["identity_excluded"]+=1;continue
            if not dest.is_file():count["pending"]+=1;continue
            r=json.loads(dest.read_bytes())
            assert r["sha"]==sha and int(r["pr"])==int(c["pr"]) and c["branch"]==r["branch"]
            if r.get("error"):count["replay_error"]+=1;continue
            assert r["full"] and r["tested"]==r["n"]
            count["completed_full"]+=1
            g=sorted(set(r["positive"]));assert all(t in r["stable"] and r["base_status"][t]=="pass" for t in g)
            if sha not in blind:count["missing_blind_inventory"]+=1;continue
            meta=blind[sha];assert meta["merge_base"]==r["base"] and meta["n_universe_run"]==r["n"]
            if not any(Path(path).name in CONFIG for path in meta["src"]):count["no_manifest_at_tested_head"]+=1;continue
            count["verified_manifest_heads"]+=1;count["dependency_only_heads"]+=trigger(meta["src"])
            if len(g)==0:count["zero_confirmed"]+=1;continue
            if len(g)>5:count["over_five"]+=1;continue
            count["eligible"]+=1
            invfile=next((f/"raw").rglob(sha+".inventory.json"))
            inventory=json.loads(invfile.read_bytes());universe=inventory["paths"]
            assert len(universe)==len(set(universe))==r["n"] and not set(g)&set(inventory["changed"])
            result=dict(sha=sha,pr=c["pr"],known=g,inventory=r["n"],triggered=trigger(meta["src"]),files={})
            for method in ("focused","package-model","astra-code","astra-module","package-astra"):
                path=f/method/(sha+".json")
                if not path.exists():continue
                pred=json.loads(path.read_bytes());assert pred["sha"]==sha
                if "ranking" in pred:order=[v["path"] for v in pred["ranking"]]
                elif "scores" in pred:
                    assert pred["paths"]==universe
                    tie=np.random.default_rng(zlib.crc32(sha.encode())).random(len(universe))
                    order=[universe[i] for i in np.lexsort((tie,-np.asarray(pred["scores"])))]
                else:order=pred["paths"]
                assert set(order)<=set(universe) and len(set(order))==len(order)>=int(.1*r["n"])
                result["files"][method]=[len(set(g)&set(order[:max(1,int(r["n"]*fraction))])) for fraction in (.01,.05,.10)]
            samples.append(result)
        def pair(cand,ref):
            rows=[r for r in samples if cand in r["files"] and ref in r["files"]]
            result=dict(paired=len(rows),known_files=sum(len(r["known"]) for r in rows))
            for m in (cand,ref):
                vec=np.asarray([r["files"][m] for r in rows],dtype=int).reshape(-1,3)
                result[m]=dict(caught=(vec>0).sum(axis=0).tolist(),files=vec.sum(axis=0).tolist())
            return result
        output[src]=dict(flow=count,paired_package_controls=pair("package-model","package-astra"),
                         paired_parent_controls=pair("focused","astra-module"),package_contribution=pair("package-model","focused"))
        details.extend(dict(row,cohort=src) for row in samples)
    a.out.write_text(json.dumps(dict(as_of=now.isoformat(),cohorts=output,per_change=details),indent=2)+"\n")
    print(output,flush=True)


if __name__=="__main__":main()
