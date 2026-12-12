"""Enumerate tests with historical source checkouts and reconstruct additional CI shard bags."""
import argparse
from collections import Counter
import concurrent.futures
import json
import os
from pathlib import Path
import re
import subprocess

from shard_supervision import assign,definition


def main():
    parser=argparse.ArgumentParser()
    for arg in ("frame","work","objects","deps"):parser.add_argument(arg,type=Path)
    parser.add_argument("--workers",type=int,default=3)
    a=parser.parse_args();rows=list(map(json.loads,a.frame.open()));out=a.work;repo=a.objects
    output=out/"enumerations";output.mkdir(exist_ok=True,parents=True)
    env=dict(os.environ,GIT_NO_LAZY_FETCH="1",GIT_TERMINAL_PROMPT="0",TZ="UTC",CI="1",PATH=str(Path.home()/"node/bin")+":"+os.environ["PATH"])
    def run(argv,**opts):
        return subprocess.check_output(list(map(str,argv)),stderr=subprocess.PIPE,env=env,timeout=opts.pop("timeout",180),**opts)
    def git(*args):return run(["git","-C",repo,*args])
    def fetch(shas):
        want=[]
        for s in shas:
            # Fetch the complete shallow snapshot even when only partial objects exist in the alternate.
            if not (out/"packs"/s).exists():want.append(s)
        if not want:return
        try:
            run(["git","-C",repo,"-c","gc.auto=0","fetch","--quiet","--depth=1","--no-tags","--no-write-fetch-head",
                 "--no-auto-maintenance","https://github.com/PostHog/posthog.git",*want],timeout=300)
            for s in want:(out/"packs"/s).touch()
        except (subprocess.CalledProcessError,subprocess.TimeoutExpired):
            if len(want)>1:
                cut=len(want)//2;fetch(want[:cut]);fetch(want[cut:])
    (out/"packs").mkdir(exist_ok=True)
    if not repo.exists():
        run(["git","init","--bare",repo])
    installed=json.loads((a.deps/"frontend/node_modules/jest/package.json").read_text())["version"]
    def worker(part,batch):
        wt=repo.parent/("tsel-archived-shard-wt-"+str(part))
        for r in batch:
            sha=r["sha"];dest=output/(sha+".json")
            if dest.exists():continue
            record=dict(sha=sha,pr=r["pr"],branch=r["branch"],run=r["run"],day=r["created"][:10],merge_base=r["base"])
            try:
                if not all((out/"packs"/s).exists() for s in (sha,r["base"])):raise ValueError("unavailable_git_snapshot")
                spec=definition(repo,sha)
                if not spec or spec[0]!=r["shard_count"]:raise ValueError("unsupported_ci_command")
                if not (wt/".git").exists():run(["git","-C",repo,"worktree","add","--detach",wt,sha],timeout=300)
                else:run(["git","-C",wt,"checkout","-qf","--detach",sha],timeout=300)
                for name in ("node_modules","frontend/node_modules"):
                    link=wt/name
                    if not link.exists():link.symlink_to(a.deps/name)
                lock=(wt/"pnpm-lock.yaml").read_text()
                importer=re.search(r"^  frontend:\s*\n(.*?)(?=^  \S|^\S|\Z)",lock,re.S|re.M)
                version=re.search(r"^      jest:\s*\n        specifier: [^\n]+\n        version: ([\d.]+)",importer[1],re.M) if importer else None
                if not version or version[1]!=installed:raise ValueError("historical_jest_version_unmatched")
                listing=run([Path.home()/"node/bin/node",a.deps/"frontend/node_modules/jest/bin/jest.js","--listTests","--json","--maxWorkers=1"],
                            cwd=wt/"frontend",timeout=180)
                paths=sorted({Path(p).relative_to(wt).as_posix() for p in json.loads(listing) if re.search(r"\.(?:test|spec)\.[jt]sx?$",p)})
                paths=[p for p in paths if spec[1].search(p)]
                if len(paths)<100:raise ValueError("incomplete_jest_inventory")
                changed=git("diff","--name-only","--no-renames","-z",r["base"],sha).decode(errors="surrogateescape").split("\0")
                src=sorted(p for p in changed if p and not re.search(r"\.(?:test|spec)\.[jt]sx?$",p))
                if not 1<=len(src)<=180:raise ValueError("source_width_outside_range")
                labels=assign(paths,r["shard_count"])
                record.update(paths=paths,src=src,shard_count=r["shard_count"],failed=r["failed"],assigned=[labels[p] for p in paths])
            except (OSError,ValueError,subprocess.CalledProcessError,subprocess.TimeoutExpired) as e:
                if isinstance(e,subprocess.CalledProcessError):
                    record["error"]="command_failed";record["detail"]=(e.stderr or b"")[-400:].decode(errors="replace")
                else:record["error"]=str(e)[:150]
            tmp=dest.with_suffix(".tmp");tmp.write_text(json.dumps(record));tmp.replace(dest)
    for start in range(0,len(rows),12):
        batch=rows[start:start+12]
        fetch(list(dict.fromkeys(s for r in batch for s in (r["sha"],r["base"]))))
        with concurrent.futures.ThreadPoolExecutor(a.workers) as pool:
            list(pool.map(lambda i:worker(i,batch[i::a.workers]),range(a.workers)))
        done=list(output.glob("*.json"));print("archive attempted",len(done),"available",sum("paths" in json.loads(p.read_text()) for p in done),flush=True)
    accepted=[];universes=[];shards={};counts=Counter()
    for p in sorted(output.glob("*.json")):
        r=json.loads(p.read_text())
        if "paths" not in r:counts[r["error"]]+=1;continue
        sha=r["sha"];paths=r.pop("paths")
        shards[sha]={k:r.pop(k) for k in ("assigned","failed","shard_count","run")}
        shards[sha]["inventory_origin"]="jest_enumerated_at_exact_historical_source"
        universes.append(dict(sha=sha,paths=paths));accepted.append(dict(r,gold=[],n_universe_run=len(paths)))
    (out/"cases.json").write_text(json.dumps(accepted))
    (out/"inventories.jsonl").write_text("".join(json.dumps(x)+"\n" for x in universes))
    (out/"shards.json").write_text(json.dumps(shards))
    (out/"reconstruction.json").write_text(json.dumps(dict(submitted=len(rows),enumerated=len(accepted),omitted=counts),indent=2))


if __name__=="__main__":main()
