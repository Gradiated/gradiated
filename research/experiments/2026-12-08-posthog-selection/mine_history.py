"""Export source/test co-edits from all available first-parent history before October."""
import argparse
import gzip
import json
import os
from pathlib import Path
import re
import subprocess

p=argparse.ArgumentParser()
p.add_argument("repo",type=Path)
p.add_argument("out",type=Path)
a=p.parse_args()
test=re.compile(r"\.(?:test|spec)\.[jt]sx?$")
src=re.compile(r"\.(?:[jt]sx?|py|rs|go|sql|css|scss|json)$")
def flush(stream,meta,files):
    if not meta or not 1<len(files)<=160: return 0
    tests=[f for f in files if test.search(f)]
    sources=[f for f in files if src.search(f) and not test.search(f) and not f.endswith((".snap","-lock.json"))]
    if not tests or not sources: return 0
    sha,ts,subject=meta
    pr=re.search(r"\(#(\d+)\)\s*$",subject)
    stream.write(json.dumps(dict(sha=sha,ts=int(ts),pr=int(pr.group(1)) if pr else None,src=sources,tests=tests))+"\n")
    return 1
with subprocess.Popen(["git","-C",str(a.repo),"-c","core.quotePath=false","log","--first-parent",
                       "--before=2026-10-01T00:00:00Z","--format=@@TSEL@@%H%x09%ct%x09%s","--name-only","--no-renames",
                       "origin/master"],stdout=subprocess.PIPE,text=True,errors="replace",env=dict(os.environ,GIT_NO_LAZY_FETCH="1")) as proc:
    with gzip.open(a.out,"wt") as stream:
        m=None
        files=[]
        scanned=eligible=0
        for line in proc.stdout:
            s=line.rstrip("\n")
            if s.startswith("@@TSEL@@"):
                eligible+=flush(stream,m,files)
                m=s[8:].split("\t",2)
                files=[]
                scanned+=1
                if scanned%10000==0: print("scanned",scanned,"usable co-edits",eligible,flush=True)
            elif s:
                files.append(s)
        eligible+=flush(stream,m,files)
        if proc.wait(): raise SystemExit("git history traversal failed")
print("commits",scanned,"co-edits",eligible,flush=True)
