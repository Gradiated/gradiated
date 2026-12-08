"""Reconstruct weak CI shard bags, accepting test inventories verified against historical Jest enumerations."""
import argparse
from collections import Counter, defaultdict
from concurrent.futures import ThreadPoolExecutor
import gzip
import hashlib
import json
import os
from pathlib import Path
import posixpath
import re
import subprocess
from urllib.parse import urlencode

from shard_supervision import assign,definition
from weak_dense_corpus import historical_prs


def git(repo,*args):
    return subprocess.check_output(["git","-C",str(repo),*args],env=dict(os.environ,GIT_NO_LAZY_FETCH="1"),stderr=subprocess.DEVNULL,timeout=90)


def inventory(repo,sha):
    cfg=git(repo,"show",sha+":frontend/jest.config.ts").decode()
    roots=re.search(r"function rootDirectories\(\).*?\{\s*return\s*\[([^\]]+)\]\s*\}",cfg,re.S)
    if not roots or "roots: rootDirectories()" not in cfg:return None
    # Match the full array including any square brackets inside its string literals.
    skip=re.search(r"^\s*testPathIgnorePatterns:\s*\[((?:\s*'(?:[^'\\]|\\.)*'\s*,?\s*)+)\]",cfg,re.M)
    if not skip:return None
    dirs=[posixpath.normpath("frontend/"+p)+"/" for p in re.findall(r"'<rootDir>/([^']+)'",roots[1])]
    patterns=re.findall(r"'([^']+)'",skip[1])
    if not dirs or not patterns:return None
    key=hashlib.sha256(json.dumps([dirs,patterns],sort_keys=True).encode()).hexdigest()
    excluded=re.compile("|".join("(?:"+p.replace("<rootDir>","/frontend")+")" for p in patterns))
    paths=git(repo,"ls-tree","-r","--name-only","-z",sha,"--",*[s.rstrip("/") for s in dirs]).decode(errors="surrogateescape").split("\0")
    selected=sorted(p for p in paths if re.search(r"\.(?:test|spec)\.[jt]sx?$",p) and not excluded.search("/"+p))
    return key,selected


def main():
    parser=argparse.ArgumentParser()
    for arg in ("repo","data","out"):parser.add_argument(arg,type=Path)
    args=parser.parse_args();d=args.data;n=d/"night";out=args.out;out.mkdir(exist_ok=True,parents=True)
    identity=out/"identity";identity.mkdir(exist_ok=True)
    cases=json.loads((d/"resume/expanded/cohort.json").read_text())
    protected={c["branch"] for c in cases}
    audit=json.loads((n/"branch-audit.json").read_text())["details"]
    protected.update(r["branch"] for r in audit.values())
    blocked=historical_prs(n)
    for folder in ("reverse-fixes","inverse-stress"):
        blocked.update(r["pr"] for r in map(json.loads,(n/folder/"states.jsonl").open()))
    truth=defaultdict(Counter)
    for c in json.loads((n/"mining/cases.json").read_text()):
        if c["day"]>="2026-09-01":continue
        static=inventory(args.repo,c["sha"])
        if not static:continue
        key,paths=static
        with gzip.open(n/"mining/inputs"/(c["sha"]+".json.gz"),"rt") as fp: actual=json.load(fp)["paths"]
        truth[key]["exact" if set(paths)==set(actual) else "different"]+=1
    trusted={k for k,v in truth.items() if v["exact"]>=2 and not v["different"]}
    # Retain exact enumerated paths whenever a separate full replay saved its inventory.
    exact={}
    for p in (n/"training-expansion/final/raw").glob("*.inventory.json"):
        r=json.loads(p.read_text());exact[r["sha"]]=r
    counts={}
    for p in { *d.glob("exec_v2*js*.jsonl"),*d.glob("resume/latest-tsel-exec-js*.jsonl"),*d.glob("resume/tsel-exec-js*.jsonl"),d/"resume/expanded/js6.jsonl" }:
        for line in p.open():
            r=json.loads(line)
            if r.get("n_universe",0)>0 and r.get("base"):counts[r["sha"]]=(r["n_universe"],r["base"])
    source={}
    for r in map(json.loads,(d/"fe_suites.jsonl").open()):
        sha=r["sha"]
        if sha in source or r["created"]>="2026-09-01" or r["branch"] in protected:continue
        if not (sha in counts or sha in exact):continue
        groups=defaultdict(set)
        for name in r["failed_jobs"]:
            m=re.fullmatch(r"Jest test \((EE|FOSS) - (\d+)\)",name)
            if m:groups[m[1]].add(int(m[2]))
        if groups["EE"] and (groups["FOSS"] or groups["EE"]-{1}):source[sha]=(r,groups["EE"])
    stats=Counter(candidate_heads=len(source))
    possible=[]
    for sha,(r,groups) in sorted(source.items(),key=lambda x:hashlib.sha256(("shard-weak/"+x[0]).encode()).digest()):
        try:
            spec=definition(args.repo,sha)
            if not spec:continue
            k,pattern=spec
            if len(groups)>=k or max(groups)>k:continue
            if sha in exact:
                paths=exact[sha]["paths"];base=exact[sha]["base"];origin="enumerated"
            else:
                static=inventory(args.repo,sha)
                if not static or static[0] not in trusted:continue
                _,paths=static;count,base=counts[sha]
                if len(paths)!=count:continue
                origin="independently_counted_and_verified_rule"
            changed=git(args.repo,"diff","--name-only","--no-renames","-z",base,sha).decode(errors="surrogateescape").split("\0")
        except (ValueError,subprocess.CalledProcessError):continue
        paths=sorted(p for p in paths if pattern.search(p))
        src=sorted(p for p in changed if p and not re.search(r"\.(?:test|spec)\.[jt]sx?$",p))
        if not 1<=len(src)<=180 or len(paths)<300:continue
        possible.append((r,paths,base,src,k,groups,origin))
    stats["valid_inventory_and_diff"]=len(possible)
    def identify(item):
        r=item[0];file=identity/(r["sha"]+".json")
        if file.exists():return json.loads(file.read_text())
        query=urlencode({"state":"all","head":"PostHog:"+r["branch"],"per_page":100})
        proc=subprocess.run(["gh","api","repos/PostHog/posthog/pulls?"+query,"--jq",
                        "[.[]|{number,head:.head.ref,repo:.head.repo.full_name,created:.created_at,closed:.closed_at}]"],
                        capture_output=True,timeout=60)
        if proc.returncode:return None
        rows=[p for p in json.loads(proc.stdout) if p["repo"]=="PostHog/posthog" and p["head"]==r["branch"] and
              p["created"]<=r["created"] and (not p["closed"] or p["closed"]>=r["created"])]
        pr=rows[0]["number"] if len(rows)==1 else None
        file.write_text(json.dumps(pr));return pr
    selected=[];pools=[];groups_out={};seen=set()
    with ThreadPoolExecutor(5) as pool:
        for item,pr in zip(possible,pool.map(identify,possible),strict=True):
            r,paths,base,src,k,groups,origin=item
            if not pr or pr in blocked or pr in seen:continue
            seen.add(pr);sha=r["sha"];by=assign(paths,k)
            selected.append(dict(sha=sha,pr=pr,merge_base=base,src=src,branch=r["branch"],day=r["created"][:10],gold=[],n_universe_run=len(paths)))
            pools.append(dict(sha=sha,paths=paths));groups_out[sha]=dict(shard_count=k,failed=sorted(groups),assigned=[by[p] for p in paths],run=r["run"],inventory_origin=origin)
            stats[origin]+=1
    assert len({c["branch"] for c in selected})==len(selected)
    stats["distinct_admitted_prs"]=len(selected)
    for name,obj in (("cases",selected),("shards",groups_out),("audit",dict(counts=stats,static_rule_validation=truth))):
        (out/(name+".json")).write_text(json.dumps(obj))
    (out/"inventories.jsonl").write_text("".join(json.dumps(r)+"\n" for r in pools))
    print(dict(stats),dict(truth),flush=True)


if __name__=="__main__":main()
