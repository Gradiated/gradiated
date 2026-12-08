"""Generate label-blind training slates and exchange one frozen teacher for another."""
import argparse
import gzip
import json
from pathlib import Path
import zlib

import numpy as np
from graph_heuristic import score


def loadgz(path):
    with gzip.open(path, "rt") as fp:
        return json.load(fp)


def savegz(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    with gzip.open(path, "wt", compresslevel=2) as fp:
        json.dump(data, fp)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("mode", choices=("slates","teachers"))
    parser.add_argument("night", type=Path)
    args = parser.parse_args()
    n = args.night
    out = n / "semantic-teacher"
    if args.mode == "slates":
        sources = json.loads((n/"mining/cases.json").read_bytes())
        for c in sources:
            sha = c["sha"]
            x = loadgz(n/"mining/inputs"/(sha+".json.gz"))
            paths = x["paths"]
            with np.load(n/"dependencies"/(sha+".npz")) as graph:
                assert paths == graph["paths"].tolist()
                diffusion = score(graph["x"])["symbol_diffusion"]
            assert paths == loadgz(n/"dense/train"/(sha+".json.gz"))["paths"]
            with np.load(n/"remote/dense/rank/nomic/raw/train"/(sha+".npz")) as raw:
                semantic = raw["values"][:,2]
            rng = np.random.default_rng(zlib.crc32(sha.encode()))
            ties = rng.random(len(paths))
            shortlist = set(np.lexsort((ties, -semantic))[:64]) | set(np.lexsort((ties, -diffusion))[:64])
            controls = rng.choice(sorted(set(range(len(paths))) - shortlist), size=16, replace=False)
            ordered = sorted(shortlist.union(controls), key=lambda i:ties[i])
            savegz(out/"inputs"/(sha+".json.gz"), dict(sha=sha, query=x["query"], paths=[paths[i] for i in ordered],
                                                       docs=[x["docs"][i] for i in ordered], missing=x["missing"]))
            savegz(out/"control"/(sha+".json.gz"), dict(paths=[paths[i] for i in ordered], scores=[float(semantic[i]) for i in ordered]))
    else:
        for period in ("temporal","full"):
            hard = loadgz(n/"hard-queries"/(period+".json.gz"))
            for teacher in ("qwen","nomic"):
                result = {}
                for s, base in hard.items():
                    control = loadgz(out/"control"/(s+".json.gz"))
                    r = json.loads((out/"scores"/(s+".json")).read_bytes()) if teacher == "qwen" else control
                    assert r["paths"] == control["paths"] and len(r["scores"]) == len(set(r["paths"]))
                    ordered = sorted(zip(r["scores"],r["paths"],strict=True), key=lambda item:-item[0])
                    with np.load(n/"dependencies"/(s+".npz")) as g:
                        cap = max(1,len(g["paths"]) // 100)
                    result[s] = dict(base, teacher=[p for _,p in ordered], cut=cap)
                savegz(n/("teacher-"+teacher)/(period+".json.gz"), result)


if __name__ == "__main__":
    main()
