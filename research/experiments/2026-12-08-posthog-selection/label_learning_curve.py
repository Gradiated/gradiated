"""Measure the sample efficiency of the fixed tree recipe on branch-disjoint temporal splits."""
import argparse
import hashlib
import json
from pathlib import Path
import time

import lightgbm as lgb
import numpy as np
from scipy.stats import rankdata

from graph_heuristic import score
from portable import rank_counts


def evaluate(rows, predictions):
    hits = np.stack([rank_counts(values, paths, case["gold"], case["sha"])
                     for (case, _, paths, _), values in zip(rows, predictions, strict=True)])
    return {"changes": len(hits), "caught": (hits > 0).sum(axis=0).tolist(),
            "files": hits.sum(axis=0).tolist()}


def load(night, source):
    rows = []
    for case in sorted(json.loads(source.read_text()), key=lambda c: c["sha"]):
        name = case["sha"] + ".npz"
        with np.load(night / "portable/cache" / name) as lexical, np.load(night / "dependencies" / name) as graph:
            paths = lexical["paths"]
            assert np.array_equal(paths, graph["paths"])
            features = np.column_stack((lexical["x"], graph["x"]))
            positives = np.isin(paths, case["gold"])
            assert positives.sum() == len(case["gold"]) > 0
            rows.append((case, features, paths, positives))
    return rows


def horizon(night, train_source, test_source):
    train = load(night, train_source)
    test = load(night, test_source)
    branches = {r[0]["branch"] for r in train}
    assert not branches.intersection(r[0]["branch"] for r in test)
    assert max(r[0]["day"] for r in train) < min(r[0]["day"] for r in test)
    control = [score(x[:, 68:])["symbol_diffusion"] for _, x, _, _ in test]
    result = {"training_branches": len(branches), "training_changes": len(train),
              "test_changes": len(test), "test_branches": len({r[0]["branch"] for r in test}),
              "budgets_percent": [1, 5, 10], "untuned_diffusion": evaluate(test, control), "fits": {}}
    for size in (16, 32, 64, len(branches)):
        by_seed, predictions = [], []
        for seed in range(1 if size == len(branches) else 4):
            ordered = sorted(branches, key=lambda b: hashlib.sha256(f"{seed}/{b}".encode()).digest())
            admitted = set(ordered[:size])
            subset = [r for r in train if r[0]["branch"] in admitted]
            x = np.concatenate([r[1] for r in subset])
            y = np.concatenate([r[3] for r in subset])
            weights = np.concatenate([np.where(g, .25 / g.sum(), .75 / (~g).sum()) for _, _, _, g in subset])
            params = dict(objective="binary", verbosity=-1, num_leaves=12, min_data_in_leaf=120,
                          num_threads=4, seed=3291, learning_rate=.045, deterministic=True, force_col_wise=True)
            start = time.monotonic()
            model = lgb.train(params, lgb.Dataset(x, y, weight=weights * len(weights) / weights.sum()), 100)
            values = [model.predict(feats, num_threads=2) for _, feats, _, _ in test]
            predictions.append([rankdata(v) for v in values])
            by_seed.append(dict(seed=seed, training_changes=len(subset), positive_files=int(y.sum()),
                                training_shas=[r[0]["sha"] for r in subset],
                                seconds_fit_and_score=time.monotonic() - start, **evaluate(test, values)))
        mean_ranks = [np.mean(ranks, axis=0) for ranks in zip(*predictions, strict=True)]
        result["fits"][str(size)] = dict(per_seed=by_seed, rank_ensemble=evaluate(test, mean_ranks))
        print(size, [r["caught"] for r in by_seed], result["fits"][str(size)]["rank_ensemble"], flush=True)
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("data", type=Path)
    parser.add_argument("out", type=Path)
    args = parser.parse_args()
    n = args.data / "night"
    result = {}
    for period, root, target in (("september", n / "temporal", "resume/qwen-ft/dev"),
                                 ("november_december", args.data, "resume/allfiles")):
        result[period] = horizon(root / "night", root / "night/mining/cases.json", root / target / "cases.json")
        args.out.write_text(json.dumps(result, indent=2) + "\n")


if __name__ == "__main__":
    main()
