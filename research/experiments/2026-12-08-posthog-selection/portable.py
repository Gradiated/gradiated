"""Portable full-inventory ranking from paths, code tokens and nearest changed source."""
import argparse
from collections import Counter
from concurrent.futures import ProcessPoolExecutor
from functools import lru_cache
import gzip
import json
from pathlib import Path
import re
import zlib

import lightgbm as lgb
import numpy as np
from scipy.stats import rankdata

TOKEN=re.compile(r"[A-Za-z_$][a-zA-Z_$0-9]+")
CAMEL=re.compile(r"(?<=[a-z0-9])(?=[A-Z])|(?<=[A-Z])(?=[A-Z][a-z])|[/_.\-:$]+")
STOP=set("this that true false const function return import from type string number jest test spec describe expect beforeEach afterEach frontend src products index tests common path props react logic undefined null the and const export default async await".lower().split())
@lru_cache(maxsize=40000)
def tokens(s):
    words=TOKEN.findall(s)
    return frozenset(t for w in words for t in (w.lower(),*(part.lower() for part in CAMEL.split(w))) if len(t)>2 and t not in STOP)
@lru_cache(maxsize=18000)
def document(s):
    lines=s.splitlines()[1:]
    imports=" ".join(line for line in lines if line.lstrip().startswith(("import ","from ")) or "jest.mock(" in line)
    tests=" ".join(line for line in lines if re.search(r"\b(describe|it|test)\s*[.(]",line))
    return tokens(imports),tokens(tests),tokens(s[:2200])
def features(inp):
    paths=inp["paths"]
    n=len(paths)
    query=inp["query"]
    source_names=query.splitlines()[0].removeprefix("Changed files: ").split(", ")
    # Drop generated registries when measuring proximity, unless those are the only evidence.
    interesting=[p for p in source_names if not p.endswith(("/products.tsx","/productScenes.tsx",".generated.ts"))] or source_names
    source_path=frozenset.union(*(tokens(p) for p in interesting))
    added=tokens("\n".join(l[1:] for l in query.splitlines() if l.startswith("+")))
    deleted=tokens("\n".join(l[1:] for l in query.splitlines() if l.startswith("-")))
    whole=tokens(query)
    docs=[document(d) for d in inp["docs"]]
    pwords=[tokens(p) for p in paths]
    df=Counter(t for terms in pwords for t in terms)
    docdf=Counter(t for _,_,terms in docs for t in terms)
    idf={t:float(np.log1p(n/(count+.5))) for t,count in df.items()}
    didf={t:float(np.log1p(n/(count+.5))) for t,count in docdf.items()}
    sources=[(p.split("/")[:-1],tokens(p.rsplit("/",1)[-1].split(".")[0])) for p in interesting]
    rows=[]
    for p,pw,(imp,titles,full) in zip(paths,pwords,docs,strict=True):
        segments=p.split("/")
        short=segments[-1].split(".")[0]
        stem=tokens(short)
        depth=0
        stem_match=0
        sibling=False
        for parts,other_stem in sources:
            match=0
            for a,b in zip(segments[:-1],parts):
                if a!=b: break
                match+=1
            depth=max(depth,match)
            sibling|=(parts==segments[:-1])
            stem_match=max(stem_match,len(stem & other_stem))
        row=[len(segments),len(stem),len(interesting),depth,depth/max(1,len(segments)-1),sibling,stem_match,
             max((len(stem & other)/max(1,len(stem|other)) for _,other in sources),default=0)]
        for field,weights in ((stem,idf),(pw,idf),(imp,didf),(titles,didf),(full,didf)):
            for context in (source_path,added,deleted,whole):
                overlap=field & context
                weight=[weights.get(t,0.) for t in overlap]
                row.extend([len(overlap),sum(weight)/max(1,len(field))**.45,max(weight,default=0.)])
        rows.append(row)
    result=np.array(rows,dtype=np.float32)
    return result
def cache_one(pair):
    inp,out=pair
    if out.exists(): return
    with gzip.open(inp,"rt") as fp: case=json.load(fp)
    x=features(case)
    assert x.shape==(len(case["paths"]),68) and np.isfinite(x).all()
    np.savez_compressed(out,x=x,paths=case["paths"])
def rank_counts(scores,paths,gold,sha):
    tie=np.random.default_rng(zlib.crc32(sha.encode())).random(len(paths))
    truth=np.isin(paths,gold)[np.lexsort((tie,-scores))]
    cuts=np.maximum(1,(np.array([.01,.05,.1])*len(paths)).astype(int))
    return np.cumsum(truth)[cuts-1]
def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("data",type=Path)
    parser.add_argument("out",type=Path)
    parser.add_argument("--cache",type=Path)
    parser.add_argument("--history",type=Path)
    parser.add_argument("--workers",type=int,default=5)
    args=parser.parse_args()
    args.out.mkdir(exist_ok=True,parents=True)
    split_dirs=[args.data/"night/mining",args.data/"resume/qwen-ft/dev",args.data/"resume/allfiles"]
    splits=[sorted(json.loads((p/"cases.json").read_text()),key=lambda r:r["sha"]) for p in split_dirs]
    cache=args.cache or args.out/"cache"
    cache.mkdir(exist_ok=True)
    inputs=[(p/"inputs"/(r["sha"]+".json.gz"),cache/(r["sha"]+".npz")) for p,rows in zip(split_dirs,splits) for r in rows]
    with ProcessPoolExecutor(args.workers) as pool:
        for i,_ in enumerate(pool.map(cache_one,inputs),1):
            if i%50==0: print("features",i,len(inputs),flush=True)
    def load(r):
        with np.load(cache/(r["sha"]+".npz")) as a:
            x,paths=a["x"],a["paths"]
        if args.history:
            with np.load(args.history/(r["sha"]+".npz")) as extra:
                assert np.array_equal(paths,extra["paths"])
                x=np.column_stack([x,extra["x"]])
        return x,paths
    train=[]
    for r in splits[0]:
        x,paths=load(r)
        y=np.isin(paths,r["gold"]).astype(int)
        assert y.sum()==len(r["gold"])
        train.append((x,y))
    X=np.concatenate([x for x,y in train])
    Y=np.concatenate([y for x,y in train])
    weights=np.concatenate([np.where(y,.25/sum(y),.75/(len(y)-sum(y))) for x,y in train])
    models={}
    for objective in ("binary","lambdarank"):
        params=dict(objective=objective,verbosity=-1,num_leaves=12,min_data_in_leaf=120,num_threads=6,
                    seed=3291,learning_rate=.045,deterministic=True,force_col_wise=True)
        if objective=="lambdarank":
            params["lambdarank_truncation_level"]=40
            dataset=lgb.Dataset(X,Y,group=[len(y) for x,y in train])
        else:
            dataset=lgb.Dataset(X,Y,weight=weights*len(weights)/weights.sum())
        models[objective]=lgb.train(params,dataset,100)
        models[objective].save_model(str(args.out/f"{objective}.txt"))
    qroot=args.data/"resume/qwen-ft"
    def evaluate(cases,folder,configs):
        by_config={c:{} for c in configs}
        for r in cases:
            sha=r["sha"]
            x,paths=load(r)
            ranker=json.loads((folder/(sha+".json")).read_text())
            assert paths.tolist()==ranker["paths"]
            qrank=rankdata(ranker["scores"])/len(paths)
            tree={k:rankdata(m.predict(x,num_threads=2))/len(x) for k,m in models.items()}
            for name,a in configs:
                score=(1-a)*qrank+a*tree[name]
                by_config[(name,a)][sha]=rank_counts(score,paths,r["gold"],sha).tolist()
        return by_config
    configs=[(obj,a) for obj in models for a in (.0,.125,.25,.5,1.)]
    counts=lambda rows:(np.array(list(rows.values()))>0).sum(axis=0).tolist()
    dev=evaluate(splits[1],qroot/"dev-1",configs)
    top=max(configs,key=lambda c:(counts(dev[c])[0],sum(counts(dev[c])[1:]),-c[1]))
    report={"dev":{str(c):counts(v) for c,v in dev.items()},"frozen":top}
    (args.out/"frozen.json").write_text(json.dumps(report,indent=2))
    ret=evaluate(splits[2],qroot/"holdout",[top])
    report["retrospective"]=counts(ret[top])
    (args.out/"per-change.json").write_text(json.dumps(ret[top]))
    (args.out/"metrics.json").write_text(json.dumps(report,indent=2))
    print(json.dumps(report),flush=True)
if __name__=="__main__":
    main()
