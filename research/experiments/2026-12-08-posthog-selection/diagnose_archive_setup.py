"""Reproduce residual archive setup failures and report the failing import or test setup stage."""
import argparse
import collections
import json
import os
from pathlib import Path
import re
import subprocess


def main():
    parser=argparse.ArgumentParser(description=__doc__);parser.add_argument("cases",type=Path);parser.add_argument("worktree",type=Path);parser.add_argument("out",type=Path)
    a=parser.parse_args();rows=json.loads(a.cases.read_bytes());result=[]
    env=dict(PATH=str(Path.home()/"node/bin")+":"+os.environ["PATH"],HOME=str(Path.home()),CI="1",TZ="UTC",
             NODE_OPTIONS="--max-old-space-size=6144",PARCEL_WORKERS="2",RAYON_NUM_THREADS="2",GIT_TERMINAL_PROMPT="0",LANG="C.UTF-8")
    def run(argv,cwd,timeout,check=True):
        return subprocess.run(argv,cwd=cwd,env=env,timeout=timeout,check=check,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
    for row in rows:
        wt=a.worktree
        try:
            run(["git","checkout","-qf","--detach",row["sha"]],wt,180)
            run(["git","clean","-qfdx","-e","node_modules","-e","**/node_modules"],wt,180)
            run(["pnpm","install","--frozen-lockfile","--prefer-offline","--ignore-scripts"],wt,600)
            run(["pnpm","run","build:products"],wt/"frontend",300)
            if (wt/"common/hogvm/typescript/package.json").exists():run(["pnpm","--filter=@posthog/hogvm","run","build"],wt,360)
            target=wt/".tsel-residual.json"
            run(["pnpm","exec","jest","--forceExit","--ci","--json","--outputFile",str(target),"--maxWorkers=2",
                "--runTestsByPath",*["../"+p for p in row["paths"]]],wt/"frontend",550,False)
            for x in json.loads(target.read_bytes())["testResults"]:
                msg=(x.get("message") or "").splitlines()
                error=next((v.strip() for v in msg if re.search(r"Cannot find|Could not locate|Error:|SyntaxError|ReferenceError|TypeError",v)),"")
                result.append(dict(sha=row["sha"],file=Path(x["name"]).relative_to(wt).as_posix(),status=x["status"],
                                   assertions=len(x.get("assertionResults",[])),error=error[:250]))
        except (ValueError,OSError,subprocess.SubprocessError) as e:
            result.append(dict(sha=row["sha"],setup_error=str(e)[:180]))
        a.out.write_text(json.dumps(result,indent=2)+"\n")
    print(collections.Counter(r.get("error",r.get("setup_error","")) for r in result),flush=True)


if __name__=="__main__":main()
