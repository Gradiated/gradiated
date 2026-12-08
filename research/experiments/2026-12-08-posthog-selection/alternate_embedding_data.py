"""Rebind complete historical query/test indexes and raw scores to a strict training horizon."""
import argparse
import gzip
import json
from pathlib import Path


def link(target,source):
    if target.exists():
        assert target.resolve()==source.resolve()
    else:
        target.symlink_to(source.resolve(),target_is_directory=source.is_dir())


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("phase",choices=("setup","temporal"));parser.add_argument("root",type=Path);parser.add_argument("family")
    a=parser.parse_args();n=a.root.resolve();fam=a.family;origin=n/"dense";fit=n/"alternate-encoders"/fam
    base=fit/"full-data"
    source=origin if a.phase=="setup" else n/"temporal/dense";out=base if a.phase=="setup" else fit/"temporal-data"
    out.mkdir(exist_ok=True,parents=True)
    for k in ("train","dev","retro","folds.json","training-gold.json"):link(out/k,source/k)
    link(out/"models",origin/"models");link(out/"corpus.sqlite",origin/"corpus.sqlite")
    encoded=out/"encoded"/fam;rank=out/"rank"/fam;rank.mkdir(exist_ok=True,parents=True)
    if a.phase=="setup":
        (out/"encoded").mkdir(exist_ok=True)
        if fam=="qwen":
            link(encoded,origin/"encoded"/fam)
            link(rank/"raw",origin/"rank"/fam/"raw")
        else:encoded.mkdir(exist_ok=True)
        return
    encoded.mkdir(exist_ok=True,parents=True)
    for p in (base/"encoded"/fam).glob("test-*.npz"):link(encoded/p.name,p)
    for phase in ("train","dev","retro"):
        target_q=encoded/phase;target_raw=rank/"raw"/phase
        target_q.mkdir(exist_ok=True);target_raw.mkdir(exist_ok=True,parents=True)
        for record in (source/phase).glob("*.json.gz"):
            sha=record.name.split(".")[0]
            paths=[base/x/(sha+".json.gz") for x in ("train","dev","retro")]
            loc,=[p for p in paths if p.is_file()]
            actual=loc.parent.name
            for suffix,src,target in [(".npy",base/"encoded"/fam/actual,target_q),(".npz",base/"rank"/fam/"raw"/actual,target_raw)]:
                p=src/(sha+suffix);assert p.is_file(),p
                link(target/p.name,p)


if __name__=="__main__":main()
