"""Insert an import path ahead of test code while preserving the original inference protocol."""
import argparse
import gzip
import json
from pathlib import Path
import shutil

p=argparse.ArgumentParser()
p.add_argument("source",type=Path)
p.add_argument("traces",type=Path)
p.add_argument("target",type=Path)
p.add_argument("--cases",default="cases.json")
a=p.parse_args()
out=a.target/"inputs"
out.mkdir(exist_ok=True,parents=True)
shutil.copyfile(a.source/a.cases,a.target/"cases.json")
records=json.loads((a.source/a.cases).read_text())
with_trace=total=0
for c in records:
    sha=c["sha"]
    dest=out/(sha+".json.gz")
    with gzip.open(a.source/"inputs"/dest.name,"rt") as fp: case=json.load(fp)
    with gzip.open(a.traces/dest.name,"rt") as fp: traces=json.load(fp)
    lookup=dict(zip(traces["paths"],traces["traces"],strict=True))
    docs=[]
    for path,doc in zip(case["paths"],case["docs"],strict=True):
        chain=lookup[path]
        title,_,body=doc.partition("\n")
        if chain:
            shortened=[p.removeprefix("frontend/src/") for p in chain]
            body="Imports leading to a changed source file: "+" -> ".join(shortened)+"\n"+body
        else:
            body="No runtime import chain to a changed source was found within six steps.\n"+body
        docs.append(title+"\n"+body)
        with_trace+=bool(chain)
        total+=1
    case["docs"]=docs
    tmp=dest.with_suffix(".tmp")
    with gzip.open(tmp,"wt",compresslevel=2) as fp: json.dump(case,fp)
    tmp.replace(dest)
print("file/change pairs",total,"with import path",with_trace,flush=True)
