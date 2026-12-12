"""Measure the frozen Luna, Terra, Astra and 137M rankings against the retrospective replays."""
import argparse
from collections import defaultdict
import gzip
import hashlib
import json
from pathlib import Path
import subprocess
import sys

from compare import measure
from confirmation_archive import write_jsonl
from inference_cost_report import distribution
from manifest import read_manifest
from supplemental_archive import ranking

MODELS = ("gpt-6-luna", "gpt-6.1-terra")
STAGES = ("paths", "paths-fusion", "sharded", "fusion")


def usage_totals(record):
    responses = record["usage"]
    tokens = {field: sum(u[field] for u in responses)
              for field in ("prompt_tokens", "completion_tokens", "total_tokens")}
    tokens["cached_prompt_tokens"] = sum((u.get("prompt_tokens_details") or {}).get("cached_tokens", 0)
                                        for u in responses)
    return dict(responses=len(responses), serialized_seconds=record["seconds"], **tokens)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("data", type=Path, help="Local tsel data directory")
    parser.add_argument("out", type=Path)
    args = parser.parse_args()
    args.out.mkdir(exist_ok=True, parents=True)
    night = args.data / "night"
    source = args.data / "resume/allfiles"
    folders = {"137M": night / "portfolio-failure-focused/retro"}
    folders["structural_only"] = night / "zero-shot-cheap/structural-only"
    astra_paths_fused = night / "zero-shot-cheap/gpt-6.2-astra/paths-fusion"
    for folder, options in [(folders["structural_only"], ["--structural-only"]), (astra_paths_fused, [])]:
        subprocess.run([sys.executable, Path(__file__).with_name("coverage_reference.py"), source / "inputs",
                        night / "dependencies", night / "coverage-features", night / "astra-nov", folder,
                        *options], check=True)
    model_dirs = {"gpt-6.2-astra": (night / "astra-nov", astra_paths_fused,
                                    night / "astra-shard-retro",
                                    night / "astra-shard-module-retro")}
    for model in MODELS:
        model_dirs[model] = tuple(night / "zero-shot-cheap" / model / stage for stage in STAGES)
    for model, stage_dirs in model_dirs.items():
        for stage, folder in zip(STAGES, stage_dirs, strict=True):
            folders[f"{model}/{stage}"] = folder

    cases = sorted(json.loads((source / "cases.json").read_bytes()), key=lambda c: c["sha"])
    manifest = {c["sha"]: c for c in read_manifest() if c["split"] == "retrospective"}
    assert len(cases) == len(manifest) == 66
    report, matches = measure(cases, folders)
    records = []
    cost = defaultdict(list)
    for idx, case in enumerate(cases):
        sha = case["sha"]
        with gzip.open(source / "inputs" / (sha + ".json.gz"), "rt") as fp:
            inputs = json.load(fp)
        paths = inputs["paths"]
        published = manifest[sha]
        assert paths == published["paths"] and set(case["gold"]) == set(published["gold"])
        assert len(paths) == len(set(paths)) == case["n_universe_run"]
        assert set(inputs) <= {"sha", "query", "paths", "docs", "missing"} and inputs["sha"] == sha
        record = {"sha": sha, "n": len(paths), "rankings": {}, "usage": {}}
        gold = set(case["gold"])
        for method, folder in folders.items():
            f = folder / (sha + ".json")
            indices = ranking(f, sha, paths)["order"][:int(.1 * len(paths))]
            record["rankings"][method] = indices
            for b, budget in enumerate(report["budgets"]):
                actual = sum(paths[i] in gold for i in indices[:int(budget * len(paths))])
                assert actual == matches[method][idx, b]
            model, _, stage = method.partition("/")
            if stage in ("paths", "sharded"):
                row = json.loads(f.read_bytes())
                assert row["model"] == model and row["n"] == len(paths)
                if stage == "sharded":
                    assert row["candidates_with_code"] == len(paths)
                totals = usage_totals(row)
                if model in MODELS and stage == "sharded":
                    # Local atomic result writes timestamp the end of each shard.
                    starts = []
                    for ordinal in range(row["shards"]):
                        cached = folder / "shards" / f"{sha}-{ordinal}.json"
                        starts.append(cached.stat().st_mtime - json.loads(cached.read_bytes())["seconds"])
                    path_seconds = record["usage"][f"{model}/paths"]["serialized_seconds"]
                    totals["path_plus_sharded_wall_seconds"] = path_seconds + f.stat().st_mtime - min(starts)
                record["usage"][method] = totals
                cost[method].append(totals)
        records.append(record)
    assert report["metrics"]["137M"]["caught"] == [58, 65, 66]
    assert report["metrics"]["gpt-6.2-astra/fusion"]["caught"] == [58, 64, 66]
    for name, counts in matches.items():
        diff = (counts > 0).astype(int) - (matches["137M"] > 0).astype(int)
        report["metrics"][name].update(
            only_method_vs_137M=(diff > 0).sum(axis=0).tolist(),
            only_137M_vs_method=(diff < 0).sum(axis=0).tolist(),
        )
    report["costs"] = {name: {field: distribution([row[field] for row in rows]) for field in rows[0]}
                       for name, rows in cost.items()}
    report["cost_scope"] = ("Successful-response usage. Path timings include request elapsed time. "
                            "Sharded timings sum request durations, including the path pass; concurrent "
                            "shards overlap. For Luna and Terra, path_plus_sharded_wall_seconds adds path-pass elapsed time "
                            "to wall time from the first shard start through atomic final ranking write, including "
                            "in-stage waits and retries. All-file results use multiplexed access to the gateway. "
                            "Fusion reuses sharded responses. Structural preprocessing and fusion are excluded. "
                            "Gateway billing is unavailable.")
    dest = args.out / "zero_shot_model_rankings.jsonl.gz"
    write_jsonl(dest, records)
    report["evidence"] = {"file": dest.name, "sha256": hashlib.sha256(dest.read_bytes()).hexdigest(),
                          "description": "Per-head top 10% as zero-based indexes into the replay manifest's ordered inventory."}
    ablation = json.loads(Path(__file__).with_name("inference_text_results.json").read_bytes())["full"]
    assert ablation["changes"] == len(cases)
    control = ablation["metrics"]["archived_full_code"]
    assert control["portfolio"]["caught"] == report["metrics"]["137M"]["caught"]
    report["archived_137M_encoder_only"] = dict(**control["retriever"], source="inference_text_results.json")
    report["inventory_pairs"] = sum(r["n"] for r in records)
    (args.out / "zero_shot_model_results.json").write_text(json.dumps(report, indent=2) + "\n")


if __name__ == "__main__":
    main()
