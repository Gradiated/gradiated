"""Measure ranked feedback depth on paired changes with known failures."""
import argparse
import datetime as dt
import json
from pathlib import Path
import zlib

import numpy as np

from fresh_report import permutation


def read(path):
    return json.loads(path.read_bytes())


def ranking(path):
    data = read(path)
    if "scores" not in data:
        return data["paths"]
    tie = np.random.default_rng(zlib.crc32(data["sha"].encode())).random(len(data["paths"]))
    return [data["paths"][i] for i in np.lexsort((tie, -np.asarray(data["scores"])))]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ("night", "initial", "out"):
        parser.add_argument(name, type=Path)
    parser.add_argument("--followon", type=Path)
    args = parser.parse_args()
    n = args.night
    panels = {"initial": args.initial}
    if args.followon:
        assert dt.datetime.now(dt.timezone.utc) >= dt.datetime(2026, 12, 8, 5, 45, tzinfo=dt.timezone.utc)
        panels["followon"] = args.followon
    fresh = n / "fresh-v2"
    reports = {}
    for phase, folder in panels.items():
        raw = read(folder / "primary.json")
        groups = {name: part["per_change"] for name, part in raw.items() if part.get("per_change")}
        if phase == "initial":
            groups["unique_ci_changes"] = list({r["sha"]: r for group in ("ci_full", "ci_forward_reserve", "october_checks", "october_replication")
                                                 for r in groups.get(group, [])}.values())
        for group, rows in groups.items():
            detail = []
            for row in rows:
                sha = row["sha"]
                name = sha + ".json"
                primary_prefix = ranking(fresh / "portfolio-failure-focused/fresh" / name)
                full_path = n / "full-fresh-focused/fresh" / name
                full = ranking(full_path) if full_path.is_file() else primary_prefix
                assert full[:len(primary_prefix)] == primary_prefix
                methods = {"focused": full, "astra_sharded_coverage": ranking(fresh / "astra-shard-module" / name)}
                known = set(row["gold"])
                cap = max(1, row["n"] // 100)
                result = {"sha": sha, "pr": row["pr"], "inventory": row["n"], "cap": cap, "methods": {}}
                for method, paths in methods.items():
                    first = next((i + 1 for i, p in enumerate(paths) if p in known), None)
                    original = "portfolio-failure-focused" if method == "focused" else "astra-shard-module"
                    assert bool(first is not None and first <= cap) == bool(row["files"][original][0])
                    result["methods"][method] = dict(first_known_rank=first, ranked=len(paths), complete=len(paths) == row["n"],
                                                     serial_files_to_hit_or_cap=min(first or cap, cap))
                detail.append(result)
            metrics = {}
            for m in ("focused", "astra_sharded_coverage"):
                values = [r["methods"][m] for r in detail]
                ranks = [v["first_known_rank"] for v in values if v["first_known_rank"] is not None]
                metrics[m] = dict(first_file=sum(r == 1 for r in ranks), first_five=sum(r <= 5 for r in ranks),
                                  exact_first_ranks=len(ranks), full_orders=sum(v["complete"] for v in values),
                                  serial_file_count=sum(v["serial_files_to_hit_or_cap"] for v in values))
                if len(ranks) == len(values) and ranks:
                    metrics[m]["median_first_rank"] = float(np.median(ranks))
            tests = {}
            if detail:
                by_pr = {}
                for i, row in enumerate(detail):
                    by_pr.setdefault(row["pr"], []).append(i)
                blocks = list(by_pr.values())
                differences = np.array([[int((r["methods"]["focused"]["first_known_rank"] or float("inf")) <= cap)
                                         - int((r["methods"]["astra_sharded_coverage"]["first_known_rank"] or float("inf")) <= cap)
                                         for cap in (1,5)] for r in detail])
                rng = np.random.default_rng(907)
                samples = [differences[np.concatenate([blocks[i] for i in rng.integers(len(blocks), size=len(blocks))])].mean(axis=0)
                           for _ in range(5000)]
                tests = dict(prefix_sizes=[1, 5], only_focused=(differences > 0).sum(axis=0).tolist(),
                             only_astra=(differences < 0).sum(axis=0).tolist(),
                             difference_95pp=np.percentile(np.asarray(samples)*100, [2.5, 97.5], axis=0).tolist(),
                             pr_permutation_p=permutation(differences, detail))
            reports[phase + "/" + group] = dict(changes=len(rows), exploratory_prefix_comparisons=tests, known_files=sum(len(r["gold"]) for r in rows),
                                                 total_1pct_slots=sum(r["cap"] for r in detail), methods=metrics, per_change=detail)
    args.out.write_text(json.dumps(reports, indent=2) + "\n")


if __name__ == "__main__":
    main()
