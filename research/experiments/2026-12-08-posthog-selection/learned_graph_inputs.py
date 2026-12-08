"""Pack exact-revision graph edges, change seeds and aligned test ids for differentiable propagation."""
import argparse
from functools import lru_cache
import gzip
import json
from pathlib import Path
import posixpath
import subprocess
import numpy as np

from dependency import CODE, ENV, EXTS, aliases, changed_symbols, parse, tree


def main():
    parser=argparse.ArgumentParser()
    for arg in ("repo","dataset","out"): parser.add_argument(arg,type=Path)
    parser.add_argument("--cases",default="cases.json")
    args=parser.parse_args()
    args.out.mkdir(exist_ok=True,parents=True)
    records=json.loads((args.dataset/args.cases).read_text())
    with subprocess.Popen(["git","-C",str(args.repo),"cat-file","--batch"],env=ENV,stdin=subprocess.PIPE,stdout=subprocess.PIPE) as pipe:
        @lru_cache(maxsize=90000)
        def imports(oid):
            pipe.stdin.write(oid+b"\n");pipe.stdin.flush()
            info=pipe.stdout.readline().split();assert len(info)==3 and info[1]==b"blob"
            body=pipe.stdout.read(int(info[2])).decode(errors="replace")
            assert pipe.stdout.read(1)==b"\n"
            return parse(body)
        for c in sorted(records,key=lambda r:r.get("day","")):
            sha=c["sha"];dest=args.out/(sha+".npz")
            if dest.exists(): continue
            with gzip.open(args.dataset/"inputs"/(sha+".json.gz"),"rt") as fp: paths=json.load(fp)["paths"]
            files=tree(args.repo,sha);indices={p:i for i,p in enumerate(files)}
            changed={p for p in c["src"] if p in files and CODE.search(p)}
            symbols=changed_symbols(args.repo,c["merge_base"],sha,sorted(changed))
            rules=aliases(args.repo,sha)
            @lru_cache(maxsize=None)
            def resolve(folder,spec):
                if spec.startswith("."):
                    stems=[posixpath.normpath(posixpath.join(folder,spec))]
                else:
                    stems=[posixpath.join(dest,spec[len(prefix):]) if star else dest for prefix,dest,star in rules
                           if (star and spec.startswith(prefix)) or (not star and prefix==spec)]
                    stems.append(spec)
                for stem in stems:
                    for alt in ((stem,stem.rsplit(".",1)[0]) if stem.endswith((".js",".mjs")) else (stem,)):
                        for ext in EXTS:
                            if alt+ext in indices: return alt+ext
                return None
            src=[];dst=[];edge=[]
            for path,oid in files.items():
                target_attributes={}
                folder=posixpath.dirname(path)
                for spec,names,mocked in imports(oid):
                    p=resolve(folder,spec)
                    if p is None or p==path: continue
                    target_attributes.setdefault(p,[]).append((float(not mocked),float("*" in names),
                        float(bool(symbols.get(p,set()).intersection(names))),float(spec.startswith("."))))
                for p,rows in target_attributes.items():
                    src.append(indices[p]);dst.append(indices[path])
                    edge.append((*map(max,zip(*rows)),float(posixpath.dirname(p)==folder),
                                float(p.endswith(("/index.ts","/index.tsx","/index.js"))),
                                float(".test." in path or ".spec." in path)))
            # Retain exactly the induced edges reachable from a changed node in at most six hops.
            src=np.asarray(src,dtype=np.int32);dst=np.asarray(dst,dtype=np.int32)
            n=len(indices)+1
            seeds=np.zeros(n,dtype=bool);seeds[[indices[p] for p in changed]]=True
            reachable=seeds.copy()
            for _ in range(5): reachable[dst[reachable[src]]]=True
            active=reachable[src];nodes=np.zeros(n,dtype=bool)
            nodes[src[active]]=True;nodes[dst[active]]=True;nodes|=seeds
            keep=np.flatnonzero(nodes);missing=len(keep)
            mapped=np.full(n,missing,dtype=np.int32);mapped[keep]=np.arange(len(keep))
            degree=np.column_stack([np.bincount(src,minlength=n),np.bincount(dst,minlength=n)])
            tests=mapped[[indices.get(p,n-1) for p in paths]]
            # The last isolated node represents every test with no path to a seed.
            deg=np.vstack((degree[keep],np.zeros((1,2),dtype=int)))
            seed=np.r_[seeds[keep],False]
            temp=dest.with_suffix(".tmp.npz")
            np.savez_compressed(temp,src=mapped[src[active]],dst=mapped[dst[active]],edge=np.asarray(edge,np.uint8).reshape(-1,7)[active],
                                degree=deg.astype(np.int32),seeds=seed,tests=tests,paths=paths)
            temp.replace(dest)
            print(sha[:10],len(files),int(active.sum()),len(keep),flush=True)
        pipe.stdin.close()


if __name__=="__main__":
    main()
