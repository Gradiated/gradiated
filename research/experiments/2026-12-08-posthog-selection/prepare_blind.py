"""Reconstruct pending changes for prediction using only commit identities and stored inventories."""
import argparse
import gzip
import json
from pathlib import Path
import re
import subprocess
import sys
import time

def main():
    p=argparse.ArgumentParser()
    p.add_argument("repo",type=Path)
    p.add_argument("inventories",type=Path)
    p.add_argument("output",type=Path)
    p.add_argument("--states",nargs="*",type=Path,default=[])
    a=p.parse_args()
    state={}
    for file in a.states:
        for record in map(json.loads,file.open()):
            state[record["sha"]]={"branch":record["branch"],"day":record["created"][:10],"pr":record["pr"],"source":record["src"]}
    a.output.mkdir(exist_ok=True,parents=True)
    records=[]
    pools=[]
    seen={}
    for f in sorted(a.inventories.rglob("*.inventory.json")):
        data=json.loads(f.read_text())
        s=data["sha"]
        if s in seen:
            if seen[s]!=(data["base"],data["paths"]):
                raise ValueError(f"Conflicting inventories for {s}")
            continue
        seen[s]=(data["base"],data["paths"])
        base=data["base"]
        assert re.fullmatch("[a-f0-9]{40}",s) and re.fullmatch("[a-f0-9]{40}",base)
        missing=[]
        for oid in (s,base):
            probe=subprocess.run(["git","-C",str(a.repo),"cat-file","-e",oid+"^{commit}"],capture_output=True,timeout=60)
            if probe.returncode:
                missing.append(oid)
        for oid in missing:
            subprocess.run(["git","-C",str(a.repo),"fetch","--no-tags","--no-write-fetch-head","origin",oid+":refs/tsel/snapshots/"+oid],check=True,timeout=240)
        for oid in (s,base):
            subprocess.run(["git","-C",str(a.repo),"update-ref","refs/tsel/snapshots/"+oid,oid],check=True,timeout=30)
        changed=subprocess.check_output(["git","-C",str(a.repo),"diff","--name-only","--no-renames","--diff-filter=d","-z",base,s],timeout=90)
        present=[path.decode("utf8","surrogateescape") for path in changed.split(b"\0") if path]
        non_test=sorted(x for x in present if not re.search(r"\.(?:test|spec)\.[jt]sx?$",x))
        records.append(dict(sha=s,merge_base=base,src=non_test,n_universe_run=len(data["paths"]),gold=[],**state.get(s,{})))
        pools.append(dict(sha=s,paths=data["paths"]))
    case_file=a.output/"blind-cases.json"
    inventories=a.output/"blind-inventories.jsonl"
    case_file.write_text(json.dumps(records))
    target=a.output/"inputs"
    todo=[r for r in pools if not (target/(r["sha"]+".json.gz")).exists()]
    inventories.write_text("".join(json.dumps(r)+"\n" for r in todo))
    if todo:
        subprocess.run([sys.executable,str(Path(__file__).with_name("compact_inputs.py")),str(a.repo),str(case_file),
                        str(inventories),str(target)],check=True)
    for row in records:
        if row["src"]: continue
        path=target/(row["sha"]+".json.gz")
        with gzip.open(path,"rt") as fp: item=json.load(fp)
        if item["query"]=="Changed files: ": continue
        item["query"]="Changed files: "
        temp=path.with_suffix(".tmp")
        with gzip.open(temp,"wt") as fp: json.dump(item,fp)
        temp.replace(path)
    print("inventories",len(records),"inputs",len(list(target.glob("*.json.gz"))),flush=True)
if __name__=="__main__":
    main()
