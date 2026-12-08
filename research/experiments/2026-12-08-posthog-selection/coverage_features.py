"""PR-time risk signals from an earlier mainline run of every available passing Jest suite."""
import argparse
from collections import Counter, defaultdict
from functools import lru_cache
import gzip
import json
import math
from pathlib import Path
import re
import subprocess

import numpy as np

from dependency import ENV, changed_symbols, git, tree

GENERIC = {"Object", "anonymous", "exports", "constructor", "get", "set", "value", "default",
           "main", "apply", "call", "render", "eval", "then"}


class Coverage:
    def __init__(self, path, sha, repo):
        inventory = json.loads((path / "inventory.json").read_text())
        if inventory["sha"] != sha:
            raise ValueError(f"snapshot identity mismatch in {path}")
        self.inventory = set(inventory["paths"])
        self.blobs = tree(repo, sha)
        self.sizes = {}
        self.modules = defaultdict(list)
        self.frequency = Counter()
        for file in sorted((path / "suites").glob("*.json.gz")):
            with gzip.open(file, "rt") as fp:
                record = json.load(fp)
            if not record["passed"] or not record["modules"]:
                continue
            suite = record["suite"]
            assert suite in self.inventory and suite not in self.sizes
            self.sizes[suite] = len(record["modules"])
            for module, called, total, names in record["modules"]:
                # Babel and V8 emit property-qualified or wrapper names for some methods.
                words = frozenset(w for name in names for w in re.findall(r"[A-Za-z_$][\w$]{2,}", name)
                                  if w not in GENERIC and not w.startswith("_"))
                self.modules[module].append((suite, called, total, words))
                self.frequency.update((module, w) for w in words)

    def features(self, repo, case, paths):
        code = [p for p in case["src"] if p in self.modules]
        symbols = changed_symbols(repo, case["merge_base"], case["sha"], code)
        head_blobs = tree(repo, case["sha"])
        ids = {p:i for i,p in enumerate(paths)}
        x = np.zeros((len(paths), 16), dtype=np.float32)
        total = len(self.sizes)
        for suite, i in ids.items():
            x[i, 0] = suite in self.inventory
            if suite in self.sizes:
                x[i, 1:4] = (1, math.log1p(self.sizes[suite]), self.blobs.get(suite) == head_blobs.get(suite))
        for module in code:
            rows = self.modules[module]
            idf = math.log1p(total / (len(rows)+.5))
            for suite, called, declared, names in rows:
                i = ids.get(suite)
                if i is None:
                    continue
                use = called / max(1, declared)
                match = names & symbols[module]
                rarity = [math.log1p(total/(self.frequency[module,w]+.5)) for w in match]
                x[i, 4] += 1
                x[i, 5] += idf
                x[i, 6] = max(x[i, 6], idf)
                x[i, 7] = max(x[i, 7], idf * use)
                x[i, 8] += idf * math.log1p(called)
                x[i, 9] += bool(match)
                x[i,10] += len(match)
                x[i,11] += sum(rarity)
                x[i,12] = max(x[i,12], max(rarity, default=0))
                x[i,13] = max(x[i,13], len(match)/max(1,len(names)))
        x[:,14] = x[:,4] / max(1,len(code))
        x[:,15] = x[:,5] / np.sqrt(1+x[:,2])
        return x


def ancestor_lookup(repo, snapshots):
    stamps = {name:int(git(repo, "show", "-s", "--format=%ct", sha)) for name,sha in snapshots.items()}
    snapshot_order = sorted(stamps, key=lambda n: stamps[n], reverse=True)
    @lru_cache(maxsize=1024)
    def prior(base):
        epoch = int(git(repo, "show", "-s", "--format=%ct", base))
        for name in snapshot_order:
            if stamps[name] > epoch:
                continue
            check = subprocess.run(["git","-C",str(repo),"merge-base","--is-ancestor",snapshots[name],base], env=ENV)
            if check.returncode == 0:
                return name
            if check.returncode != 1:
                raise RuntimeError(f"cannot verify ancestry for {base}")
        return None
    return prior


def run_features(factory=Coverage, width=16):
    parser = argparse.ArgumentParser()
    parser.add_argument("repo", type=Path)
    parser.add_argument("dataset", type=Path)
    parser.add_argument("coverage", type=Path)
    parser.add_argument("out", type=Path)
    parser.add_argument("--cases", default="cases.json")
    parser.add_argument("--snapshots", type=Path, default=Path(__file__).with_name("coverage_snapshots.json"))
    args = parser.parse_args()
    args.out.mkdir(exist_ok=True, parents=True)
    snapshots = json.loads(args.snapshots.read_text())
    prior = ancestor_lookup(args.repo, snapshots)
    @lru_cache(maxsize=1)
    def load(name):
        return factory(args.coverage / name, snapshots[name], args.repo)
    records = sorted(json.loads((args.dataset/args.cases).read_text()), key=lambda c: c.get("day",""))
    for case in records:
        sha = case["sha"]
        dest = args.out / (sha + ".npz")
        if dest.exists():
            continue
        name = prior(case["merge_base"])
        with gzip.open(args.dataset/"inputs"/(sha+".json.gz"),"rt") as fp:
            paths = json.load(fp)["paths"]
        x = load(name).features(args.repo,case,paths) if name else np.zeros((len(paths),width), dtype=np.float32)
        assert np.isfinite(x).all()
        temp = dest.with_suffix(".tmp.npz")
        np.savez_compressed(temp, x=x, paths=paths, snapshot=name or "")
        temp.replace(dest)
        print(sha[:10],name,len(paths),int(x[:,1].sum()),int((x[:,4]>0).sum()),flush=True)


if __name__ == "__main__":
    run_features()
