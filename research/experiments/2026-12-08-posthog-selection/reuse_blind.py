"""Reuse completed reference calls only when the current and previous blind inputs are identical."""
import gzip
import json
from pathlib import Path
import shutil
import sys
old,new=map(Path,sys.argv[1:])
cnt=0
for f in sorted((new/"inputs").glob("*.json.gz")):
    sha=f.name.split(".")[0]
    prev=old/"inputs"/f.name
    if not prev.exists(): continue
    available=[m for m in ("astra","astra-code") if (old/m/(sha+".json")).is_file() and not (new/m/(sha+".json")).exists()]
    if not available: continue
    with gzip.open(prev,"rb") as a,gzip.open(f,"rb") as b:
        if a.read()!=b.read(): continue
    for m in available:
        (new/m).mkdir(exist_ok=True)
        dst=new/m/(sha+".json")
        tmp=dst.with_suffix(".tmp")
        shutil.copyfile(old/m/dst.name,tmp)
        tmp.replace(dst)
        cnt+=1
print("identical-input reference ranks reused",cnt,flush=True)
