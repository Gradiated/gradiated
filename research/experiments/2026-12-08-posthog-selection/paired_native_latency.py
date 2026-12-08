"""Time native classification and related-test resolution with the historical checkout already prepared."""
import argparse
from concurrent.futures import ThreadPoolExecutor
import json
import os
from pathlib import Path
import subprocess
import tempfile
import time


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    for name in ("frame","native","out"):parser.add_argument(name,type=Path)
    a=parser.parse_args();rows=json.loads(a.frame.read_bytes());states={r["sha"]:r for r in map(json.loads,(a.native/"states.jsonl").open())}
    a.out.mkdir(exist_ok=True,parents=True)
    env=dict(PATH=str(Path.home()/"node/bin")+":"+os.environ["PATH"],HOME=str(Path.home()),CI="1",TZ="UTC",
             NODE_OPTIONS="--max-old-space-size=6144",GIT_TERMINAL_PROMPT="0",LANG="C.UTF-8")
    wrapper=(a.native/"native_select.cjs").resolve()
    def worker(part):
        worktree=Path.home()/("tsel-timing-matched-"+str(part))
        assert (worktree/".git").exists()
        def run(argv,cwd=worktree,timeout=240):
            return subprocess.run(argv,cwd=cwd,env=env,check=True,timeout=timeout,capture_output=True).stdout
        for row in reversed(rows[part::2]):
            s=row["sha"];gt=json.loads((a.native/"results"/(s+".json")).read_bytes())
            assert row["native_mode"]==gt["mode"]=="selective"
            run(["git","checkout","-qf","--detach",s])
            run(["pnpm","install","--frozen-lockfile","--prefer-offline","--ignore-scripts"],timeout=900)
            run(["pnpm","run","build:products"],worktree/"frontend",400)
            with tempfile.TemporaryDirectory() as tmp:
                changed=Path(tmp)/"diff.json";output=Path(tmp)/"selection.json";timings=[]
                for _ in range(2):
                    start=time.monotonic()
                    paths=run(["git","diff","--name-only","-z",states[s]["base_tip"],s]).decode().split("\0")
                    changed.write_text(json.dumps(list(filter(None,paths))))
                    run(["node",str(wrapper),str(worktree),str(changed),str(output)])
                    elapsed=time.monotonic()-start
                    resp=json.loads(output.read_bytes())
                    assert resp["mode"]==gt["mode"] and resp["resolverError"] is None and set(resp["paths"])==set(gt["paths"])
                    timings.append(elapsed)
            (a.out/(s+".json")).write_text(json.dumps(dict(sha=s,seconds=timings,native_paths=len(gt["paths"]),mode=gt["mode"])))
    with ThreadPoolExecutor(2) as pool:list(pool.map(worker,range(2)))


if __name__=="__main__":main()
