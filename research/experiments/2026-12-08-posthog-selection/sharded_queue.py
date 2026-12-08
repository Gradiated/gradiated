"""Prioritize blind full-suite inventories and skip known-absent target-only tests."""
import argparse
import gzip
import json
from pathlib import Path


def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("night",type=Path);parser.add_argument("queue",type=Path)
    args=parser.parse_args()
    args.queue.mkdir(exist_ok=True,parents=True)
    n=args.night;f=n/"fresh-v2"
    ids=set()
    for name in ("fresh-states","fresh-rollup","forward-reserve","random-recent","fresh-edit-full","repair-parents","october-check-states","repair-followon-parents"):
        path=n/(name+".jsonl")
        if path.exists(): ids.update(row["sha"] for row in map(json.loads,path.open()))
    targets={r["sha"]:r["sampled_tests"] for r in map(json.loads,(n/"fixup-states.jsonl").open())}
    todo=[]
    for src in (f/"inputs").glob("*.json.gz"):
        sha=src.name.split(".")[0]
        dest=f/"astra-shard"/(sha+".json")
        if dest.exists() or not (f/"astra"/dest.name).is_file(): continue
        if sha not in ids:
            with gzip.open(src,"rt") as fp: paths=set(json.load(fp)["paths"])
            if not paths.intersection(targets.get(sha,[])): continue
        todo.append((sha not in ids,sha,src))
    # The other queue traverses lexicographically ascending. Start at its opposite end.
    todo.sort(key=lambda t:(t[0],-int(t[1],16)))
    for old in args.queue.glob("*.json.gz"): old.unlink()
    if todo:
        src=todo[0][2]
        (args.queue/src.name).symlink_to(src.resolve())


if __name__=="__main__":
    main()
