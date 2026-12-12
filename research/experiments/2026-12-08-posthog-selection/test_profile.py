"""Combine base-revision test structure and lagged historical replay failure profiles."""
import argparse
from collections import defaultdict
import datetime as dt
from functools import lru_cache
import gzip
import json
import math
from pathlib import Path
import re
import subprocess

import numpy as np
from dependency import ENV, git


PATTERNS = [
    rb"\b(?:it|test)\s*(?:\.\w+)?\s*\(", rb"\bdescribe\s*[.(]",rb"\bexpect\s*\(",
    rb"\b(?:beforeAll|beforeEach|afterAll|afterEach)\s*\(",rb"\bjest\.(?:mock|spyOn|fn|useFakeTimers)\b",
    rb"\b(?:await|async|waitFor|act)\b",rb"\b(?:render|mount|userEvent|fireEvent)\b",
    rb"\b(?:expectLogic|partialDiffMatching|toDispatchActions|toMatchValues)\b",rb"\b(?:snapshot|toMatchSnapshot)\b",
    rb"\b(?:api|fetch|request|server|worker)\b",rb"\b(?:for|while|each)\b",rb"\b(?:import|require)\b",
]
PATTERNS = [re.compile(x) for x in PATTERNS]
CUTOFF=dt.date(2026,10,1).toordinal()


def build_history(data, out):
    states={r["sha"]:r for r in map(json.loads,(data/"js_states.jsonl").open()) if r.get("created") and r["src"]=="ci_jest_fail"}
    later=json.loads((data/"resume/expanded/cohort.json").read_text())
    protected={r["branch"] for r in later if r.get("day","")>="2026-10-01"}
    for file in ("forward-reserve.jsonl","fixup-states.jsonl","fresh-states.jsonl","random-recent.jsonl"):
        f=data/"night"/file
        if f.exists():
            protected.update(r["branch"] for r in map(json.loads,f.open()))
    historical={}
    for file in [*sorted(data.glob("exec_v2*jsonl")),*sorted(data.glob("resume/latest-*jsonl")),data/"resume/expanded/js6.jsonl"]:
        for r in map(json.loads,file.open()):
            sha=r.get("sha")
            state=states.get(sha,{})
            if not r.get("full") or not r.get("n_universe") or r["n_run"]!=r["n_universe"] or r["n_err"] or state.get("branch") in protected:
                continue
            if not state or state["created"]>="2026-10-01" or len(r.get("missing_module",[]))>.03*r["n_universe"]:
                continue
            fail=set(r["failed"])-set(r.get("missing_module",[]))
            if len(fail)>.08*r["n_universe"]:
                continue
            historical[sha]=dict(day=state["created"][:10],branch=state["branch"],sha=sha,
                confirmed=sorted(set(r["positives"])&fail),flaky=sorted(set(r.get("flaky",[]))&fail),
                preexisting=sorted(p for p in fail if r["base_status"].get(p)=="fail"),failed=sorted(fail))
    with gzip.open(out,"wt",compresslevel=5) as fp:
        for record in sorted(historical.values(),key=lambda x:x["day"]):
            fp.write(json.dumps(record)+"\n")
    print("history",len(historical),"changes",len({r["branch"] for r in historical.values()}),"distinct branches",flush=True)


def profile(repo, dataset, history, out, cases_name, coedit):
    history_rows=list(map(json.loads,gzip.open(history,"rt")))
    by_path=defaultdict(list)
    for r in history_rows:
        day=dt.date.fromisoformat(r["day"]).toordinal()
        for kind,name in enumerate(("confirmed","flaky","preexisting","failed")):
            for path in r[name]:
                by_path[path].append((day,r["branch"],kind))
    out.mkdir(exist_ok=True,parents=True)
    records=json.loads((dataset/cases_name).read_text())
    with subprocess.Popen(["git","-C",str(repo),"cat-file","--batch"],env=ENV,stdin=subprocess.PIPE,stdout=subprocess.PIPE) as pipe:
        @lru_cache(maxsize=40000)
        def static(oid):
            if not oid:
                return np.zeros(len(PATTERNS)+3)
            pipe.stdin.write(oid+b"\n")
            pipe.stdin.flush()
            info=pipe.stdout.readline().split()
            if len(info)!=3:
                raise ValueError(f"unavailable historical test blob {oid!r}")
            raw=pipe.stdout.read(int(info[2]))
            assert pipe.stdout.read(1)==b"\n"
            return np.log1p([len(raw),raw.count(b"\n"),len(set(raw.splitlines())),*(len(p.findall(raw)) for p in PATTERNS)])
        for c in sorted(records,key=lambda k:k["day"]):
            sha=c["sha"]
            dest=out/(sha+".npz")
            if dest.exists():
                continue
            end=dt.date.fromisoformat(c["day"]).toordinal()
            before=min(CUTOFF,end-2)
            with gzip.open(dataset/"inputs"/(sha+".json.gz"),"rt") as fp:
                paths=json.load(fp)["paths"]
            base_files={}
            heads=set(paths)
            for row in git(repo,"ls-tree","-rz",c["merge_base"]).split(b"\0"):
                if not row:
                    continue
                header,encoded=row.split(b"\t",1)
                name=encoded.decode("utf8","surrogateescape")
                if name in heads:
                    base_files[name]=header.split()[-1]
            x=np.zeros((len(paths),len(PATTERNS)+3+14),np.float32)
            for i,path in enumerate(paths):
                x[i,:len(PATTERNS)+3]=static(base_files.get(path))
                counts=[{} for _ in range(4)]
                for day,branch,kind in by_path[path]:
                    if day>=before or branch==c["branch"]:
                        continue
                    counts[kind][branch]=max(counts[kind].get(branch,0),day)
                h=[]
                for group in counts:
                    ages=[end-day for day in group.values()]
                    h += [np.log1p(len(group)),sum(math.exp(-age/30) for age in ages),1/(1+min(ages,default=10**8)/14)]
                h += [(len(counts[0])+.25)/(len(counts[3])+1),(len(counts[1])+.25)/(len(counts[3])+1)]
                x[i,len(PATTERNS)+3:]=h
            if coedit:
                with np.load(coedit/(sha+".npz")) as prior:
                    assert paths==prior["paths"].tolist()
                    x=np.column_stack((x,prior["x"]))
            assert np.isfinite(x).all()
            temp=dest.with_suffix(".tmp.npz")
            np.savez_compressed(temp,paths=paths,x=x)
            temp.replace(dest)
        pipe.stdin.close()


if __name__=="__main__":
    p=argparse.ArgumentParser()
    subs=p.add_subparsers(dest="action",required=True)
    prep=subs.add_parser("history")
    prep.add_argument("data",type=Path)
    prep.add_argument("out",type=Path)
    feat=subs.add_parser("features")
    for arg in ("repo","dataset","history","out"):
        feat.add_argument(arg,type=Path)
    feat.add_argument("--cases",default="cases.json")
    feat.add_argument("--coedit",type=Path)
    a=p.parse_args()
    if a.action=="history":
        build_history(a.data,a.out)
    else:
        profile(a.repo,a.dataset,a.history,a.out,a.cases,a.coedit)
