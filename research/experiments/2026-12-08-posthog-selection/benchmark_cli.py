"""Run cold/warm cross-PR inference on a fixed, outcome-independent chronological sample."""
import argparse
import gzip
import json
import os
from pathlib import Path
import subprocess
import sys


def main():
    p=argparse.ArgumentParser()
    p.add_argument("plan",type=Path);p.add_argument("repo",type=Path);p.add_argument("weights",type=Path)
    p.add_argument("encoder",type=Path);p.add_argument("out",type=Path)
    p.add_argument("--model",default="portfolio")
    p.add_argument("--cache",type=Path)
    a=p.parse_args();a.out.mkdir(parents=True,exist_ok=True)
    with gzip.open(a.plan,"rt") as fp:cases=json.load(fp)
    for c in cases:
        out=a.out/(c["sha"]+".json")
        if out.exists(): continue
        paths=a.out/"inventory.json"; paths.write_text(json.dumps(c["paths"]))
        cmd=[sys.executable,str(Path(__file__).with_name("select_tests.py")),"--repo",a.repo,"--base",c["merge_base"],
             "--head",c["sha"],"--as-of",c["day"],"--branch",c["branch"],"--inventory",paths,
             "--model",a.model,"--encoder",a.encoder,"--artifacts",a.weights,"--cache",a.cache or a.out/"cache","--scores"]
        with (a.out/(c["sha"]+".log")).open("w") as log:
            result=subprocess.run(cmd,stdout=subprocess.PIPE,stderr=log,check=True,timeout=1800,env=os.environ)
        r=json.loads(result.stdout); assert r["sha"]==c["sha"] and len(r["ranking"])==len(c["paths"])
        t=out.with_suffix(".tmp");t.write_bytes(result.stdout);t.replace(out)
        print(c["sha"][:10],round(r["seconds"],1),r["selected_count"],flush=True)


if __name__=="__main__":main()
