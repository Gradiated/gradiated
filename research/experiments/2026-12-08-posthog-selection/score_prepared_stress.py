"""Score already prepared, outcome-blind synthetic commits with the frozen portfolio."""
import argparse
import json
from pathlib import Path
import subprocess
import sys


def main():
    parser = argparse.ArgumentParser()
    for arg in ("repo", "work", "code", "weights", "encoder"):
        parser.add_argument(arg, type=Path)
    parser.add_argument("--model", default="portfolio-focused")
    args = parser.parse_args()
    output = args.work / args.model
    output.mkdir(exist_ok=True)
    for prior in sorted((args.work / "portfolio-replay").glob("*.json")):
        sha = prior.stem
        dest = output / prior.name
        if dest.exists():
            continue
        case, = json.loads((args.work / "changes" / sha / "cases.json").read_text())
        fixed = case["merge_base"]
        assert case["sha"] == sha and case["gold"] == []
        inventory = args.work / "inventories" / (fixed + ".json")
        paths = json.loads(inventory.read_text())["paths"]
        command = [sys.executable, str(args.code / "select_tests.py"), "--repo", str(args.repo),
                   "--base", fixed, "--head", sha, "--inventory", str(inventory), "--model", args.model,
                   "--artifacts", str(args.weights), "--encoder", str(args.encoder),
                   "--cache", str(args.work / "cli-cache"), "--as-of", case["day"], "--branch", case["branch"], "--scores"]
        result = json.loads(subprocess.check_output(command, timeout=1800))
        ranks = [r["path"] for r in result["ranking"]]
        assert len(paths) == len(ranks) == len(set(ranks)) and set(paths) == set(ranks)
        temp = dest.with_suffix(".tmp")
        temp.write_text(json.dumps(dict(sha=sha, n=len(paths), paths=ranks, seconds=result["seconds"])))
        temp.replace(dest)
        print(sha[:10], len(paths), round(result["seconds"], 1), flush=True)


if __name__ == "__main__":
    main()
