"""Replay recent public PostHog changes on a disposable, credential-free dev machine."""
import argparse
from concurrent.futures import ThreadPoolExecutor
import json
import os
from pathlib import Path
import queue
import re
import signal
import subprocess
import time

parser = argparse.ArgumentParser()
parser.add_argument("states", type=Path)
parser.add_argument("out", type=Path)
parser.add_argument("--worktrees", type=int, default=3)
parser.add_argument("--sampled-only", action="store_true")
parser.add_argument("--status-audit",action="store_true",help="Keep runner details for head suites without conclusive assertions")
parser.add_argument("--worktree-root",type=Path,default=Path.home())
parser.add_argument("--offset", type=int, default=0)
parser.add_argument("--jest-workers", type=int, default=6)
args = parser.parse_args()
args.out.mkdir(parents=True, exist_ok=True)
home = Path.home()
repo = home / "ph"
env = dict(PATH=f"{home}/node/bin:" + os.environ["PATH"], HOME=str(home), CI="1",
           TZ="UTC", LANG="C.UTF-8", NODE_OPTIONS="--max-old-space-size=6144", GIT_TERMINAL_PROMPT="0")
suite = re.compile(r"\.(?:spec|test)\.[jt]sx?$")
missing = re.compile(r"Cannot find module|Could not locate module|Cannot find package")
def run(argv, cwd, timeout):
    with subprocess.Popen(argv, cwd=cwd, env=env, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                          start_new_session=True) as p:
        try:
            stdout, stderr = p.communicate(timeout=timeout)
        except subprocess.TimeoutExpired:
            os.killpg(p.pid, signal.SIGKILL)
            p.communicate()
            raise
        if p.returncode:
            raise RuntimeError(f"{argv[0]} {argv[1]} exited {p.returncode}: {stderr[-200:].decode(errors='replace')}")
        return stdout
def git(*args):
    return run(["git", "-C", str(repo), *args], repo, 240)
def ensure(sha):
    assert re.fullmatch("[0-9a-f]{40}", sha)
    try:
        git("cat-file", "-e", sha+"^{commit}")
    except RuntimeError:
        git("fetch", "--no-tags", "--no-write-fetch-head", "origin", sha)
def prepare(wt,sha,cache):
    run(["git","checkout","-q","--detach","-f",sha],wt,300)
    # wt0..wt9 are campaign-owned scratch trees, with reusable dependency installations.
    run(["git","clean","-qfdx","-e","node_modules","-e","**/node_modules"],wt,300)
    lock = run(["git","rev-parse","HEAD:pnpm-lock.yaml"],wt,30)
    if cache.get("lock") != lock:
        run(["pnpm","install","--frozen-lockfile","--prefer-offline","--ignore-scripts"],wt,1200)
        cache["lock"]=lock
    run(["pnpm","run","build:products"],wt/"frontend",600)
def jest(wt,files,tag,audit=None):
    statuses={}
    for i in range(0,len(files),200):
        batch=files[i:i+200]
        output=wt/f".tsel-{tag}-{i}.json"
        output.unlink(missing_ok=True)
        try:
            run(["pnpm","exec","jest","--ci","--forceExit","--json","--outputFile",str(output),
                 "-w",str(args.jest_workers),"--runTestsByPath",*["../"+p for p in batch]],wt/"frontend",1800)
        except RuntimeError:
            if not output.is_file():
                raise
        report=json.loads(output.read_text())
        for test in report["testResults"]:
            path=Path(test["name"]).relative_to(wt).as_posix()
            if path not in batch or path in statuses:
                raise ValueError(f"unlisted or duplicated suite {path}")
            if missing.search(test.get("message") or ""):
                status="missing_module"
            elif test["status"]=="passed" and any(a["status"]=="passed" for a in test["assertionResults"]):
                status="pass"
            elif test["status"]=="failed" and any(a["status"]=="failed" for a in test["assertionResults"]):
                status="fail"
            else:
                status="other"
            if audit is not None and status in ("other","missing_module"):
                verdicts=[a["status"] for a in test["assertionResults"]]
                if status=="missing_module":kind="missing_module"
                elif verdicts and all(v in ("pending","todo","skipped","disabled") for v in verdicts) and not test.get("message"):
                    kind="declared_skipped_assertions"
                elif test["status"] in ("pending","skipped","disabled") and not verdicts and not test.get("message"):
                    kind="runner_skipped_without_assertions"
                else:kind="other"
                audit[path]=dict(kind=kind,suite_status=test["status"],assertion_status_counts={v:verdicts.count(v) for v in sorted(set(verdicts))})
            statuses[path]=status
        if set(batch)-statuses.keys():
            raise ValueError("incomplete Jest JSON")
    return statuses
def store(path,value):
    tmp=path.with_suffix(".tmp")
    tmp.write_text(json.dumps(value))
    tmp.replace(path)
def replay(wt,state,cache):
    sha=state["sha"]
    ensure(sha)
    ensure(state["base_tip"])
    base=git("merge-base",state["base_tip"],sha).decode().strip()
    if base==sha or not re.fullmatch("[0-9a-f]{40}",base):
        raise ValueError("empty or ambiguous change")
    changed={s.decode() for s in git("diff","--name-only","-z","--no-renames",base,sha).split(b"\0") if s}
    prepare(wt,sha,cache)
    listed=run(["pnpm","exec","jest","--listTests","--maxWorkers=2"],wt/"frontend",600).decode().splitlines()
    paths=sorted({Path(p).relative_to(wt).as_posix() for p in listed if p.startswith(str(wt)+"/") and suite.search(p)})
    if len(paths)<100:
        raise ValueError("unusable Jest inventory")
    store(args.out/f"{sha}.inventory.json",dict(sha=sha,base=base,changed=sorted(changed),paths=paths))
    run_paths=[p for p in paths if p in state["sampled_tests"]] if args.sampled_only else paths
    if not run_paths:
        raise ValueError("sampled tests absent from historical inventory")
    detail={} if args.status_audit else None
    first=jest(wt,run_paths,"head",detail)
    failed=[p for p,v in first.items() if v=="fail" and p not in changed]
    again=jest(wt,failed,"repeat")
    stable=[p for p,v in again.items() if v=="fail"]
    controls={}
    if stable:
        prepare(wt,base,cache)
        controls=jest(wt,stable,"base")
    return dict(n=len(paths),tested=len(first),full=not args.sampled_only,n_other=sum(v in ("other","missing_module") for v in first.values()),
                failed=failed,stable=stable,positive=[p for p in stable if controls[p]=="pass"],
                base=base,base_status=controls,**({"inconclusive_detail":detail} if detail is not None else {}))
states=queue.Queue()
for r in map(json.loads,args.states.open()):
    if not (args.out/f"{r['sha']}.result.json").exists():
        states.put(r)
def worker(index):
    wt=args.worktree_root/f"wt{index+args.offset}"
    assert (wt/".git").exists()
    cache={}
    while True:
        try:
            r=states.get_nowait()
        except queue.Empty:
            return
        started=time.monotonic()
        try:
            result=replay(wt,r,cache)
        except Exception as exc:
            result={"error":str(exc)[:350]}
        path=args.out/f"{r['sha']}.result.json"
        store(path,dict(**r,**result,seconds=round(time.monotonic()-started)))
        print(r["sha"][:10],"error" if "error" in result else "completed",flush=True)
with ThreadPoolExecutor(args.worktrees) as pool:
    list(pool.map(worker,range(args.worktrees)))
