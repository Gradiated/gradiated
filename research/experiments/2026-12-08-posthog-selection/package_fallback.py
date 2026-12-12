"""Fixed dependency-only fallback, shared by a trained ranker and its untuned Astra reference."""
import argparse
import datetime as dt
import json
from pathlib import Path
import zlib

import numpy as np
from dependency import CODE
from freeze_campaign import digest
from package_policy import material, rank, row_order


def trigger(paths):
    return not any(CODE.search(p) and (p.startswith(("frontend/","common/")) or
                   (p.startswith("products/") and "/frontend/" in p)) for p in paths)


def apply(cases,impacts,baseline,out,lock):
    spec=json.loads(lock.read_text())
    assert spec["source_sha256"]==digest(Path(__file__)) and spec["parent_sha256"]==digest(Path(__file__).with_name("package_policy.py"))
    out.mkdir(exist_ok=True,parents=True)
    for c in json.loads(cases.read_text()):
        s=c["sha"];inc=baseline/(s+".json");dest=out/inc.name
        if not inc.is_file() or dest.exists():continue
        n=c["n_universe_run"];k=max(1,int(.10*n));r=json.loads(inc.read_text())
        assert r["sha"]==s
        active=trigger(c["src"]) and any(Path(v).name in {"package.json","pnpm-lock.yaml","pnpm-workspace.yaml"} for v in c["src"])
        if active:
            p=impacts/(s+".npz")
            if not p.is_file():continue
            paths,b,extra,tie,mixed=material(c,p,inc)
            ranked=rank(b,extra,tie,mixed,spec["spec"])[:k]
            top=[paths[i] for i in ranked]
        elif "ranking" in r:top=[x["path"] for x in r["ranking"][:k]]
        elif "scores" in r:
            tie=np.random.default_rng(zlib.crc32(s.encode())).random(n)
            top=[r["paths"][i] for i in np.lexsort((tie,-np.asarray(r["scores"])))[:k]]
        else:top=r["paths"][:k]
        assert len(top)==len(set(top))==k
        tmp=dest.with_suffix(".tmp");tmp.write_text(json.dumps(dict(sha=s,n=n,paths=top,active=active,seconds=0,latency_measured=False)));tmp.replace(dest)


if __name__=="__main__":
    p=argparse.ArgumentParser(description=__doc__);cmd=p.add_subparsers(dest="action",required=True)
    f=cmd.add_parser("freeze");f.add_argument("out",type=Path)
    z=cmd.add_parser("apply")
    for k in ("cases","impacts","baseline","out","lock"):z.add_argument(k,type=Path)
    a=p.parse_args()
    if a.action=="freeze":
        now=dt.datetime.now(dt.timezone.utc)
        assert now<dt.datetime(2026,12,8,6,15,tzinfo=dt.timezone.utc)
        spec=dict(locked_at=now.isoformat(),spec=dict(view="combined",weight=.5,mixed="same"),rule="No changed JS/TS source in frontend, common or products/**/frontend",
                  source_sha256=digest(Path(__file__)),parent_sha256=digest(Path(__file__).with_name("package_policy.py")),
                  feature_sha256=digest(Path(__file__).with_name("package_impact.py")))
        with a.out.open("x") as fp:json.dump(spec,fp,indent=2)
    else:apply(a.cases,a.impacts,a.baseline,a.out,a.lock)
