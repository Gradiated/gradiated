"""Reproduce the original edited-line predictor and compare two independent training seeds."""
import argparse
from collections import defaultdict
import json
from pathlib import Path
import zlib

import numpy as np
from scipy.stats import rankdata

from graph_heuristic import score
from portfolio import orders, nested


def read(path):
    return json.loads(path.read_bytes())


def evaluate(base, night, scope, phase):
    source = base / ("resume/qwen-ft/dev" if phase == "dev" else "resume/allfiles")
    cases = read(source / "cases.json")
    data = base / "night"
    config = read(data / "portfolio-diff-edits/decision.json")
    assert read(data / "query-eval-diff-edits/decision.json")["selected"] == [7, "max", .5]
    folders = {"249/3107": night / "remote/hard-queries" / (scope + "-diff-edits"),
               "463/4127": night / "remote/seed-replicates" / scope / "463",
               "701/5189": night / "remote/seed-replicates" / scope / "701"}
    observations = defaultdict(list)
    for c in cases:
        sha = c["sha"]
        cpu = read(data / "mix-coverage-cpu" / phase / (sha + ".json"))
        graph = read(data / "graph-bag" / (phase + "-scores") / (sha + ".json"))
        paths = np.asarray(cpu["paths"])
        assert cpu["paths"] == graph["paths"] and len(paths) == c["n_universe_run"]
        with np.load(data / "dependencies" / (sha + ".npz")) as fp:
            assert np.array_equal(fp["paths"], paths)
            diffusion = score(fp["x"])["symbol_diffusion"]
        graph_ranks = rankdata(-np.asarray(graph["scores"]))
        cut = np.maximum(1, (np.array([.01, .05, .1]) * len(paths)).astype(int))
        gold = np.isin(paths, c["gold"])
        ties = np.random.default_rng(zlib.crc32(sha.encode())).random(len(paths))
        variants = {}
        for seed, folder in folders.items():
            with np.load(folder / "fold--1/epoch-7" / phase / (sha + ".npz")) as fp:
                variants[seed] = fp["values"][:, 1]
        variants["three_seed_mean"] = np.mean(list(variants.values()), axis=0)
        for seed, raw in variants.items():
            assert raw.shape == (len(paths),) and np.isfinite(raw).all()
            enc = .5 / (cut[0] + graph_ranks) + .5 / (cut[0] + rankdata(-raw))
            matrix = np.column_stack((cpu["scores"], enc, diffusion))
            prefix, tail = orders(matrix, sha, [config["prefix"], config["continuation"]])
            for kind, ranking in (("retriever", np.lexsort((ties, -raw))), ("portfolio", nested(prefix, tail, cut[0]))):
                observations[seed, kind].append(np.cumsum(gold[ranking])[cut - 1])
    plan = read(data / "portfolio-diff-edits/metrics.json")["results"][phase]
    results = {}
    for (seed, kind), rows in observations.items():
        obs = np.asarray(rows)
        ref = np.asarray(observations["249/3107", kind])
        delta = (obs > 0).astype(int) - (ref > 0).astype(int)
        results.setdefault(seed, {})[kind] = dict(caught=(obs > 0).sum(axis=0).tolist(), files=obs.sum(axis=0).tolist(),
            only_this_seed=(delta > 0).sum(axis=0).tolist(), only_original=(delta < 0).sum(axis=0).tolist())
    original = results["249/3107"]["portfolio"]
    assert original["caught"] == plan["caught"] and original["files"] == plan["files"]
    return dict(changes=len(cases), branches=len({x["branch"] for x in cases}), metrics=results)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("data", type=Path)
    parser.add_argument("out", type=Path)
    args = parser.parse_args()
    n = args.data / "night"
    report = {k: evaluate(d, n, k, p) for k, d, p in (("temporal", n / "temporal", "dev"), ("full", args.data, "retro"))}
    report["design"] = "Initialization/data-order seed pairs. Same train set, hard negatives, epoch, query view, structural features and original portfolio allocations in all arms."
    args.out.write_text(json.dumps(report, indent=2) + "\n")


if __name__ == "__main__":
    main()
