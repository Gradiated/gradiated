"""Export and reconstruct measured historical rankings using original per-head file inventories."""
import argparse
import gzip
import json
from pathlib import Path

import numpy as np

from confirmation_archive import write_jsonl
from supplemental_archive import ranking


def read(path):
    return json.loads(path.read_bytes())


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("data", type=Path)
    parser.add_argument("out", type=Path)
    parser.add_argument("audit", type=Path)
    args = parser.parse_args()
    args.out.mkdir(exist_ok=True, parents=True)
    n = args.data / "night"
    report = read(Path(__file__).with_name("retrospective_sharded_comparison.json"))
    audit = {}
    for phase, base in (("dev", args.data / "resume/qwen-ft/dev"), ("retro", args.data / "resume/allfiles")):
        folders = {"focused": n / "portfolio-failure-focused" / phase, "initialized": n / "portfolio-initialized" / phase,
                   "replay_only": n / "portfolio-replay-only" / phase, "edited_line": n / "portfolio-diff-edits" / phase,
                   "astra_sharded_coverage": n / ("astra-shard-module-" + phase), "astra_sharded_text": n / ("astra-shard-" + phase),
                   "astra_two_pass_coverage": n / ("ref-module-astra-" + phase),
                   "qwen_finetuned": args.data / "resume/qwen-ft" / ("dev-1" if phase == "dev" else "holdout")}
        cases = read(base / "cases.json")
        stats = {m: [] for m in folders}
        rows = []
        for c in cases:
            s = c["sha"]
            with gzip.open(base / "inputs" / (s + ".json.gz"), "rt") as fp:
                paths = json.load(fp)["paths"]
            assert len(paths) == len(set(paths)) == c["n_universe_run"] and set(c["gold"]) <= set(paths)
            gold = np.isin(paths, c["gold"])
            limits = np.maximum(1, (np.array([.01, .05, .1]) * len(paths)).astype(int))
            row = {k: c[k] for k in ("sha", "merge_base", "branch", "gold")}
            row.update(paths=paths, methods={})
            for name, folder in folders.items():
                path = folder / (s + ".json")
                ranks = ranking(path, s, paths)
                stats[name].append(np.cumsum(gold[ranks["order"]])[limits - 1])
                row["methods"][name] = ranks
            rows.append(row)
        metrics = {}
        for m, obs in stats.items():
            a = np.stack(obs)
            metrics[m] = dict(caught=(a > 0).sum(axis=0).tolist(), files=a.sum(axis=0).tolist())
            if m in report[phase]["metrics"]:
                assert all(metrics[m][k] == report[phase]["metrics"][m][k] for k in ("caught", "files"))
        expected = read(n / "portfolio-diff-edits/metrics.json")["results"][phase]
        assert all(metrics["edited_line"][k] == expected[k] for k in ("caught", "files"))
        write_jsonl(args.out / ("historical-" + phase + ".jsonl.gz"), rows)
        audit[phase] = dict(changes=len(rows), inventory_pairs=sum(len(r["paths"]) for r in rows), metrics=metrics)
    args.audit.write_text(json.dumps(audit, indent=2) + "\n")


if __name__ == "__main__":
    main()
