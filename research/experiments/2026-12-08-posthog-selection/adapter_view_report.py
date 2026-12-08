"""Measure the fixed portfolio when only query weights and inference text vary."""
import argparse
from collections import defaultdict
import json
from pathlib import Path
import zlib

import numpy as np
from scipy.stats import rankdata

from graph_heuristic import score
from portfolio import orders, nested
from fresh_report import permutation


def read(path):
    return json.loads(path.read_bytes())


def describe(observations):
    counts = np.asarray(observations)
    return dict(caught=(counts > 0).sum(axis=0).tolist(), files=counts.sum(axis=0).tolist())


def evaluate(data, night, scope):
    phase, directory = ("dev", "resume/qwen-ft/dev") if scope == "temporal" else ("retro", "resume/allfiles")
    fitted = data / "night"
    cases = read(data / directory / "cases.json")
    config = read(fitted / "portfolio-failure-focused/decision.json")
    assert read(fitted / "query-eval-failure-focused/decision.json")["selected"] == [7, "max", .5]
    stats, counts, errors = defaultdict(list), defaultdict(list), defaultdict(list)
    for case in cases:
        sha = case["sha"]
        cpu = read(fitted / "mix-coverage-cpu" / phase / (sha + ".json"))
        paths = np.asarray(cpu["paths"])
        graph = read(fitted / "graph-bag" / (phase + "-scores") / (sha + ".json"))
        assert graph["paths"] == cpu["paths"]
        graph_ranks = rankdata(-np.asarray(graph["scores"]))
        with np.load(fitted / "dependencies" / (sha + ".npz")) as f:
            assert np.array_equal(f["paths"], paths)
            diffusion = score(f["x"])["symbol_diffusion"]
        tie = np.random.default_rng(zlib.crc32(sha.encode())).random(len(paths))
        gold = np.isin(paths, case["gold"])
        cuts = np.maximum(1, (np.array([.01, .05, .10]) * len(paths)).astype(int))
        for model in ("stock", "failure-focused", "diff-edits"):
            with np.load(night / "remote/adapter-views" / scope / model / (sha + ".npz")) as scores:
                for view in ("unified", "edits"):
                    values = scores[view]
                    assert len(values) == len(paths) and np.isfinite(values).all()
                    if model == "stock":
                        counts[view].append(int(scores[view + "_windows"]))
                    if (model, view) in (("failure-focused", "unified"), ("diff-edits", "edits")):
                        archive = night / "remote/hard-queries" / (scope + "-" + model) / "fold--1/epoch-7" / phase
                        with np.load(archive / (sha + ".npz")) as archived:
                            errors[model].append(float(np.max(abs(values - archived["values"][:, 1]))))
                    enc = .5 / (cuts[0] + graph_ranks) + .5 / (cuts[0] + rankdata(-values))
                    matrix = np.column_stack((cpu["scores"], enc, diffusion))
                    prefix, tail = orders(matrix, sha, [config["prefix"], config["continuation"]])
                    combined = nested(prefix, tail, cuts[0])
                    for label, order in (("portfolio", combined), ("retriever", np.lexsort((tie, -values)))):
                        stats[model, view, label].append(np.cumsum(gold[order])[cuts - 1])
    controls = read(fitted / "portfolio-failure-focused/metrics.json")["results"][phase]
    observed = describe(stats["failure-focused", "unified", "portfolio"])
    assert observed == {k: controls[k] for k in ("caught", "files")}
    ids = [{"pr": c["branch"]} for c in cases]
    cells = {}
    for (model, view, label), rows in stats.items():
        ref = np.asarray(stats["stock", view, label]) > 0
        delta = (np.asarray(rows) > 0).astype(int) - ref.astype(int)
        cells[f"{model}/{view}/{label}"] = {**describe(rows),
            "only_this": (delta > 0).sum(0).tolist(), "only_stock_same_view": (delta < 0).sum(0).tolist(),
            "paired_branch_permutation_p": permutation(delta, ids)}
    return dict(changes=len(cases), branches=len({c["branch"] for c in cases}), metrics=cells,
                observed_query_windows={k: dict(total=sum(v), median=float(np.median(v))) for k, v in counts.items()},
                max_absolute_difference_from_archived_neural_scores={k: max(v) for k, v in errors.items()})


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("data", type=Path)
    parser.add_argument("out", type=Path)
    args = parser.parse_args()
    n = args.data / "night"
    result = {k: evaluate(d, n, k) for k, d in (("temporal", n / "temporal"), ("full", args.data))}
    result["design"] = ("Crossed stock, failure-focused and edited-line weights with unified and edited-line input. "
                        "Scored every candidate with the same test vectors. All cells use the original focused "
                        "portfolio allocation. Each horizon uses only its own earlier fitted adapters and structural inputs.")
    args.out.write_text(json.dumps(result, indent=2) + "\n")


if __name__ == "__main__":
    main()
