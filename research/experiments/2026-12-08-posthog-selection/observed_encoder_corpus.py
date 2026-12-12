"""Create source-only retrieval examples from a frozen set of strictly observed inverse-fix pairs."""
import argparse
import json
from pathlib import Path

import numpy as np
from dense_corpus import blobs
from dependency import git


def main():
    parser = argparse.ArgumentParser()
    for arg in ("repo","features","pairs","out"):
        parser.add_argument(arg,type=Path)
    args=parser.parse_args()
    args.out.mkdir(exist_ok=True,parents=True)
    records={r["sha"]:r for r in json.loads((args.features/"measured.json").read_text())}
    rows=[]
    needed=set()
    for p in sorted(args.pairs.glob("*.npz")):
        r=records[p.stem]
        with np.load(p) as pair:
            assert r["day"]<"2026-09-01" and r["pr"]==int(pair["pr"]) and pair["y"].any() and (~pair["y"]).any()
            paths=pair["paths"].tolist()
            positives=pair["paths"][pair["y"]].tolist()
        sha=r["sha"];base=r["merge_base"]
        assert git(args.repo,"rev-parse",sha+"^1").decode().strip()==base
        assert set(positives)==set(r["gold"])
        docs=blobs(args.repo,base,set(paths))
        assert set(docs)==set(paths) and set(paths).isdisjoint(r["src"])
        needed.update(docs.values())
        needed.update(blobs(args.repo,sha,set(r["src"])).values());needed.update(blobs(args.repo,base,set(r["src"])).values())
        rows.append(dict(sha=sha,base=base,pr=r["pr"],src=r["src"],positive=positives,documents={p:docs[p] for p in paths}))
    assert len(rows)==len({r["pr"] for r in rows}) and rows
    (args.out/"planned.json").write_text(json.dumps(rows))
    (args.out/"needed.json").write_text(json.dumps(sorted(needed)))
    print("Inverse training changes",len(rows),"observed test pairs",sum(len(r["documents"]) for r in rows),flush=True)


if __name__=="__main__":
    main()
