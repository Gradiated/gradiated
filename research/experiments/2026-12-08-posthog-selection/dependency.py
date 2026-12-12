"""Full-inventory impact features from the current revision's TypeScript import graph."""
import argparse
from collections import defaultdict
from functools import lru_cache
import gzip
import heapq
import json
import os
from pathlib import Path
import posixpath
import re
import subprocess

import numpy as np
from scipy.sparse import coo_matrix

CODE=re.compile(r"\.(?:[cm]?[jt]sx?)$")
IDENT=re.compile(r"[A-Za-z_$][\w$]{2,}")
NAMED=re.compile(r"""\b(?:import|export)\s+(?P<what>[\w$*{},\s]{1,1600}?)\s+from\s*['"](?P<spec>[^'"\n]{1,220})['"]""")
SIDE=re.compile(r"""\bimport\s*['"]([^'"\n]{1,220})['"]""")
DYNAMIC=re.compile(r"""\b(import|require|jest\.mock|jest\.requireActual)\s*\(\s*['"]([^'"\n]{1,220})['"]""")
SKIP=set("import from with export return null true false type interface function const default undefined this await async else class private readonly string number boolean void any array before after let throw new switch case".split())
EXTS=("",".ts",".tsx",".js",".jsx",".mts",".mjs","/index.ts","/index.tsx","/index.js","/index.jsx")
ENV=dict(os.environ,GIT_NO_LAZY_FETCH="1",GIT_TERMINAL_PROMPT="0")

def git(repo,*args):
    return subprocess.check_output(["git","-C",str(repo),*args],env=ENV,timeout=180)

def tree(repo,sha):
    result={}
    for entry in git(repo,"ls-tree","-rz",sha).split(b"\0"):
        if not entry: continue
        header,p=entry.split(b"\t",1)
        path=p.decode("utf8","surrogateescape")
        if CODE.search(path) and not path.endswith(".d.ts") and not path.startswith(("node_modules/","vendor/")):
            result[path]=header.split()[-1]
    return result

def aliases(repo,sha):
    raw=git(repo,"show",sha+":tsconfig.json").decode(errors="replace")
    scrub=re.sub(r'("(?:\\.|[^"\\])*")|//[^\n]*|/\*[\s\S]*?\*/',lambda m:m.group(1) or "",raw)
    config=json.loads(re.sub(r",(\s*[}\]])",r"\1",scrub))
    options=config.get("compilerOptions",{})
    root=options.get("baseUrl",".")
    out=[]
    for key,values in options.get("paths",{}).items():
        if key=="*": continue
        for candidate in values:
            out.append((key.rstrip("*"),posixpath.normpath(posixpath.join(root,candidate.rstrip("*"))),key.endswith("*")))
    return sorted(out,key=lambda a:-len(a[0]))

def parse(text):
    pairs=[]
    for m in NAMED.finditer(text):
        what=m["what"].strip()
        if what.startswith("type "): continue
        names=[]
        if "{" in what and "}" in what:
            names=[p.strip().split()[0] for p in what.split("{",1)[1].split("}",1)[0].split(",")
                   if p.strip() and not p.strip().startswith("type ")]
            if not names and what.startswith("{"): continue
        if not what.startswith("{"): names.append("*")
        pairs.append((m["spec"],tuple(names),False))
    pairs.extend((m.group(1),("*",),False) for m in SIDE.finditer(text))
    pairs.extend((m.group(2),("*",),m.group(1)=="jest.mock") for m in DYNAMIC.finditer(text))
    return pairs

def changed_symbols(repo,base,sha,changed):
    by=defaultdict(set)
    if not changed: return by
    blob=git(repo,"diff","--no-ext-diff","--no-renames","--no-color","--unified=0",base,sha,"--",*changed).decode(errors="replace")
    for section in re.split(r"(?m)^diff --git ",blob):
        m=re.search(r"(?m)^\+\+\+ b/(.+)$",section) or re.search(r"(?m)^--- a/(.+)$",section)
        if not m: continue
        for line in section.splitlines():
            if line.startswith(("+","-","@@")) and not line.startswith(("+++","---")):
                by[m.group(1)].update(w for w in IDENT.findall(line) if w not in SKIP)
    return by

def dependency_traces(paths,names,indices,seeds,users,deps,weights,first,fanout,symbols):
    # Reverse shortest paths prefer narrow, executable imports and matching first-hop names.
    changes=set(seeds)
    reverse=defaultdict(list)
    for u,d,w,f in zip(users,deps,weights,first,strict=True):
        step=1.+.18*np.log1p(fanout[d])+.4*(1-w)
        if d in changes:
            step+=.75*(1.-f)
        reverse[d].append((u,float(step)))
    distance={i:0. for i in seeds}
    successor={}
    hops={i:0 for i in seeds}
    pending=[(0.,i) for i in sorted(seeds)]
    heapq.heapify(pending)
    while pending:
        cost,j=heapq.heappop(pending)
        if cost!=distance[j] or hops[j]>=6: continue
        for i,step in reverse[j]:
            new=cost+step
            if new<distance.get(i,float("inf")):
                distance[i]=new
                successor[i]=j
                hops[i]=hops[j]+1
                heapq.heappush(pending,(new,i))
    traces=[]
    for p in paths:
        i=indices.get(p)
        chain=[]
        while i in successor:
            i=successor[i]
            chain.append(names[i])
        traces.append(chain)
    return traces

def build(repo,case,paths,cache,blobs,with_traces):
    sha=case["sha"]
    base=case["merge_base"]
    files=tree(repo,sha)
    changed=[p for p in case["src"] if CODE.search(p) and not re.search(r"\.(?:test|spec)\.[jt]sx?$",p)]
    missing=set(changed)-files.keys()
    if missing:
        previous=tree(repo,base)
        files.update({p:previous[p] for p in missing if p in previous})
    names=list(files)
    indices={p:i for i,p in enumerate(names)}
    rules=aliases(repo,sha)
    @lru_cache(maxsize=90000)
    def resolve(folder,spec):
        if spec.startswith("."):
            candidates=[posixpath.normpath(posixpath.join(folder,spec))]
        else:
            candidates=[]
            for prefix,dest,star in rules:
                if star and spec.startswith(prefix):
                    candidates.append(posixpath.join(dest,spec[len(prefix):]))
                if not star and spec==prefix: candidates.append(dest)
            if spec.startswith(("frontend/","products/","common/")): candidates.append(spec)
        for candidate in candidates:
            stems=[candidate]
            if candidate.endswith((".js",".mjs")): stems.append(candidate.rsplit(".",1)[0])
            for stem in stems:
                for ext in EXTS:
                    if stem+ext in indices: return indices[stem+ext]
        return None
    symbols=changed_symbols(repo,base,sha,changed)
    seeds={indices[p] for p in changed if p in indices}
    users=[]
    deps=[]
    weights=[]
    first=[]
    for i,(p,oid) in enumerate(files.items()):
        if oid not in cache:
            blobs.stdin.write(oid+b"\n")
            blobs.stdin.flush()
            info=blobs.stdout.readline().split()
            if len(info)!=3: raise ValueError(f"missing blob for {p}")
            count=int(info[2])
            raw=blobs.stdout.read(count)
            assert blobs.stdout.read(1)==b"\n"
            cache[oid]=parse(raw[:900_000].decode(errors="replace"))
        resolved={}
        for spec,imported,mocked in cache[oid]:
            j=resolve(posixpath.dirname(p),spec)
            if j is None or j==i: continue
            edge=.35 if mocked else 1.
            match=0.
            if j in seeds:
                affected=symbols.get(names[j],set())
                match=(1. if affected.intersection(imported) else .45 if "*" in imported or not affected else .12)
            old=resolved.get(j,(0.,0.))
            resolved[j]=(max(old[0],edge),max(old[1],edge*match))
        for j,(weight,matched) in resolved.items():
            users.append(i); deps.append(j); weights.append(weight); first.append(matched)
    n=len(names)
    u=np.array(users,dtype=int); d=np.array(deps,dtype=int)
    fanout=np.bincount(d,minlength=n)
    imports=np.bincount(u,minlength=n)
    weights=np.array(weights)
    norm=np.maximum(1,fanout[d])**.65*np.maximum(1,imports[u])**.18
    graph=coo_matrix((weights/norm,(u,d)),shape=(n,n)).tocsr()
    raw=np.zeros(n); raw[list(seeds)]=1.
    symbol=np.bincount(u,weights=np.asarray(first)/norm,minlength=n)
    columns=[np.log1p(imports),np.log1p(fanout),raw.copy()]
    for depth in range(1,7):
        raw=graph@raw
        if depth>1: symbol=graph@symbol
        columns.extend((np.log1p(raw*100),np.log1p(symbol*100)))
    data=np.vstack(columns).T.astype(np.float32)
    result=np.zeros((len(paths),data.shape[1]+1),dtype=np.float32)
    for k,path in enumerate(paths):
        if path in indices: result[k,:-1]=data[indices[path]];result[k,-1]=1.
    traces=dependency_traces(paths,names,indices,seeds,users,deps,weights,first,fanout,symbols) if with_traces else None
    return result,len(names),len(users),len(seeds),traces

def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("repo",type=Path)
    parser.add_argument("dataset",type=Path)
    parser.add_argument("out",type=Path)
    parser.add_argument("--cases",default="cases.json")
    parser.add_argument("--traces",type=Path)
    a=parser.parse_args()
    if a.traces: a.traces.mkdir(exist_ok=True,parents=True)
    a.out.mkdir(exist_ok=True,parents=True)
    records=json.loads((a.dataset/a.cases).read_text())
    cache={}
    with subprocess.Popen(["git","-C",str(a.repo),"cat-file","--batch"],env=ENV,stdin=subprocess.PIPE,stdout=subprocess.PIPE) as blobs:
        for c in sorted(records,key=lambda r:r.get("day","")):
            sha=c["sha"]
            dest=a.out/(sha+".npz")
            trace_dest=a.traces/(sha+".json.gz") if a.traces else None
            if dest.exists() and (trace_dest is None or trace_dest.exists()): continue
            with gzip.open(a.dataset/"inputs"/(sha+".json.gz"),"rt") as fp: paths=json.load(fp)["paths"]
            x,n,ne,ns,traces=build(a.repo,c,paths,cache,blobs,a.traces is not None)
            if trace_dest:
                trace_tmp=trace_dest.with_suffix(".tmp")
                with gzip.open(trace_tmp,"wt",compresslevel=2) as fp:
                    json.dump(dict(sha=sha,paths=paths,traces=traces),fp)
                trace_tmp.replace(trace_dest)
            assert len(paths)==len(x) and np.isfinite(x).all()
            tmp=dest.with_suffix(".tmp.npz")
            np.savez_compressed(tmp,paths=paths,x=x)
            tmp.replace(dest)
            print(sha[:10],n,ne,ns,len(paths),flush=True)
        blobs.stdin.close()
if __name__=="__main__":
    main()
