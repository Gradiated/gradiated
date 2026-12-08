"""Predict test paths by retrieving similar past changes in chronological order."""
import argparse
from collections import Counter
import datetime as dt
import gzip
import json
from pathlib import Path
import re

import numpy as np
from sklearn.feature_extraction import DictVectorizer
from sklearn.preprocessing import normalize

def signature(paths):
    features=Counter()
    for path in paths:
        parts=path.split("/")
        if len(parts)<2: continue
        features["f:"+path]=3.
        features["d:"+"/".join(parts[:-1])]=2.
        if len(parts)>2: features["p:"+"/".join(parts[:-2])]=.8
        name=parts[-1].split(".")[0]
        for word in re.findall("[a-z0-9]{3,}",re.sub(r"([a-z])([A-Z])",r"\1 \2",name).lower()):
            features["token:"+word]=.7
        for word in parts[2:-1]:
            if len(word)>3: features["component:"+word]=.6
    return dict(features)
def timestamp(case):
    return int(dt.datetime.fromisoformat(case["day"]).replace(tzinfo=dt.timezone.utc).timestamp())
def train_index(changes):
    vec=DictVectorizer(dtype=np.float32)
    raw=vec.fit_transform(signature(r["src"]) for r in changes)
    idf=np.log1p(raw.shape[0]/np.maximum(1,raw.getnnz(axis=0)))
    matrix=normalize(raw.multiply(idf).tocsr(),copy=False)
    return vec,idf,matrix
def evidence(case,paths,index,changes,times,confirmed):
    vec,idf,matrix=index
    q=normalize(vec.transform([signature(case["src"])]).multiply(idf).tocsr())
    sim=(matrix@q.T).toarray().ravel()
    now=timestamp(case)
    # A test changed after the replayed PR opened cannot be a predictor.
    valid=times<min(now,1790812800)
    if confirmed:
        valid &= np.array([r["branch"]!=case["branch"] and r["sha"]!=case["sha"] for r in changes])
    sim[~valid]=0
    best=np.argsort(-sim,kind="stable")
    counts=[Counter() for _ in range(6)]
    for j in np.flatnonzero(valid):
        for test in changes[j]["tests"]: counts[0][test]+=1
    for rank,j in enumerate(best[:400]):
        if sim[j]<=0: break
        age=(now-times[j])/86400
        labels=changes[j]["tests"]
        weight=sim[j]**3/max(1,len(labels))**.5
        for test in labels:
            counts[1][test]=max(counts[1][test],sim[j])
            counts[2][test]+=weight/(1+rank)**.5
            counts[3][test]+=weight*np.exp(-age/90)
            if rank<20: counts[4][test]+=weight
            if rank<100: counts[5][test]+=weight
    return np.array([[np.log1p(counts[0][p]),*(c[p] for c in counts[1:])] for p in paths],dtype=np.float32)
def references(data):
    rows=list(map(json.loads,gzip.open(data/"night/coedit-history.jsonl.gz","rt")))
    train=json.loads((data/"night/mining/cases.json").read_text())
    refs=[dict(r,ts=timestamp(r),tests=r["gold"]) for r in train]
    protected=set()
    branches={r["branch"] for r in json.loads((data/"resume/expanded/cohort.json").read_text()) if r["day"]>="2026-10-01"}
    for f in (data/"night/run-metadata").glob("*.json"):
        row=json.loads(f.read_text())
        if not isinstance(row,dict) or row.get("branch") not in branches: continue
        assoc=f.parent/("associated-"+row["sha"]+".json")
        for pr in row["prs"]+(json.loads(assoc.read_text()) if assoc.exists() else []): protected.add(pr["number"])
    rows=[r for r in rows if r["pr"] not in protected]
    return rows,refs

def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("data",type=Path)
    parser.add_argument("output",type=Path)
    parser.add_argument("--references",type=Path,help="Frozen filtered co-edit and replay reference data")
    parser.add_argument("--fresh",type=Path,help="A blind-cases.json with day and branch fields")
    args=parser.parse_args()
    args.output.mkdir(exist_ok=True,parents=True)
    data=args.data
    if args.references:
        with gzip.open(args.references,"rt") as fp: rows,refs=json.load(fp)
    else:
        rows,refs=references(data)
    packages=[(train_index(c),c,np.array([r["ts"] for r in c]),i==1) for i,c in enumerate((rows,refs))]
    if args.fresh:
        groups=[(json.loads(args.fresh.read_text()),args.fresh.parent/"inputs")]
    else:
        groups=[(json.loads((p/"cases.json").read_text()),p/"inputs") for p in
                (data/"night/mining",data/"resume/qwen-ft/dev",data/"resume/allfiles")]
    for cases,inputs in groups:
        for case in cases:
            dest=args.output/(case["sha"]+".npz")
            if dest.exists(): continue
            with gzip.open(inputs/(case["sha"]+".json.gz"),"rt") as fp: paths=json.load(fp)["paths"]
            x=np.column_stack([evidence(case,paths,*pack) for pack in packages])
            np.savez_compressed(dest,x=x,paths=paths)
    print("history co-edits",len(rows),"confirmed training changes",len(refs),"files",len(list(args.output.glob("*.npz"))),flush=True)
if __name__=="__main__":
    main()
