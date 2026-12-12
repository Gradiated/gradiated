"""Measure exact string sharing between edited lines and all revision-specific Jest sources."""
import argparse
from collections import defaultdict
import gzip
import json
from pathlib import Path
import re
import sqlite3
import zlib

import numpy as np
from scipy.stats import rankdata


QUOTED = re.compile(r"""(?:"([^"\\\n]{3,200})"|'([^'\\\n]{3,200})'|\x60([^\x60\\\n]{3,200})\x60)""")
WEIGHTS = (0., .125, .25, .375, .5)
OPTIONS = [(channel, w) for channel in ("rarest", "sum") for w in WEIGHTS]


def literals(text):
    values = {next(s for s in m.groups() if s is not None).strip() for m in QUOTED.finditer(text)}
    return {s for s in values if len(s) >= 3 and any(c.isalnum() for c in s) and "${" not in s}


def read(path):
    return json.loads(path.read_bytes())


def index_sources(database):
    inverted = defaultdict(set)
    paths = {}
    with sqlite3.connect("file:" + str(database) + "?mode=ro", uri=True) as db:
        for i, name, source in db.execute("SELECT id,path,source FROM tests"):
            paths[i] = name
            for literal in literals(zlib.decompress(source).decode(errors="replace")):
                inverted[literal].add(i)
    return inverted, paths


def matched_case(base, phase, case, bank, paths_by_id):
    n = base / "night"
    s = case["sha"]
    with gzip.open(n / "dense" / phase / (s + ".json.gz"), "rt") as fp:
        record = json.load(fp)
    ids = record["document_ids"]
    assert [paths_by_id[k] for k in ids] == record["paths"]
    index = {k: i for i, k in enumerate(ids)}
    need = literals("\n".join(line[1:] for _, patch in record["diff"] for line in patch.splitlines()
                              if line.startswith(("+", "-"))))
    size = len(ids)
    maximum = np.zeros(size)
    total = np.zeros(size)
    for value in need:
        matches = bank.get(value, set()).intersection(index)
        if matches:
            weight = np.log((1 + size) / (1 + len(matches)))
            loc = np.fromiter((index[i] for i in matches), dtype=int)
            maximum[loc] = np.maximum(maximum[loc], weight)
            total[loc] += weight
    cuts = np.maximum(1, (size * np.array([.01, .05, .1])).astype(int))
    base_rank = read(n / "portfolio-diff-edits" / phase / (s + ".json"))
    assert base_rank["n"] == size
    prior = np.zeros(size)
    path_ix = {p: j for j, p in enumerate(record["paths"])}
    shortlist = [path_ix[p] for p in base_rank["paths"][:cuts[-1]]]
    prior[shortlist] = 1. / (cuts[0] + np.arange(1, 1 + len(shortlist)))
    gold = np.isin(record["paths"], case["gold"])
    assert gold.sum() == len(case["gold"])
    ties = np.random.default_rng(zlib.crc32(s.encode())).random(size)
    outcomes = {}
    for kind, raw in (("rarest", maximum), ("sum", total)):
        rank = np.zeros(size)
        mask = raw > 0
        rank[mask] = 1. / (cuts[0] + rankdata(-raw[mask]))
        for w in WEIGHTS:
            order = np.lexsort((ties, -((1 - w) * prior + w * rank)))
            outcomes[kind, w] = np.cumsum(gold[order])[cuts - 1]
    return np.stack([outcomes[o] for o in OPTIONS]), [len(need), int((total > 0).sum()), int((gold & (total > 0)).sum())]


def evaluate_scope(base, test, bank, names):
    stages = {"train": base / "night/mining/cases.json", test: base / ("resume/qwen-ft/dev" if test == "dev" else "resume/allfiles") / "cases.json"}
    results = {}
    for phase, path in stages.items():
        obs, matched = zip(*(matched_case(base, phase, c, bank, names) for c in read(path)), strict=True)
        counts = np.stack(obs)
        caught = (counts > 0).sum(0)
        files = counts.sum(0)
        if phase == "train":
            selected = max(range(len(OPTIONS)), key=lambda j: (caught[j, 0], files[j, 0], caught[j, 1], -OPTIONS[j][1]))
        metrics = {k: dict(caught=caught[j].tolist(), files=files[j].tolist()) for k, j in (("original", 0), ("fitted", selected))}
        original = read(base / "night/portfolio-diff-edits/metrics.json")["results"][phase]
        assert metrics["original"]["caught"] == original["caught"] and metrics["original"]["files"] == original["files"]
        results[phase] = dict(changes=len(obs), selected=OPTIONS[selected], metrics=metrics,
            changes_with_any_match=sum(m[1] > 0 for m in matched), gold_files_with_match=sum(m[2] for m in matched))
    return results


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("data", type=Path)
    parser.add_argument("out", type=Path)
    args = parser.parse_args()
    n = args.data / "night"
    bank, names = index_sources(n / "dense/corpus.sqlite")
    result = {k: evaluate_scope(base, phase, bank, names) for k, base, phase in (
        ("temporal", n / "temporal", "dev"), ("full", args.data, "retro"))}
    result["design"] = ("Exact single-line quoted strings in source edits and historical test bodies. Each PR's own inventory determines "
                        "document frequency. Both channels search every eligible test. The edited-line portfolio supplies its ordered top tenth as a prior.")
    args.out.write_text(json.dumps(result, indent=2) + "\n")


if __name__ == "__main__":
    main()
