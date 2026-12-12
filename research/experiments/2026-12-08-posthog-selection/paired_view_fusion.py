"""Fit reciprocal-rank fusion between the two diff views on branch-held-out earlier predictions."""
import argparse
import datetime as dt
import json
from pathlib import Path

import numpy as np


WEIGHTS = (0., .125, .25, .375, .5, .625, .75, .875, 1.)


def read(path):
    return json.loads(path.read_bytes())


def rows(first, second, n):
    keep = max(1, int(n * .1))
    k = max(1, int(n * .01))
    first, second = first[:keep], second[:keep]
    assert len(first) == len(set(first)) == len(second) == len(set(second)) == keep
    union = np.array(sorted(set(first) | set(second)))
    index = {name: i for i, name in enumerate(union)}
    scores = np.zeros((2, len(union)))
    for i, ranking in enumerate((first, second)):
        scores[i, [index[p] for p in ranking]] = 1. / (k + np.arange(1, keep + 1))
    overlap = len(set(first[:k]) & set(second[:k])) / k
    ranks = [np.argsort(-((1 - w) * scores[0] + w * scores[1]), kind="stable")[:keep] for w in WEIGHTS]
    assert list(union[ranks[0]]) == first and list(union[ranks[-1]]) == second
    return union, ranks, overlap


def dataset(base, phase):
    source = {"train": base / "night/mining", "dev": base / "resume/qwen-ft/dev", "retro": base / "resume/allfiles"}[phase]
    events = read(source / "cases.json")
    data = []
    for c in events:
        s = c["sha"]
        rankings = [read(base / "night" / ("portfolio-" + m) / phase / (s + ".json")) for m in ("failure-focused", "diff-edits")]
        n = c["n_universe_run"]
        assert all(r["sha"] == s and r["n"] == n for r in rankings)
        union, rank, overlap = rows(rankings[0]["paths"], rankings[1]["paths"], n)
        cuts = np.maximum(1, (n * np.array([.01, .05, .1])).astype(int))
        hit = np.isin(union, c["gold"])
        data.append((overlap, np.stack([np.cumsum(hit[ix])[cuts - 1] for ix in rank])))
    return np.array([r[0] for r in data]), np.stack([r[1] for r in data])


def best(counts):
    caught = (counts > 0).sum(axis=0)
    files = counts.sum(axis=0)
    return max(range(len(WEIGHTS)), key=lambda j: (caught[j, 0], files[j, 0], caught[j, 1], WEIGHTS[j]))


def fit(overlap, counts):
    threshold = float(np.median(overlap))
    low = overlap < threshold
    a = b = best(counts)
    constant = [a, b]
    if min(low.sum(), (~low).sum()) >= 16:
        a, b = best(counts[low]), best(counts[~low])
    return {"threshold": threshold, "constant": constant, "overlap": [a, b],
            "earlier_low_high": [int(low.sum()), int((~low).sum())]}


def evaluate(config, overlap, counts):
    out = {}
    for mode in ("constant", "overlap"):
        selected = np.where(overlap < config["threshold"], *config[mode])
        results = counts[np.arange(len(counts)), selected]
        out[mode] = dict(changes=len(counts), caught=(results > 0).sum(0).tolist(), files=results.sum(0).tolist())
    return out


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("data", type=Path)
    parser.add_argument("out", type=Path)
    parser.add_argument("--preopening", action="store_true")
    args = parser.parse_args()
    n = args.data / "night"
    report = {"edited_line_weights": list(WEIGHTS), "order": "low overlap then high overlap; each index selects an edited-line weight"}
    for scope, base, phase in (("temporal", n / "temporal", "dev"), ("full", args.data, "retro")):
        weights = fit(*dataset(base, "train"))
        report[scope] = {"fit": weights, "evaluation": evaluate(weights, *dataset(base, phase))}
    forward = report["temporal"]["evaluation"]
    qualified = [m for m, r in forward.items() if r["caught"][0] > 62 and r["caught"][1] >= 71]
    choice = max(qualified, key=lambda m: (forward[m]["caught"][0], forward[m]["caught"][1], m == "constant")) if qualified else None
    report["qualified_mode"] = choice
    if choice and args.preopening:
        now = dt.datetime.now(dt.timezone.utc)
        assert now < dt.datetime(2026, 12, 8, 6, 33, tzinfo=dt.timezone.utc)
        folder = n / "stacked-ci"
        assert not (folder / "opened").exists()
        out = folder / "view-fusion"
        out.mkdir(exist_ok=True)
        for record in map(json.loads, (folder / "states.jsonl").open()):
            sha = record["sha"]
            ranked = [read(folder / name / (sha + ".json")) for name in ("focused", "diff-edits")]
            assert ranked[0]["inventory_files"] == ranked[1]["inventory_files"]
            size = ranked[0]["inventory_files"]
            paths = [[x["path"] for x in r["ranking"]] for r in ranked]
            union, rankings, overlap = rows(*paths, size)
            spec = report["full"]["fit"]
            idx = spec[choice][int(overlap >= spec["threshold"])]
            (out / (sha + ".json")).write_text(json.dumps(dict(sha=sha, n=size, paths=union[rankings[idx]].tolist())))
        report["stacked_predictions_at"] = now.isoformat()
    args.out.write_text(json.dumps(report, indent=2) + "\n")


if __name__ == "__main__":
    main()
