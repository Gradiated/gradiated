"""Score every candidate with a branch-bagged ensemble, using only PR-time inputs."""
import argparse
from collections import defaultdict
import gzip
import json
import random
from pathlib import Path
import time

import lightgbm as lgb
import numpy as np
from scipy.stats import rankdata

from portable import features


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("inputs", type=Path)
    parser.add_argument("dependencies", type=Path)
    parser.add_argument("ensemble", type=Path)
    parser.add_argument("out", type=Path)
    parser.add_argument("--advanced", type=Path)
    parser.add_argument("--lexical-cache", type=Path)
    parser.add_argument("--oof-cases", type=Path, help="Use only members trained without each historical branch")
    args = parser.parse_args()
    args.out.mkdir(exist_ok=True, parents=True)
    spec = json.loads((args.ensemble / "ensemble.json").read_text())
    models = defaultdict(list)
    for member in spec["members"]:
        model = lgb.Booster(model_file=str(args.ensemble / member["model"]))
        _, repeat, fold = Path(member["model"]).stem.split("-")
        models[member["family"]].append((model, member["columns"], int(repeat), int(fold)))
    allowed = {}
    if args.oof_cases:
        cases = json.loads(args.oof_cases.read_text())
        branches = sorted({c["branch"] for c in cases})
        for repeat in range(4):
            order = branches.copy()
            random.Random(1203+repeat).shuffle(order)
            folds = {branch:i%4 for i,branch in enumerate(order)}
            for c in cases:
                allowed[c["sha"],repeat] = folds[c["branch"]]
    fraction = spec["graph_fraction"]
    for source in sorted(args.inputs.glob("*.json.gz")):
        sha = source.name.split(".")[0]
        dest = args.out / (sha + ".json")
        if dest.exists():
            continue
        required = [folder / (sha + ".npz") for folder in (args.dependencies, args.advanced) if folder]
        if any(not feature_file.exists() for feature_file in required):
            continue
        with gzip.open(source, "rt") as fp:
            case = json.load(fp)
        start = time.monotonic()
        paths = case["paths"]
        lexical = args.lexical_cache / (sha + ".npz") if args.lexical_cache else None
        if lexical and lexical.exists():
            with np.load(lexical) as saved:
                assert saved["paths"].tolist() == paths
                parts = [saved["x"]]
        else:
            parts = [features(case)]
            if lexical:
                lexical.parent.mkdir(exist_ok=True, parents=True)
                temp = lexical.with_suffix(".tmp.npz")
                np.savez_compressed(temp, x=parts[0], paths=paths)
                temp.replace(lexical)
        for feature_file in required:
            with np.load(feature_file) as saved:
                assert saved["paths"].tolist() == paths
                parts.append(saved["x"])
        x = np.column_stack(parts)
        scores = np.zeros(len(paths))
        for family, members in models.items():
            value = np.zeros(len(paths))
            selected = [(model,cols) for model,cols,repeat,fold in members
                        if not args.oof_cases or allowed[sha,repeat] == fold]
            assert len(selected) == (4 if args.oof_cases else 16)
            for model, cols in selected:
                assert model.num_feature() == len(cols)
                value += model.predict(x[:, cols], raw_score=True, num_threads=2)
            weight = {"graph": fraction, "full": 1 - fraction}[family]
            scores += weight * rankdata(value / len(selected))
        assert np.isfinite(scores).all()
        temp = dest.with_suffix(".tmp")
        temp.write_text(json.dumps(dict(sha=sha, paths=paths, scores=scores.tolist(),
                                        seconds=time.monotonic()-start, dependency_computation_included=False)))
        temp.replace(dest)


if __name__ == "__main__":
    main()
