"""Measure execution of actual native and learned selections on matched historical heads."""
import argparse
from concurrent.futures import ThreadPoolExecutor
import gzip
import json
import os
from pathlib import Path
import re
import signal
import subprocess
import tempfile
import time


def plan(data, benchmark, out, model_outputs=None):
    n=data/"night"
    brackets=[]
    for row in json.loads(benchmark.read_text())["rows"]:
        sha=row["sha"]
        native=json.loads((n/"native-sets"/(sha+".json")).read_text())
        model=json.loads(((model_outputs or n/"remote/cli/benchmark")/(sha+".json")).read_text())
        with gzip.open(data/"resume/allfiles/inputs"/(sha+".json.gz"),"rt") as fp: universe=set(json.load(fp)["paths"])
        assert len(universe)==row["inventory"]==model["inventory_files"] and "error" not in native
        actual=sorted(universe if native["mode"]=="full" else universe.intersection(native["paths"]))
        assert actual and model["selected_count"]==max(1,int(.01*len(universe)))
        assert len(set(model["files"]))==model["selected_count"] and set(model["files"])<=universe
        brackets.append(dict(sha=sha,inventory=len(universe),native=actual,model=model["files"],model_seconds=row["seconds"],
                             native_fraction=len(actual)/len(universe),native_mode=native["mode"]))
    brackets.sort(key=lambda c:(c["native_fraction"],c["sha"]))
    assert len(brackets)==10
    selected=[dict(brackets[i],position=i,first=("native" if pos%2 else "model")) for pos,i in enumerate((0,3,6,9))]
    out.write_text(json.dumps(selected))
    print([(r["sha"][:10],len(r["native"]),len(r["model"])) for r in selected])


def run(frame,repo,out,worktree_root=None):
    frame=json.loads(frame.read_text())
    out.mkdir(exist_ok=True,parents=True)
    env=dict(PATH=str(Path.home()/"node/bin")+":"+os.environ["PATH"],HOME=str(Path.home()),CI="1",TZ="UTC",
             NODE_OPTIONS="--max-old-space-size=6144",GIT_TERMINAL_PROMPT="0",LANG="C.UTF-8")
    def command(argv,cwd,timeout,require=True):
        with subprocess.Popen(list(map(str,argv)),cwd=cwd,env=env,stdout=subprocess.DEVNULL,stderr=subprocess.PIPE,start_new_session=True) as proc:
            try:_,error=proc.communicate(timeout=timeout)
            except subprocess.TimeoutExpired:
                os.killpg(proc.pid,signal.SIGKILL);proc.communicate();raise
            if require and proc.returncode:raise ValueError(f"{argv[0]} {argv[1]} exited {proc.returncode}: "+error[-200:].decode(errors="replace"))
            return proc.returncode
    def worker(part):
        worktree=(worktree_root or Path.home())/("tsel-timing-matched-"+str(part))
        worktree.parent.mkdir(parents=True,exist_ok=True)
        lock=None
        for c in frame[part::2]:
            sha=c["sha"]
            try:
                if not (worktree/".git").exists():command(["git","-C",repo,"worktree","add","--detach",worktree,sha],repo,300)
                else:command(["git","checkout","-qf","--detach",sha],worktree,300)
                command(["git","clean","-qfdx","-e","node_modules","-e","**/node_modules"],worktree,300)
                current=subprocess.check_output(["git","rev-parse","HEAD:pnpm-lock.yaml"],cwd=worktree,env=env,timeout=30)
                if lock!=current:
                    command(["pnpm","install","--frozen-lockfile","--prefer-offline","--ignore-scripts"],worktree,900)
                    lock=current
                command(["pnpm","run","build:products"],worktree/"frontend",400)
            except (subprocess.SubprocessError,OSError,ValueError) as e:
                (out/(sha+"-setup.json")).write_text(json.dumps(dict(sha=sha,error=str(e)[:250])))
                continue
            order=[c["first"],"native" if c["first"]=="model" else "model"]
            for method in order:
                dest=out/(sha+"-"+method+".json")
                if dest.exists():continue
                with tempfile.TemporaryDirectory(prefix="tsel-matched-",dir="/dev/shm") as scratch:
                    cache=Path(scratch)/"cache"
                    output=Path(scratch)/"result.json"
                    start=time.monotonic()
                    result=dict(sha=sha,method=method,run_order=order.index(method),requested=len(c[method]))
                    try:
                        rc=command(["pnpm","exec","jest","--ci","--forceExit","--maxWorkers=4","--json","--outputFile",output,
                                    "--cacheDirectory",cache,"--runTestsByPath",*["../"+p for p in c[method]]],worktree/"frontend",1500,False)
                        result["seconds"]=time.monotonic()-start
                        reports=json.loads(output.read_text())["testResults"]
                        paths={Path(v["name"]).relative_to(worktree).as_posix() for v in reports}
                        assert paths==set(c[method]) and len(reports)==len(paths)
                        def status(v):
                            if re.search(r"Cannot find module|Could not locate module|Cannot find package",v.get("message") or ""):return "other"
                            assertions=[a["status"] for a in v["assertionResults"]]
                            if "failed" in assertions:return "assertion_fail"
                            if "passed" in assertions and v["status"]=="passed":return "pass"
                            return "other"
                        statuses={Path(v["name"]).relative_to(worktree).as_posix():status(v) for v in reports}
                        result.update(exit_code=rc,passed=sum(s=="pass" for s in statuses.values()),
                                      other=sum(s=="other" for s in statuses.values()),failed=[p for p,s in statuses.items() if s=="assertion_fail"])
                    except (subprocess.SubprocessError,AssertionError,OSError,ValueError) as e:
                        result.update(seconds=time.monotonic()-start,error=type(e).__name__+": "+str(e)[:160])
                    temp=dest.with_suffix(".tmp");temp.write_text(json.dumps(result));temp.replace(dest)
                    print(sha[:10],method,result["requested"],round(result["seconds"]),result.get("error",""),flush=True)
    with ThreadPoolExecutor(2) as pool:list(pool.map(worker,range(2)))


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    args=parser.add_subparsers(dest="action",required=True)
    p=args.add_parser("plan")
    for x in ("data","benchmark","out"):p.add_argument(x,type=Path)
    p.add_argument("--model-outputs",type=Path)
    p=args.add_parser("run")
    for x in ("frame","repo","out"):p.add_argument(x,type=Path)
    p.add_argument("--scratch",type=Path)
    a=parser.parse_args()
    if a.action=="plan":plan(a.data,a.benchmark,a.out,a.model_outputs)
    else:run(a.frame,a.repo,a.out,a.scratch)


if __name__=="__main__":
    main()
