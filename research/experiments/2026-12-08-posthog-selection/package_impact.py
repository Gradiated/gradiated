"""Propagate changes in resolved npm dependencies through external and local imports."""
import argparse
from collections import Counter, defaultdict
from functools import lru_cache
import gzip
import json
from pathlib import Path
import posixpath
import re
import subprocess

import numpy as np
from scipy.sparse import coo_matrix
import yaml

from dependency import ENV, EXTS, aliases, parse, tree

CONFIG={"package.json","pnpm-lock.yaml","pnpm-workspace.yaml"}
GROUPS=("dependencies","devDependencies","optionalDependencies","peerDependencies")
VERSION=re.compile(r"\d+(?:\.\d+){1,2}")


def package(spec):
    parts=spec.lstrip("/").split("/")
    return "/".join(parts[:2]) if parts[0].startswith("@") else parts[0]


def versions(value):
    if isinstance(value,dict):value=value.get("version",value.get("specifier",""))
    raw=str(value or "").split("(")[0]
    match=VERSION.search(raw)
    return tuple(map(int,match[0].split("."))) if match else raw


def magnitude(old,new):
    a,b=versions(old),versions(new)
    if a==b:return 0.
    if not isinstance(a,tuple) or not isinstance(b,tuple):return 1.
    if a[0]!=b[0] or (a[0]==0 and a[:2]!=b[:2]):return 3.
    return 1.5 if a[:2]!=b[:2] else .75


def raw(repo,ref,path):
    proc=subprocess.run(["git","-C",str(repo),"show",ref+":"+path],env=ENV,capture_output=True,timeout=100)
    if proc.returncode:
        if b"does not exist" in proc.stderr or b"exists on disk, but not in" in proc.stderr:return b""
        raise ValueError(f"Git object unavailable for {ref}:{path}")
    return proc.stdout


def resolved(config):
    importers={}
    for folder,item in config.get("importers",{}).items():
        deps={k:v for group in GROUPS for k,v in item.get(group,{}).items()}
        importers[folder]=deps
    names=defaultdict(set); parents=defaultdict(set)
    for key,body in (config.get("snapshots") or config.get("packages",{})).items():
        root=key.lstrip("/").split("(")[0]
        name,sep,version=root.rpartition("@")
        if not sep or not name:continue
        names[name].add(version)
        for group in ("dependencies","optionalDependencies"):
            for dep in (body or {}).get(group,{}):parents[dep].add(name)
    return importers,names,parents


def sources(repo,c):
    refs=(c["merge_base"],c["sha"]); direct=defaultdict(float);leaf=defaultdict(float);parents=defaultdict(set)
    def compare(a,b):
        for key in a.keys()|b.keys():
            w=magnitude(a.get(key),b.get(key))
            if w:direct[key]=max(direct[key],w)
    for path in c["src"]:
        if Path(path).name!="package.json":continue
        pair=[]
        for ref in refs:
            content=json.loads(raw(repo,ref,path) or b"{}")
            pair.append({k:v for group in GROUPS for k,v in content.get(group,{}).items()})
        compare(*pair)
    if "pnpm-lock.yaml" in c["src"]:
        before,after=[resolved(yaml.load(raw(repo,ref,"pnpm-lock.yaml") or b"{}",Loader=yaml.CSafeLoader) or {}) for ref in refs]
        for folder in before[0].keys()|after[0].keys():
            compare(before[0].get(folder,{}),after[0].get(folder,{}))
        for key in before[1].keys()|after[1].keys():
            if before[1][key]!=after[1][key]:leaf[key]=1.
        for table in (before[2],after[2]):
            for child,deps in table.items():parents[child].update(deps)
    propagated=dict(leaf)
    frontier=dict(leaf)
    for _ in range(2):
        following={}
        for dep,w in frontier.items():
            for upper in parents.get(dep,()):
                weight=.35*w/max(1,len(parents[dep]))**.5
                if weight>propagated.get(upper,0):
                    following[upper]=max(following.get(upper,0),weight)
        propagated.update(following);frontier=following
    return dict(direct),propagated


def impact(repo,c,paths,packages,read):
    direct,all_packages=packages
    files=tree(repo,c["sha"]);names=list(files);indices={p:i for i,p in enumerate(names)};rules=aliases(repo,c["sha"])
    @lru_cache(maxsize=None)
    def resolve(folder,spec):
        if spec.startswith("."):
            stems=[posixpath.normpath(posixpath.join(folder,spec))]
        else:
            stems=[posixpath.join(dest,spec[len(prefix):]) if star else dest for prefix,dest,star in rules
                   if (star and spec.startswith(prefix)) or (not star and prefix==spec)]+[spec]
        for stem in stems:
            alternatives=(stem,stem.rsplit(".",1)[0]) if stem.endswith((".js",".mjs")) else (stem,)
            for alt in alternatives:
                for ext in EXTS:
                    if alt+ext in indices:return indices[alt+ext]
    users=[];deps=[];edge=[];extern=defaultdict(dict)
    for i,(p,oid) in enumerate(files.items()):
        dependencies={}
        for spec,_,mocked in read(oid):
            j=resolve(posixpath.dirname(p),spec);weight=.25 if mocked else 1.
            if j is not None:
                if i!=j:dependencies[j]=max(dependencies.get(j,0),weight)
            elif not spec.startswith("."):
                k=package(spec)
                if k in direct or k in all_packages:extern[k][i]=max(extern[k].get(i,0),weight)
        for j,w in dependencies.items():users.append(i);deps.append(j);edge.append(w)
    n=len(names);u=np.asarray(users,int);d=np.asarray(deps,int)
    norm=np.maximum(1,np.bincount(d,minlength=n)[d])**.65*np.maximum(1,np.bincount(u,minlength=n)[u])**.18
    graph=coo_matrix((np.array(edge)/norm,(u,d)),shape=(n,n)).tocsr()
    start=np.zeros((n,3))
    for k,index in extern.items():
        w=np.array([float(k in direct),direct.get(k,0.),all_packages.get(k,0.)])/max(1,len(index))**.65
        for i,v in index.items():start[i]+=v*w
    summed=start.copy();frontier=start
    for level in range(1,7):
        frontier=graph@frontier
        summed+=.5**level*frontier
    lookup=np.array([indices.get(p,n) for p in paths])
    result=np.vstack((summed,np.zeros((1,3))))[lookup].astype(np.float32)
    return result,len(extern)


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    for k in ("repo","cases","inputs","out"):parser.add_argument(k,type=Path)
    a=parser.parse_args();a.out.mkdir(parents=True,exist_ok=True)
    stats=Counter()
    with subprocess.Popen(["git","-C",str(a.repo),"cat-file","--batch"],env=ENV,stdin=subprocess.PIPE,stdout=subprocess.PIPE) as pipe:
        @lru_cache(maxsize=130000)
        def read(oid):
            pipe.stdin.write(oid+b"\n");pipe.stdin.flush();head=pipe.stdout.readline().split();assert len(head)==3 and head[1]==b"blob"
            body=pipe.stdout.read(int(head[2]));assert pipe.stdout.read(1)==b"\n"
            return parse(body[:900000].decode(errors="replace"))
        for c in json.loads(a.cases.read_text()):
            sha=c["sha"];dest=a.out/(sha+".npz")
            if dest.exists() or not any(Path(p).name in CONFIG for p in c["src"]):continue
            with gzip.open(a.inputs/(sha+".json.gz"),"rt") as fp:paths=json.load(fp)["paths"]
            pkgs=sources(a.repo,c)
            if any(pkgs):x,m=impact(a.repo,c,paths,pkgs,read)
            else:x=np.zeros((len(paths),3),np.float32);m=0
            assert np.isfinite(x).all()
            tmp=dest.with_suffix(".tmp.npz")
            np.savez_compressed(tmp,paths=paths,x=x,direct=len(pkgs[0]),dependency_closure=len(pkgs[1]),imported=m)
            tmp.replace(dest);stats["changed_manifests"]+=1;stats["with_affected_tests"]+=int(x.any())
        pipe.stdin.close()
    print(dict(stats),flush=True)


if __name__=="__main__":
    main()
