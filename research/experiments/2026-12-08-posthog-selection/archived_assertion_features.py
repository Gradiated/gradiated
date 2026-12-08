"""Join strictly observed pre-June file outcomes to their revision-specific model features."""
import argparse
from collections import Counter
import json
from pathlib import Path

import numpy as np


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("archive", type=Path)
    parser.add_argument("out", type=Path)
    args = parser.parse_args()
    archive, out = args.archive, args.out
    frame = {r["sha"]:r for r in map(json.loads,(archive / "assertions.jsonl").open())}
    assert len({c["pr"] for c in frame.values()}) == len(frame)
    assert all(c["day"] < "2026-06-01" for c in frame.values())
    counts = Counter(registered=len(frame))
    results = []
    pairs = out / "pairs"
    pairs.mkdir(parents=True, exist_ok=False)
    for result in sorted((archive / "assertion-results").glob("*.json")):
        row = json.loads(result.read_text())
        s = row["sha"]
        c = frame[s]
        assert s == result.stem and all(row[k] == c[k] for k in ("pr", "day", "branch"))
        counts["finished"] += 1
        if "error" in row:
            counts["errors"] += 1
            continue
        positive = sorted(p for p, status in row["first"].items() if status == "fail"
                          and row["second"].get(p) == "fail" and row["base_status"].get(p) == "pass")
        passed = sorted(p for p, status in row["first"].items() if status == "pass")
        assert positive == sorted(row["positive"]) and passed == sorted(row["passed"])
        assert set(row["first"]) <= set(c["sampled_tests"])
        counts.update(valid_changes=1, positive_changes=int(bool(positive)), positive_files=len(positive),
                      passing_files=len(passed), observed_pairs=len(row["first"]))
        results.append(dict(sha=s, pr=c["pr"], positive=positive, passing_files=len(passed), observed=len(row["first"])))
        if not (positive and passed):
            continue
        with np.load(archive / "lexical" / (s + ".npz")) as lexical, np.load(archive / "dependencies" / (s + ".npz")) as dep:
            paths = lexical["paths"].tolist()
            assert paths == dep["paths"].tolist() and len(set(paths)) == len(paths)
            selected = positive + passed
            index = {p:i for i,p in enumerate(paths)}
            idx = [index[p] for p in selected]
            x = np.column_stack((lexical["x"][idx],dep["x"][idx]))
            assert x.shape == (len(selected),84) and np.isfinite(x).all()
        label = np.arange(len(idx)) < len(positive)
        np.savez_compressed(pairs / (s + ".npz"), paths=selected, x=x, y=label, pr=c["pr"], day=c["day"], fixed=c["merge_base"])
        counts["admitted_changes"] += 1
    counts["awaiting_result"] = len(frame) - counts["finished"]
    (out / "audit.json").write_text(json.dumps(dict(counts=counts, observations=results), indent=2) + "\n")
    print(dict(counts), flush=True)


if __name__ == "__main__":
    main()
