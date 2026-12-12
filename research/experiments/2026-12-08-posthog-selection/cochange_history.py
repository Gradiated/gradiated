"""Extract a dated sparse frontend mainline history without using CI outcomes."""
import argparse
from collections import Counter
import datetime as dt
import gzip
import json
from pathlib import Path
import re
import subprocess

from dependency import ENV
from weak_dense_corpus import historical_prs


def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("repo",type=Path);parser.add_argument("night",type=Path);parser.add_argument("out",type=Path)
    a=parser.parse_args();a.out.mkdir(exist_ok=True,parents=True)
    excluded=historical_prs(a.night)
    for name in ("training-expansion/states.jsonl","inverse-stress/qualified-states.jsonl","reverse-fixes/states.jsonl"):
        excluded.update(r["pr"] for r in map(json.loads,(a.night/name).open()))
    source=re.compile(r"\.[cm]?[jt]sx?$")
    def valid(path):
        return (path.startswith("frontend/src/") or (path.startswith("products/") and "/frontend/" in path)) and source.search(path) and not path.endswith((".generated.ts",".d.ts")) and "/node_modules/" not in path
    args=["git","-C",str(a.repo),"log","--first-parent","--diff-merges=first-parent","--no-renames","--name-only",
          "--format=@@TSH %H%x09%ct%x09%s","--since=2025-01-01T00:00:00Z","--before=2026-10-01T00:00:00Z","origin/master","--","frontend","products"]
    stats=Counter();seen=set();rows=[];sha=None
    def add():
        if sha is None:return
        stats["commits_seen"]+=1
        if pr is None or pr in excluded or pr in seen:return
        if not 2<=len(paths)<=80:return
        seen.add(pr)
        rows.append(dict(sha=sha,pr=pr,month=dt.datetime.fromtimestamp(stamp,dt.timezone.utc).strftime("%Y-%m"),paths=sorted(paths)))
        if any(re.search(r"\.(?:spec|test)\.[jt]sx?$",p) for p in paths):stats["with_test_edit"]+=1
        else:stats["production_only"]+=1
    with subprocess.Popen(args,stdout=subprocess.PIPE,text=True,errors="replace",env=ENV) as proc:
        for line in proc.stdout:
            line=line.rstrip("\n")
            if line.startswith("@@TSH "):
                add();sha,st,title=line[6:].split("\t",2)
                m=re.search(r"\(#(\d+)\)\s*$",title)
                pr=int(m[1]) if m else None;stamp=int(st);paths=set()
            elif line and valid(line):paths.add(line)
        add()
        if proc.wait():raise RuntimeError("git log failed")
    rows.sort(key=lambda r:(r["month"],r["sha"]))
    with gzip.open(a.out/"history.jsonl.gz","wt") as fp:
        for r in rows:fp.write(json.dumps(r)+"\n")
    stats["rows"]=len(rows);stats["distinct_paths"]=len({p for r in rows for p in r["paths"]});stats["excluded_ids"]=len(excluded)
    (a.out/"frame.json").write_text(json.dumps(stats,indent=2));print(stats,flush=True)
if __name__=="__main__":main()
