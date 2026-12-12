"""Prespecify historical bug fixes for measured synthetic inverse-change supervision."""
import argparse
from collections import Counter
import datetime as dt
import gzip
import hashlib
import json
from pathlib import Path
import re
import subprocess
from weak_dense_corpus import historical_prs,TEST
from dependency import CODE,ENV


def main():
    parser=argparse.ArgumentParser()
    for arg in ("repo","data","out"):parser.add_argument(arg,type=Path)
    args=parser.parse_args();n=args.data/"night";args.out.mkdir(exist_ok=True,parents=True)
    banned=historical_prs(n)
    for name in ("weak/cases.json","weak-query/planned.json"):
        banned.update(r.get("pr") for r in json.loads((n/name).read_text()))
    banned.update(r["pr"] for r in map(json.loads,(n/"training-expansion/states.jsonl").open()))
    rows=list(map(json.loads,gzip.open(n/"coedit-history.jsonl.gz","rt")))
    by={r["sha"]:r for r in rows if r.get("pr") and r["pr"] not in banned}
    subjects=subprocess.check_output(["git","-C",str(args.repo),"log","--first-parent","--since=2026-03-01T00:00:00Z",
                    "--before=2026-09-01T00:00:00Z","--format=%H%x09%P%x09%ct%x09%s","origin/master"],env=ENV).decode().splitlines()
    def source(p):
        return (p.startswith("frontend/src/") or (p.startswith("products/") and "/frontend/" in p)) and CODE.search(p) and not TEST.search(p) and not p.endswith(".d.ts") and not any(k in p for k in ("/__mocks__/","/fixtures/","/mocks/"))
    eligible=[]
    for line in subjects:
        sha,parents,ts,title=line.split("\t",3);r=by.get(sha)
        if not r or not parents or not re.search(r"\b(fix(?:es|ed)?|regression|bugfix|hotfix)\b",title,re.I):continue
        targets=[p for p in r["tests"] if p.startswith("frontend/") or (p.startswith("products/") and "/frontend/" in p)]
        changed=[p for p in r["src"] if source(p)]
        if not (1<=len(changed)<=8 and 1<=len(targets)<=4) or "pnpm-lock.yaml" in r["src"]:continue
        eligible.append(dict(sha=sha,parent=parents.split()[0],day=dt.datetime.fromtimestamp(int(ts),dt.timezone.utc).date().isoformat(),
                             pr=r["pr"],changed=changed,tests=targets))
    eligible.sort(key=lambda r:hashlib.sha256(("inverse-bugfix-2026/"+str(r["pr"])).encode()).digest())
    chosen=[];seen=set()
    for r in eligible:
        if r["pr"] in seen:continue
        current=subprocess.check_output(["git","-C",str(args.repo),"diff","--name-only","--no-renames","--diff-filter=M","-z",r["parent"],r["sha"],"--",*r["changed"]],env=ENV).decode().split("\0")
        if set(r["changed"])!=set(filter(None,current)):continue
        chosen.append(r);seen.add(r["pr"])
        if len(chosen)==128:break
    raw="".join(json.dumps(r)+"\n" for r in chosen)
    f=args.out/"states.jsonl"
    if f.exists():assert f.read_text()==raw
    else:f.write_text(raw)
    report=dict(eligible_before_modified_only=len(eligible),chosen=len(chosen),months=dict(Counter(r["day"][:7] for r in chosen)),
                sha256=hashlib.sha256(raw.encode()).hexdigest())
    (args.out/"frame.json").write_text(json.dumps(report,indent=2));print(report,flush=True)
if __name__=="__main__":main()
