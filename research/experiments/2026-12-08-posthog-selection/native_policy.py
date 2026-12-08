"""Reconstruct the native frontend CI policy on campaign-owned historical worktrees."""
import argparse
from concurrent.futures import ThreadPoolExecutor
import json
import os
from pathlib import Path
import subprocess
import time


def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("states",type=Path);parser.add_argument("out",type=Path)
    parser.add_argument("--workers",type=int,default=3)
    parser.add_argument("--prefix",default="tsel-native-policy",help="Campaign scratch worktree prefix")
    args=parser.parse_args()
    if not args.prefix.startswith("tsel-native-") or "/" in args.prefix: parser.error("Use a campaign worktree prefix")
    args.out.mkdir(exist_ok=True,parents=True)
    env=dict(PATH=str(Path.home()/"node/bin")+":"+os.environ["PATH"],HOME=str(Path.home()),CI="1",TZ="UTC",
             NODE_OPTIONS="--max-old-space-size=6144",GIT_TERMINAL_PROMPT="0")
    src=Path.home()/"ph"
    def run(argv,cwd,timeout):
        return subprocess.run(argv,cwd=cwd,env=env,capture_output=True,timeout=timeout,check=True).stdout
    rows=sorted(map(json.loads,args.states.open()),key=lambda r:(r["created"],r["sha"]))
    def worker(part):
        group=rows[part::args.workers]
        wt=Path.home()/(args.prefix+"-"+str(part))
        if not group:return
        if not (wt/".git").exists(): run(["git","worktree","add","--detach",str(wt),group[0]["sha"]],src,360)
        lock=None; wrapper=Path(__file__).with_name("native_select.cjs").resolve()
        for state in group:
            sha=state["sha"];dest=args.out/(sha+".json")
            if dest.exists(): continue
            start=time.monotonic()
            try:
                run(["git","checkout","-qf","--detach",sha],wt,300)
                locksha=run(["git","rev-parse","HEAD:pnpm-lock.yaml"],wt,30)
                if lock!=locksha:
                    run(["pnpm","install","--frozen-lockfile","--ignore-scripts","--prefer-offline"],wt,900)
                    lock=locksha
                files=run(["git","diff","--name-only","-z",state["base_tip"],sha],wt,60).decode().split("\0")
                changes=wt/".tsel-native-changed.json";changes.write_text(json.dumps([p for p in files if p]))
                output=wt/".tsel-native-out.json";output.unlink(missing_ok=True)
                run(["node",str(wrapper),str(wt),str(changes),str(output)],wt,200)
                row=json.loads(output.read_text())
                if (wt/".github/scripts/jest-select.js").is_file():
                    row["policy_blob"]=run(["git","rev-parse","HEAD:.github/scripts/jest-select.js"],wt,30).decode().strip()
                else: row["policy_blob"]="pre-classifier-related-tests"
            except (subprocess.SubprocessError,ValueError,OSError) as exc:
                row=dict(error=str(exc)[:240])
            row.update(sha=sha,seconds=round(time.monotonic()-start,3))
            temp=dest.with_suffix(".tmp");temp.write_text(json.dumps(row));temp.replace(dest)
            print(sha[:10],row.get("mode",row.get("error")),len(row.get("paths",[])),flush=True)
    with ThreadPoolExecutor(args.workers) as pool:list(pool.map(worker,range(args.workers)))


if __name__=="__main__":
    main()
