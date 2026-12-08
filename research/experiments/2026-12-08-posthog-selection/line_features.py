"""Align touched base lines to an ancestor and score the suites that exercised those lines."""
from collections import defaultdict
from functools import lru_cache
import gzip
import json
import math
import re

import numpy as np

from coverage_features import run_features
from dependency import git, tree

HUNK = re.compile(rb"^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@", re.MULTILINE)


def hunks(patch):
    for match in HUNK.finditer(patch):
        old, count, new, size = match.groups()
        yield int(old), int(count or b"1"), int(new), int(size or b"1")


@lru_cache(maxsize=1024)
def lines(repo, oid):
    return git(repo, "cat-file", "blob", oid).splitlines()


def touched(patch, content):
    exact, adjacent = set(), set()
    for start, count, _, _ in hunks(patch):
        if count:
            exact.update(range(start, start + count))
        else:
            adjacent.update((start, start + 1))
    def code(pos):
        if not 1 <= pos <= len(content):
            return False
        stripped = content[pos - 1].strip()
        return bool(stripped) and not stripped.startswith((b"//", b"/*", b"* ", b"*/"))
    return {i for i in exact if code(i)}, {i for i in adjacent - exact if code(i)}


@lru_cache(maxsize=2048)
def alignment(repo, base, snap):
    # Git's zero-context blob diff describes unchanged runs with no Python quadratic matching.
    edits = list(hunks(git(repo, "diff", "--no-ext-diff", "--no-textconv", "--no-color", "-U0", base, snap)))
    intervals = []
    prev_a = prev_b = 0
    for start, count, new, size in edits:
        a = start - int(count > 0)
        b = new - int(size > 0)
        assert a - prev_a == b - prev_b
        if a > prev_a:
            intervals.append((prev_a + 1, a, prev_b - prev_a))
        prev_a, prev_b = a + count, b + size
    intervals.append((prev_a + 1, len(lines(repo, base)), prev_b - prev_a))
    return intervals


def remap(repo, base, snap, positions):
    if base == snap:
        return positions
    mapped = set()
    src, dst = lines(repo, base), lines(repo, snap)
    for lo, hi, offset in alignment(repo, base, snap):
        for i in positions:
            if lo <= i <= hi:
                j = i + offset
                assert 1 <= j <= len(dst) and src[i-1] == dst[j-1]
                mapped.add(j)
    return mapped


class LineCoverage:
    def __init__(self, path, sha, repo):
        meta = json.loads((path / "inventory.json").read_text())
        assert meta["sha"] == sha
        self.inventory = set(meta["paths"])
        self.blobs = tree(repo, sha)
        self.sizes = {}
        self.modules = defaultdict(list)
        for f in sorted((path / "suites").glob("*.json.gz")):
            with gzip.open(f, "rt") as fp:
                record = json.load(fp)
            if not record["passed"] or not record["modules"] or record["errors"]:
                continue
            suite = record["suite"]
            assert suite in self.inventory and suite not in self.sizes
            self.sizes[suite] = len(record["modules"])
            # Store intervals compactly. A full seven-snapshot line/suite bitmap is unnecessary.
            for module, spans in record["modules"]:
                self.modules[module].append((suite, np.asarray(spans, dtype=np.int32)))

    def features(self, repo, case, paths):
        base, sha = case["merge_base"], case["sha"]
        current = tree(repo, base)
        ids = {p:i for i,p in enumerate(paths)}
        x = np.zeros((len(paths), 20), dtype=np.float32)
        for suite, i in ids.items():
            x[i,:3] = (suite in self.inventory, suite in self.sizes, math.log1p(self.sizes.get(suite,0)))
        totals = np.zeros(2,dtype=int)
        mapped = np.zeros(2,dtype=int)
        used_modules = 0
        for module in sorted(set(case["src"]) & self.modules.keys() & current.keys() & self.blobs.keys()):
            patch = git(repo, "diff", "--no-ext-diff", "--no-textconv", "--no-renames", "--no-color",
                        "-U0", base, sha, "--", module)
            groups = touched(patch, lines(repo,current[module]))
            hit_module = np.zeros(len(paths),dtype=bool)
            any_mapped = False
            for kind, group in enumerate(groups):
                totals[kind] += len(group)
                query = sorted(remap(repo,current[module],self.blobs[module],group))
                mapped[kind] += len(query)
                if not query:
                    continue
                any_mapped = True
                pos = np.asarray(query)
                hits = defaultdict(set)
                for suite, spans in self.modules[module]:
                    # Multiple entries for the same source from differing transforms count once.
                    indexes = np.searchsorted(spans[:,0], pos, side="right") - 1
                    mask = (indexes >= 0) & (pos <= spans[indexes,1])
                    if np.any(mask):
                        hits[suite].update(np.flatnonzero(mask))
                freq = np.zeros(len(query),dtype=int)
                for hit in hits.values():
                    freq[list(hit)] += 1
                idf = np.log1p(len(self.sizes)/(freq+.5))
                offset = 4+kind*5
                for suite, hit in hits.items():
                    i = ids.get(suite)
                    if i is None:
                        continue
                    hit_module[i] = True
                    rarity = idf[list(hit)]
                    x[i,offset] += len(hit)
                    x[i,offset+1] += 1
                    x[i,offset+2] += rarity.sum()/len(query)
                    x[i,offset+3] = max(x[i,offset+3],rarity.max())
                    x[i,offset+4] = max(x[i,offset+4],len(hit)/len(query))
            used_modules += int(any_mapped)
            x[:,3] += hit_module
        x[:,14:16] = mapped / np.maximum(totals,1)
        x[:,16] = x[:,4]/max(mapped[0],1)
        x[:,17] = x[:,9]/max(mapped[1],1)
        x[:,18] = x[:,3]/max(used_modules,1)
        x[:,19] = (x[:,6]+.5*x[:,11])/np.sqrt(1+x[:,2])
        return x


if __name__ == "__main__":
    run_features(LineCoverage, 20)
