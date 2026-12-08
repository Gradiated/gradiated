"""Restrict a real archived CI head's candidate slate to verified positives and observed passes."""
import argparse
import gzip
import json
from pathlib import Path
import numpy as np


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    for name in ("source","pairs","out"):parser.add_argument(name,type=Path)
    a=parser.parse_args();dest=a.out/"corpus";dest.mkdir(exist_ok=True,parents=True)
    total=0;prs=set();pos=0;neg=0
    for p in sorted(a.pairs.glob("*.npz")):
        sha=p.stem
        with np.load(p) as data:
            paths=data["paths"].tolist();label=data["y"];pr=int(data["pr"])
            assert str(data["day"])<"2026-06-01" and pr not in prs
            assert np.any(label) and np.any(~label)
        with gzip.open(a.source/"corpus"/(sha+".json.gz"),"rt") as fp:r=json.load(fp)
        assert r["sha"]==sha and len(r["paths"])==len(r["document_ids"])
        lookup=dict(zip(r["paths"],r["document_ids"],strict=True))
        r["paths"]=paths;r["document_ids"]=[lookup[p] for p in paths];r["positive"]=[p for p,flag in zip(paths,label,strict=True) if flag]
        with gzip.open(dest/(sha+".json.gz"),"wt") as fp:json.dump(r,fp)
        total+=1;pos+=int(label.sum());neg+=int((~label).sum());prs.add(pr)
    assert total>=5
    e=a.out/"encoded";e.mkdir(exist_ok=True)
    link=e/"nomic"
    if not link.exists():link.symlink_to((a.source/"encoded/nomic").resolve(),target_is_directory=True)
    (a.out/"counts.json").write_text(json.dumps(dict(pre_june_prs=total,real_positive_files=pos,measured_passing_files=neg)))
    print(total,pos,neg,flush=True)


if __name__=="__main__":main()
