"""Choose diff hunks and test excerpts separately for each test in the full Jest inventory."""
import argparse
from concurrent.futures import ProcessPoolExecutor
from functools import lru_cache
import gzip
import json
import os
from pathlib import Path
import re
import subprocess

import numpy as np
from sklearn.feature_extraction.text import TfidfVectorizer

def git(repo,*args):
    return subprocess.check_output(["git","-C",str(repo),*args],env=dict(os.environ,GIT_NO_LAZY_FETCH="1"),timeout=180)
@lru_cache(maxsize=9000)
def tokenized(s):
    return " ".join(re.findall(r"[a-z0-9]{3,}",re.sub(r"([a-z])([A-Z])",r"\1 \2",s).lower()))
declaration=re.compile(r"\b(describe|it|test|expect)\s*[.(]|\bimport |jest\.mock")
def snippets(lines):
    chosen=[i for i,line in enumerate(lines) if declaration.search(line)]
    return [(i,lines[i][:220]) for i in chosen]
def trees(repo,sha):
    out={}
    for line in git(repo,"ls-tree","-rz",sha).split(b"\0"):
        if line:
            header,path=line.split(b"\t",1)
            out[path.decode(errors="surrogateescape")]=header.split()[-1]
    return out
def diff_sections(repo,base,sha):
    raw=git(repo,"diff","--no-ext-diff","--no-renames","--no-color","--unified=1",base,sha).decode(errors="replace")
    chunks=[]
    for part in re.split(r"(?m)^diff --git ",raw):
        match=re.search(r"(?m)^\+\+\+ b/(.+)$",part) or re.search(r"(?m)^--- a/(.+)$",part)
        if not match: continue
        path=match.group(1)
        if path.endswith((".lock",".map","-lock.yaml","-lock.json",".snap",".svg",".ipynb")): continue
        for hunk in re.split(r"(?m)^@@ ",part)[1:]:
            lines=[l[:300] for l in hunk.splitlines()[1:] if l.startswith(("+","-")) and l[1:].strip()]
            if lines:
                # A manifest with thousands of generated lines may dominate a PR. Keep up to eight
                # dispersed windows per hunk, preserving the path of every eligible hunk.
                wins=list(range(0,len(lines),8))
                for i in np.linspace(0,len(wins)-1,min(8,len(wins)),dtype=int):
                    offset=wins[i]
                    chunks.append((path,"\n".join(lines[offset:offset+8])[:1000]))
    return chunks
def build(task):
    repo,case,src,out=task
    sha=case["sha"]
    dest=out/(sha+".json.gz")
    if dest.exists(): return
    with gzip.open(src/(sha+".json.gz"),"rt") as fp: original=json.load(fp)
    paths=original["paths"]
    base=case["merge_base"]
    chunks=diff_sections(repo,base,sha)
    if not chunks: chunks=[("changed sources",original["query"])]
    candidates=[f"{p} {p} {p} {s}" for p,s in chunks]
    base_tree=trees(repo,base)
    head_tree=trees(repo,sha)
    lines_by_path=[]
    desc=[]
    with subprocess.Popen(["git","-C",str(repo),"cat-file","--batch"],env=dict(os.environ,GIT_NO_LAZY_FETCH="1"),
                          stdin=subprocess.PIPE,stdout=subprocess.PIPE) as blobs:
        for i,path in enumerate(paths):
            oid=base_tree.get(path,head_tree.get(path))
            assert oid is not None
            blobs.stdin.write(oid+b"\n")
            blobs.stdin.flush()
            header=blobs.stdout.readline().split()
            if header[-1]==b"missing":
                lines=original["docs"][i].splitlines()
            else:
                size=int(header[-1])
                lines=blobs.stdout.read(size).decode(errors="replace").splitlines()
                assert blobs.stdout.read(1)==b"\n"
            extracts=snippets(lines)
            lines_by_path.append(extracts)
            # Full files inform retrieval while the LM still sees bounded excerpts.
            desc.append(" ".join([path]*8)+" "+" ".join(s for _,s in extracts))
        blobs.stdin.close()
    corpus=[tokenized(s) for s in candidates+desc]
    matrix=TfidfVectorizer(dtype=np.float32,sublinear_tf=True,max_features=60000).fit_transform(corpus)
    chunk_matrix=matrix[:len(chunks)]
    global_paths=list(dict.fromkeys(p for p,_ in chunks))
    header="Changed files: "+", ".join(global_paths[:14])[:700]
    queries=[]
    docs=[]
    for a in range(0,len(paths),80):
        overlaps=(matrix[len(chunks)+a:len(chunks)+min(len(paths),a+80)]@chunk_matrix.T).toarray()
        for j,sims in enumerate(overlaps):
            i=a+j
            best=np.argsort(-sims,kind="stable")[:4]
            evidence=[f"## {chunks[h][0]}\n{chunks[h][1]}" for h in best]
            query=header+"\n"+"\n".join(evidence)
            queries.append(query)
            terms=set(tokenized("\n".join(evidence[:2])).split())
            lines=lines_by_path[i]
            def line_score(item):
                idx,content=item
                match=terms & set(tokenized(content).split())
                return (sum(len(t)**.5 for t in match)/max(1,len(content))**.35,-idx)
            chosen=sorted(sorted(lines,key=line_score,reverse=True)[:12])
            docs.append("Test file: "+paths[i]+"\n"+"\n".join(s for _,s in chosen)[:2100])
    artifact={"sha":sha,"query":original["query"],"queries":queries,"docs":docs,"paths":paths,"missing":original["missing"]}
    tmp=dest.with_suffix(".tmp")
    with gzip.open(tmp,"wt",compresslevel=2) as fp: json.dump(artifact,fp)
    tmp.replace(dest)
    print(sha[:10],len(paths),len(chunks),flush=True)

if __name__=="__main__":
    p=argparse.ArgumentParser()
    p.add_argument("repo",type=Path)
    p.add_argument("cases",type=Path)
    p.add_argument("inputs",type=Path)
    p.add_argument("out",type=Path)
    p.add_argument("--workers",type=int,default=3)
    args=p.parse_args()
    args.out.mkdir(exist_ok=True,parents=True)
    records=json.loads(args.cases.read_text())
    with ProcessPoolExecutor(args.workers) as pool:
        list(pool.map(build,[(args.repo,{"sha":r["sha"],"merge_base":r["merge_base"]},args.inputs,args.out) for r in records]))
