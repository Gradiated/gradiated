"""Resolve a contemporary merge base for each registered CI head using public Git objects."""
import argparse
from concurrent.futures import ThreadPoolExecutor
import json
import os
from pathlib import Path
import subprocess


def main():
    parser=argparse.ArgumentParser()
    for arg in ("repo","frame","out"):parser.add_argument(arg,type=Path)
    a=parser.parse_args();rows=list(map(json.loads,a.frame.open()))
    env=dict(os.environ,GIT_NO_LAZY_FETCH="1",GIT_TERMINAL_PROMPT="0")
    def git(*args):
        return subprocess.check_output(["git","-C",str(a.repo),*args],env=env,text=True,stderr=subprocess.DEVNULL,timeout=140).strip()
    def resolve(r):
        tip=git("rev-list","--first-parent","-1","--before="+r["created"],"origin/master")
        dest=a.out.parent/"bases"/(r["sha"]+".json")
        if dest.exists():base=json.loads(dest.read_text())
        else:
            try:base=git("merge-base",tip,r["sha"])
            except subprocess.CalledProcessError:
                q=subprocess.run(["gh","api","repos/PostHog/posthog/compare/"+tip+"..."+r["sha"]+"?per_page=1",
                             "--jq",".merge_base_commit.sha"],capture_output=True,timeout=75)
                base=q.stdout.decode().strip() if q.returncode==0 else None
            if base:dest.write_text(json.dumps(base))
        if base and base!=r["sha"] and len(base)==40:
            return dict(r,base=base,asof_main=tip)
    (a.out.parent/"bases").mkdir(exist_ok=True)
    with ThreadPoolExecutor(5) as pool:admitted=[r for r in pool.map(resolve,rows) if r]
    a.out.write_text("".join(json.dumps(r)+"\n" for r in admitted))
    print("resolved historical bases",len(admitted),"/",len(rows),flush=True)


if __name__=="__main__":main()
