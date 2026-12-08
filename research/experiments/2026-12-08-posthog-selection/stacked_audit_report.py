"""Describe shared revision context and re-executed assertions in the stacked-PR comparison."""
import argparse
import json
from pathlib import Path
import zlib

import numpy as np


def read(path):
    return json.loads(path.read_bytes())


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("night", type=Path)
    parser.add_argument("out", type=Path)
    args = parser.parse_args()
    f = args.night / "stacked-ci"
    audit = args.night / "stacked-alternating"
    frame = read(audit / "frame.json")
    meta = {r["sha"]: r for r in read(f / "blind-cases.json")}
    rows = []
    for c in frame:
        s = c["sha"]
        result = read(audit / "results" / (s + ".json"))
        assert all(result[k] == c[k] for k in c) and len(result["rounds"]) == 3
        known = {}
        ranks = {}
        for file in c["suites"]:
            heads = [round_["head"][file] for round_ in result["rounds"]]
            bases = [round_["base"][file] for round_ in result["rounds"]]
            common = sorted(set.intersection(*(set(h["failures"]) for h in heads)))
            known[file] = dict(head=[h["status"] for h in heads], base=[b["status"] for b in bases],
                common_failed_assertions=common, reproduced=bool(common and all(h["status"] == "fail" for h in heads) and all(b["status"] == "pass" for b in bases)))
            ranks[file] = {}
            for name in ("focused", "diff-edits", "astra-shard-module"):
                data = read(f / name / (s + ".json"))
                if "ranking" in data:
                    order = [r["path"] for r in data["ranking"]]
                else:
                    tie = np.random.default_rng(zlib.crc32(s.encode())).random(len(data["paths"]))
                    order = np.asarray(data["paths"])[np.lexsort((tie, -np.asarray(data["scores"])))].tolist()
                assert len(order) == len(set(order)) == meta[s]["n_universe_run"]
                ranks[file][name] = order.index(file) + 1
        rows.append(dict(sha=s, pr=c["pr"], base=c["base"], known=known, ranks=ranks))
    common_src = sorted(set.intersection(*(set(meta[c["sha"]]["src"]) for c in frame)))
    args.out.write_text(json.dumps(dict(registered=len(frame), distinct_merge_bases=len({c["base"] for c in frame}),
        shared_source_paths=common_src, rows=rows), indent=2) + "\n")


if __name__ == "__main__":
    main()
