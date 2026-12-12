"""Pack strictly pre-training co-edits and existing branch-held-out replay inventories."""
import argparse
import gzip
import json
from pathlib import Path
from weak_dense_corpus import historical_prs


def main():
    parser=argparse.ArgumentParser(description=__doc__);parser.add_argument("data",type=Path);parser.add_argument("out",type=Path)
    a=parser.parse_args();d=a.data;n=d/"night";a.out.mkdir(parents=True,exist_ok=True)
    blocked=historical_prs(n)
    with gzip.open(n/"coedit-history.jsonl.gz","rt") as fp:
        pool=[dict(src=r["src"],tests=r["tests"],pr=r["pr"],ts=r["ts"]) for r in map(json.loads,fp)
              if r["ts"]<1780272000 and r["pr"] and r["pr"] not in blocked and r["src"] and r["tests"]]
    pool.sort(key=lambda r:r["ts"])
    def store(name,obj):
        with gzip.open(a.out/(name+".json.gz"),"wt",compresslevel=2) as fp:json.dump(obj,fp)
    store("coedits",pool)
    for name in ("full","temporal"):
        base=d if name=="full" else n/"temporal";stage=base/"night"
        folds=json.loads((stage/"choice/folds.json").read_bytes());records=[]
        with gzip.open(n/"hard-queries"/(name+".json.gz"),"rt") as fp:neg=json.load(fp)
        for group,source in (("train",stage/"mining"),("dev",base/"resume/qwen-ft/dev"),("retro",base/"resume/allfiles")):
            for c in json.loads((source/"cases.json").read_bytes()):
                s=c["sha"]
                with gzip.open(source/"inputs"/(s+".json.gz"),"rt") as fp:paths=json.load(fp)["paths"]
                records.append(dict(sha=s,phase=group,fold=folds.get(s,-1),src=c["src"],paths=paths,
                                    gold=c["gold"],hard=neg[s]["hard"] if group=="train" else []))
        store(name,records)
    print("weak",len(pool),"distinct PRs",len({r["pr"] for r in pool}),flush=True)


if __name__=="__main__":main()
