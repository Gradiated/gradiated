"""Prespecify a separate group of recent fix inversions for the behavioral stress test."""
import argparse
from collections import Counter
import datetime as dt
import gzip
import hashlib
import json
from pathlib import Path
import re
import subprocess

from dependency import CODE,ENV
from weak_dense_corpus import TEST,historical_prs


def main():
    parser=argparse.ArgumentParser()
    for arg in ("repo","data","out"):parser.add_argument(arg,type=Path)
    a=parser.parse_args();n=a.data/"night";a.out.mkdir(exist_ok=True,parents=True)
    banned=historical_prs(n)|{int(v) for v in json.loads((n/"branch-audit.json").read_text())["details"]}
    for name in ("training-expansion/states.jsonl","reverse-fixes/states.jsonl"):
        banned.update(r["pr"] for r in map(json.loads,(n/name).open()))
    with gzip.open(n/"coedit-history.jsonl.gz","rt") as fp:banned.update(r["pr"] for r in map(json.loads,fp))
    def git(*args):
        return subprocess.check_output(["git","-C",str(a.repo),*args],env=ENV,timeout=240)
    commits=git("log","--first-parent","--since=2026-11-01T00:00:00Z","--before=2026-12-01T00:00:00Z",
                "--format=%H%x09%P%x09%ct%x09%s","origin/master").decode().splitlines()
    def in_frontend(path):
        return path.startswith("frontend/") or (path.startswith("products/") and "/frontend/" in path)
    candidates=[]
    for line in commits:
        sha,parents,ts,title=line.split("\t",3)
        pr=re.search(r"\(#(\d+)\)\s*$",title)
        if not parents or not pr or int(pr[1]) in banned or not re.search(r"\b(fix(?:es|ed)?|regression|bugfix|hotfix)\b",title,re.I):continue
        parent=parents.split()[0];number=int(pr[1]);day=dt.datetime.fromtimestamp(int(ts),dt.timezone.utc).date().isoformat()
        candidates.append((hashlib.sha256(("november-inverse/"+str(number)).encode()).digest(),sha,parent,number,day))
    chosen=[];seen=set()
    for _,sha,parent,number,day in sorted(candidates):
        if number in seen:continue
        raw=git("diff","--name-status","--no-renames","-z",parent,sha).decode().rstrip("\0").split("\0")
        if raw==[""]:continue
        edits=dict(zip(raw[1::2],raw[::2],strict=True))
        if "pnpm-lock.yaml" in edits:continue
        changed=sorted(p for p in edits if in_frontend(p) and CODE.search(p) and not TEST.search(p) and not p.endswith(".d.ts")
                       and not any(k in p for k in ("/__mocks__/","/fixtures/","/mocks/")))
        tests=sorted(p for p in edits if in_frontend(p) and TEST.search(p) and edits[p]!="D")
        if not 1<=len(changed)<=8 or not 1<=len(tests)<=4 or any(edits[p]!="M" for p in changed):continue
        chosen.append(dict(sha=sha,parent=parent,pr=number,day=day,tests=tests,changed=changed));seen.add(number)
        if len(chosen)==40:break
    raw="".join(json.dumps(r)+"\n" for r in chosen)
    f=a.out/"states.jsonl"
    if f.exists():assert f.read_text()==raw
    else:f.write_text(raw)
    report=dict(month="2026-11",candidates=len(candidates),chosen=len(chosen),sha256=hashlib.sha256(raw.encode()).hexdigest())
    (a.out/"frame.json").write_text(json.dumps(report,indent=2));print(report,flush=True)

if __name__=="__main__":main()
