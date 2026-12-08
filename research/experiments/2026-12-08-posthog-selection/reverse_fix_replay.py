"""Revert real production fixes on isolated checkouts and observe unchanged test behavior."""
import argparse
from concurrent.futures import ThreadPoolExecutor
import json
import os
from pathlib import Path
import random
import re
import signal
import subprocess
import time


def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("states",type=Path);parser.add_argument("out",type=Path);parser.add_argument("--workers",type=int,default=4)
    parser.add_argument("--prefix",default="tsel-reverse-fix")
    parser.add_argument("--blind-inventory",type=Path)
    a=parser.parse_args();a.out.mkdir(exist_ok=True,parents=True)
    env=dict(PATH=str(Path.home()/"node/bin")+":"+os.environ["PATH"],HOME=str(Path.home()),CI="1",TZ="UTC",
             NODE_OPTIONS="--max-old-space-size=6144",GIT_TERMINAL_PROMPT="0")
    if a.blind_inventory:a.blind_inventory.mkdir(exist_ok=True,parents=True)
    if not re.fullmatch(r"tsel-[a-z-]+",a.prefix):parser.error("Use a campaign scratch worktree prefix")
    src=Path.home()/"ph";suite=re.compile(r"\.(?:test|spec)\.[jt]sx?$")
    def run(argv,cwd,timeout,check=True):
        with subprocess.Popen(argv,cwd=cwd,env=env,stdout=subprocess.PIPE,stderr=subprocess.PIPE,start_new_session=True) as p:
            try:out,err=p.communicate(timeout=timeout)
            except subprocess.TimeoutExpired:
                os.killpg(p.pid,signal.SIGKILL);p.communicate();raise
            if check and p.returncode:raise ValueError(f"{argv[0]} {argv[1]} exited {p.returncode}: {err[-180:].decode(errors='replace')}")
            return out
    def tests(wt,paths):
        if not paths:return {}
        dest=wt/".tsel-inverse-report.json";dest.unlink(missing_ok=True)
        run(["pnpm","exec","jest","--ci","--forceExit","--json","--outputFile",str(dest),"-w","3",
             "--runTestsByPath",*["../"+p for p in paths]],wt/"frontend",600,False)
        if not dest.is_file():raise ValueError("Jest did not return per-test results")
        rows={}
        for r in json.loads(dest.read_text())["testResults"]:
            path=Path(r["name"]).relative_to(wt).as_posix()
            assert path in paths and path not in rows
            assertions=r.get("assertionResults",[])
            if r["status"]=="passed" and any(v["status"]=="passed" for v in assertions):status="pass"
            elif any(v["status"]=="failed" for v in assertions):status="fail"
            else:status="other"
            rows[path]=status
        if set(rows)!=set(paths):raise ValueError("Some requested suites had no recorded result")
        return rows
    rows=sorted(map(json.loads,a.states.open()),key=lambda r:(r["day"],r["sha"]))
    def worker(part):
        group=rows[part::a.workers];wt=Path.home()/(a.prefix+"-"+str(part))
        if not group:return
        if not (wt/".git").exists():run(["git","worktree","add","--detach",str(wt),group[0]["sha"]],src,360)
        lock=None
        for c in group:
            sha=c["sha"];dest=a.out/(sha+".json")
            if dest.exists():continue
            start=time.monotonic()
            try:
                run(["git","checkout","-qf","--detach",sha],wt,300)
                locksha=run(["git","rev-parse","HEAD:pnpm-lock.yaml"],wt,30)
                if lock!=locksha:
                    run(["pnpm","install","--frozen-lockfile","--ignore-scripts","--prefer-offline"],wt,900)
                    lock=locksha
                run(["pnpm","run","build:products"],wt/"frontend",360)
                listed=run(["pnpm","exec","jest","--listTests","--maxWorkers=2"],wt/"frontend",240).decode().splitlines()
                inventory=sorted({Path(p).relative_to(wt).as_posix() for p in listed if p.startswith(str(wt)+"/") and suite.search(p)})
                assert len(inventory)>100
                if a.blind_inventory:
                    blind=a.blind_inventory/(sha+".json")
                    tmp=blind.with_suffix(".tmp");tmp.write_text(json.dumps(dict(fixed=sha,paths=inventory)));tmp.replace(blind)
                rng=random.Random(int(sha[:12],16))
                target=sorted(set(c["tests"])&set(inventory))
                if not target:raise ValueError("No co-edited test enumerated by Jest")
                pool=[p for p in inventory if p not in target];rng.shuffle(pool)
                def depth(p):return max(len(os.path.commonpath((p,q)).split("/")) for q in c["changed"]+target)
                pool.sort(key=depth,reverse=True);sample=target+pool[:3]+rng.sample(pool[3:],3)
                original=tests(wt,sample);passed=[p for p in sample if original[p]=="pass"]
                try:
                    run(["git","checkout",c["parent"],"--",*c["changed"]],wt,90)
                    touched=run(["git","diff","--cached","--name-only","--no-renames","-z"],wt,30).decode().split("\0")
                    assert set(filter(None,touched))==set(c["changed"])
                    first=tests(wt,passed);fail=[p for p in passed if first[p]=="fail"]
                    second=tests(wt,fail)
                finally:run(["git","restore","--source="+sha,"--staged","--worktree","--",*c["changed"]],wt,90)
                stable=[p for p in fail if second[p]=="fail"]
                controls=tests(wt,stable)
                run(["git","diff","--exit-code","HEAD","--",*c["changed"]],wt,30)
                positive=[p for p in stable if controls[p]=="pass"]
                row=dict(inventory=inventory,targets=target,original=original,first=first,second=second,restored=controls,
                         positive=positive,passed=[p for p,status in first.items() if status=="pass"])
            except (subprocess.SubprocessError,OSError,ValueError,AssertionError) as e:
                row=dict(error=str(e)[:250])
            row.update(**c,seconds=round(time.monotonic()-start,2))
            temp=dest.with_suffix(".tmp");temp.write_text(json.dumps(row));temp.replace(dest)
            if a.blind_inventory: print("completed",sha[:10],flush=True)
            else: print(sha[:10],len(row.get("positive",[])),row.get("error",""),flush=True)
    with ThreadPoolExecutor(a.workers) as pool:list(pool.map(worker,range(a.workers)))


if __name__=="__main__":main()
