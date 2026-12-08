"""Run strict targeted assertion checks in archive-only Git worktrees with the historical dependency lock."""
import argparse
from concurrent.futures import ThreadPoolExecutor
import json
import os
from pathlib import Path
import re
import signal
import subprocess
import time


def main():
    p=argparse.ArgumentParser()
    for arg in ("repo","frame","out","worktrees"):p.add_argument(arg,type=Path)
    p.add_argument("--workers",type=int,default=3)
    p.add_argument("--retry-inconclusive",type=Path,help="Previous result directory. Rebuild historical hogvm and retry inconclusive observations only.")
    p.add_argument("--build-hogvm",action="store_true",help="Run the historical repository-local HogVM build before Jest")
    p.add_argument("--build-quill",action="store_true",help="Build the local Quill workspace and its dependencies")
    a=p.parse_args();a.out.mkdir(exist_ok=True,parents=True);a.worktrees.mkdir(exist_ok=True,parents=True)
    env=dict(PATH=str(Path.home()/"node/bin")+":"+os.environ["PATH"],HOME=str(Path.home()),CI="1",TZ="UTC",
             NODE_OPTIONS="--max-old-space-size=6144",GIT_TERMINAL_PROMPT="0",LANG="C.UTF-8",PARCEL_WORKERS="2",RAYON_NUM_THREADS="2")
    rows=list(map(json.loads,a.frame.open()))
    def run(args,cwd,timeout,check=True):
        with subprocess.Popen(list(map(str,args)),cwd=cwd,env=env,stdout=subprocess.PIPE,stderr=subprocess.PIPE,start_new_session=True) as proc:
            try:out,err=proc.communicate(timeout=timeout)
            except subprocess.TimeoutExpired:
                os.killpg(proc.pid,signal.SIGKILL);proc.communicate();raise
            if check and proc.returncode:raise ValueError(f"{args[0]} {args[1]} exited {proc.returncode}: "+err[-180:].decode(errors="replace"))
            return out
    def tests(wt,paths):
        if not paths:return {}
        dest=wt/".tsel-archive-assertions.json";dest.unlink(missing_ok=True)
        run(["pnpm","exec","jest","--ci","--forceExit","--json","--outputFile",dest,"-w","3","--runTestsByPath",
             *["../"+p for p in paths]],wt/"frontend",800,False)
        if not dest.is_file():raise ValueError("Jest did not return per-test results")
        records={}
        for result in json.loads(dest.read_text())["testResults"]:
            suite=Path(result["name"]).relative_to(wt).as_posix()
            assert suite in paths and suite not in records
            assertions=result.get("assertionResults",[])
            if re.search(r"Cannot find module|Could not locate module|Cannot find package",result.get("message") or ""):status="other"
            elif result["status"]=="passed" and any(v["status"]=="passed" for v in assertions):status="pass"
            elif any(v["status"]=="failed" for v in assertions):status="fail"
            else:status="other"
            records[suite]=status
        if set(records)!=set(paths):raise ValueError("missing per-suite observations")
        return records
    def worker(part):
        wt=a.worktrees/str(part);queue=rows[part::a.workers];lock=None
        def prepare(sha):
            nonlocal lock
            if not (wt/".git").exists():run(["git","-C",a.repo,"worktree","add","--detach",wt,sha],a.repo,300)
            else:run(["git","checkout","-qf","--detach",sha],wt,300)
            run(["git","clean","-qfdx","-e","node_modules","-e","**/node_modules"],wt,300)
            pin=run(["git","rev-parse","HEAD:pnpm-lock.yaml"],wt,30)
            if pin!=lock:
                run(["pnpm","install","--frozen-lockfile","--prefer-offline","--ignore-scripts"],wt,900);lock=pin
            run(["pnpm","run","build:products"],wt/"frontend",400)
            if (a.retry_inconclusive or a.build_hogvm) and (wt/"common/hogvm/typescript/package.json").is_file():
                run(["pnpm","--filter=@posthog/hogvm","run","build"],wt,360)
            if a.build_quill and (wt/"packages/quill/packages/quill/package.json").is_file():
                run(["pnpm","--filter=@posthog/quill...","run","build"],wt,480)
        for c in queue:
            s=c["sha"];dest=a.out/(s+".json")
            if dest.exists():continue
            t=time.monotonic();result={}
            candidates=c["sampled_tests"]
            if a.retry_inconclusive:
                original=a.retry_inconclusive/(s+".json")
                if not original.is_file():continue
                previous=json.loads(original.read_bytes())
                assert previous["sha"]==s
                if "error" not in previous:
                    candidates=[p for p,v in previous["first"].items() if v=="other"]
            try:
                if candidates:prepare(s)
                changed=set(run(["git","diff","--name-only","--no-renames","-z",c["merge_base"],s],wt,90).decode().split("\0")) if candidates else set()
                samples=[p for p in candidates if p not in changed]
                first=tests(wt,samples);failed=[p for p,v in first.items() if v=="fail"]
                second=tests(wt,failed);stable=[p for p in failed if second[p]=="fail"]
                if stable:prepare(c["merge_base"])
                base=tests(wt,stable)
                result=dict(first=first,second=second,base_status=base,positive=[p for p in stable if base[p]=="pass"],
                            passed=[p for p in first if first[p]=="pass"])
            except (OSError,ValueError,AssertionError,subprocess.TimeoutExpired) as e:
                result=dict(error=str(e)[:300])
            result.update(sha=s,pr=c["pr"],branch=c["branch"],day=c["day"],seconds=round(time.monotonic()-t,2))
            tmp=dest.with_suffix(".tmp");tmp.write_text(json.dumps(result));tmp.replace(dest)
            print(s[:10],len(result.get("positive",[])),result.get("error",""),flush=True)
    with ThreadPoolExecutor(a.workers) as pool:list(pool.map(worker,range(a.workers)))


if __name__=="__main__":main()
