"""Fit an external package risk prior on earlier branches and apply it identically to both methods."""
import argparse
from collections import defaultdict
import datetime as dt
import hashlib
import json
from pathlib import Path
import zlib

import numpy as np
from dependency import CODE
from freeze_campaign import digest

VIEWS=("direct","magnitude","lock","combined")
SPECS=[dict(view="incumbent",weight=0.,mixed="same")]+[
    dict(view=v,weight=w,mixed=m) for w in (.125,.25,.5,.75) for v in VIEWS for m in ("same","half")]


def prior_ranks(x,tie,k):
    direct,major,lock=x.T
    results={}
    for name,val in zip(VIEWS,(direct,major,lock,major+.35*lock),strict=True):
        ids=np.flatnonzero(val>0);order=ids[np.lexsort((tie[ids],-val[ids]))]
        r=np.zeros(len(val));r[order]=1/(k+np.arange(1,len(ids)+1));results[name]=r
    return results


def row_order(values,paths,tie):
    if "ranking" in values:
        assert len(values["ranking"])==len(paths)
        ranked=[r["path"] for r in values["ranking"]]
    elif "scores" in values:
        assert paths==values["paths"]
        return np.lexsort((tie,-np.asarray(values["scores"])))
    else:
        assert values["n"]==len(paths)
        ranked=values["paths"]
    index={p:i for i,p in enumerate(paths)}
    assert len(set(ranked))==len(ranked) and set(ranked)<=index.keys()
    return np.asarray([index[p] for p in ranked])


def material(c,path,baseline):
    r=json.loads(baseline.read_text());n=c["n_universe_run"]
    assert c["sha"]==r["sha"]
    tie=np.random.default_rng(zlib.crc32(c["sha"].encode())).random(n)
    with np.load(path) as f:
        paths=f["paths"].tolist();x=f["x"]
    assert n==len(paths)
    k=max(1,int(.01*n));order=row_order(r,paths,tie);top=order[:max(1,int(.10*n))]
    assert len(top)==max(1,int(.10*n))
    b=np.zeros(n);b[top]=1/(k+np.arange(1,len(top)+1))
    return paths,b,prior_ranks(x,tie,k),tie,any(CODE.search(p) for p in c["src"])


def rank(b,extra,tie,mixed,spec):
    view=spec["view"];w=spec["weight"]*(.5 if mixed and spec["mixed"]=="half" else 1.)
    z=b if w==0 or not np.any(extra[view]) else (1-w)*b+w*extra[view]
    return np.lexsort((tie,-z))


def fit(n,out):
    rows=json.loads((n/"mining/cases.json").read_text())
    evidence=[]
    for c in rows:
        s=c["sha"];p=n/"package-impact"/(s+".npz")
        if not p.exists():
            assert not any(Path(path).name in {"package.json","pnpm-lock.yaml","pnpm-workspace.yaml"} for path in c["src"])
            continue
        paths,b,extra,tie,mixed=material(c,p,n/"portfolio-failure-focused-full/train"/(s+".json"))
        limits=np.maximum(1,(np.array([.01,.05,.10])*len(paths)).astype(int))
        y=np.isin(paths,c["gold"]);assert y.sum()==len(c["gold"])>0
        counts=[np.cumsum(y[rank(b,extra,tie,mixed,spec)])[limits-1] for spec in SPECS]
        evidence.append((c["branch"],counts))
    assert len(evidence)>=2
    groups=defaultdict(list)
    for branch,val in evidence:groups[branch].append(np.asarray(val))
    weighted=sum((np.stack(vals)>0).mean(axis=0) for vals in groups.values())
    counts=np.stack([r[1] for r in evidence]);files=counts.sum(axis=0);hits=(counts>0).sum(axis=0)
    def key(i):
        s=SPECS[i]
        return weighted[i,0],files[i,0],weighted[i,1],-s["weight"],-(s["mixed"]=="half"),-i
    best=max(range(len(SPECS)),key=key)
    code=Path(__file__).parent
    d=dict(spec=SPECS[best],candidate="portfolio-failure-focused",fitted_at=dt.datetime.now(dt.timezone.utc).isoformat(),
           earlier_manifest_heads=len(evidence),earlier_manifest_branches=len(groups),all_earlier_heads=len(rows),
           controls={"incumbent":hits[0].tolist(),"chosen":hits[best].tolist()},files={"incumbent":files[0].tolist(),"chosen":files[best].tolist()},
           grid=[dict(spec=s,caught=hits[i].tolist(),files=files[i].tolist(),weighted=weighted[i].tolist()) for i,s in enumerate(SPECS)],
           source_sha256={p:digest(code/p) for p in ("package_impact.py","package_policy.py")})
    assert dt.datetime.now(dt.timezone.utc)<dt.datetime(2026,12,8,6,15,tzinfo=dt.timezone.utc)
    out.parent.mkdir(exist_ok=True,parents=True)
    with out.open("x") as fp:json.dump(d,fp,indent=2)
    print(d["spec"],d["controls"],flush=True)


def apply(cases,impacts,baseline,out,decision):
    d=json.loads(decision.read_text());spec=d["spec"];assert spec in SPECS
    out.mkdir(exist_ok=True,parents=True)
    for c in json.loads(cases.read_text()):
        s=c["sha"];dest=out/(s+".json");inc=baseline/dest.name
        if not inc.is_file() or dest.exists():continue
        p=impacts/(s+".npz")
        if p.is_file():
            paths,b,extra,tie,mixed=material(c,p,inc)
            order=rank(b,extra,tie,mixed,spec)[:max(1,int(len(paths)*.10))]
            top=[paths[i] for i in order]
        else:
            if any(Path(path).name in {"package.json","pnpm-lock.yaml","pnpm-workspace.yaml"} for path in c["src"]):continue
            r=json.loads(inc.read_text());n=c["n_universe_run"];k=max(1,int(.10*n))
            if "ranking" in r:top=[v["path"] for v in r["ranking"][:k]]
            elif "scores" in r:
                tie=np.random.default_rng(zlib.crc32(s.encode())).random(n)
                top=[r["paths"][i] for i in np.lexsort((tie,-np.asarray(r["scores"])))[:k]]
            else:top=r["paths"][:k]
        tmp=dest.with_suffix(".tmp")
        tmp.write_text(json.dumps(dict(sha=s,n=c["n_universe_run"],paths=top,seconds=0,latency_measured=False)));tmp.replace(dest)


if __name__=="__main__":
    p=argparse.ArgumentParser(description=__doc__);cmd=p.add_subparsers(dest="action",required=True)
    f=cmd.add_parser("fit");f.add_argument("night",type=Path);f.add_argument("out",type=Path)
    z=cmd.add_parser("apply")
    for k in ("cases","impacts","baseline","out","decision"):z.add_argument(k,type=Path)
    a=p.parse_args()
    if a.action=="fit":fit(a.night,a.out)
    else:apply(a.cases,a.impacts,a.baseline,a.out,a.decision)
