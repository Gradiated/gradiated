"""Verify the frozen selector through its normal Jest discovery entry point on two prepared heads."""
import argparse
import gzip
import json
import os
from pathlib import Path
import subprocess
import sys
import time


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("plan", type=Path)
    parser.add_argument("out", type=Path)
    args = parser.parse_args()
    args.out.mkdir(exist_ok=True, parents=True)
    with gzip.open(args.plan, "rt") as fp:
        cases = {c["sha"]: c for c in json.load(fp)}
    code = Path(__file__).with_name("select_tests.py").resolve()
    root = Path.home() / "night"
    env = dict(os.environ, CI="1", TZ="UTC", PATH=str(Path.home() / "node/bin") + ":" + os.environ["PATH"])
    for part in range(2):
        wt = Path.home() / ("tsel-timing-matched-" + str(part))
        sha = subprocess.check_output(["git", "-C", wt, "rev-parse", "HEAD"], text=True).strip()
        case = cases[sha]
        start = time.monotonic()
        result = subprocess.run([sys.executable, code, "--repo", wt, "--base", case["merge_base"], "--as-of", case["day"],
            "--branch", case["branch"], "--model", "portfolio-focused", "--encoder", root / "dense/models/nomic",
            "--artifacts", root / "cli/weights", "--cache", root / "cli/benchmark/cache", "--scores"],
            env=env, stdout=subprocess.PIPE, check=True, timeout=360)
        wall = time.monotonic() - start
        r = json.loads(result.stdout)
        paths = [v["path"] for v in r["ranking"]]
        assert r["sha"] == sha and r["merge_base"] == case["merge_base"] and len(paths) == len(set(paths))
        assert set(paths) == set(case["paths"])
        assert r["files"] == paths[:max(1, int(len(paths) * .01))]
        start = time.monotonic()
        enumerated = subprocess.check_output(["pnpm", "exec", "jest", "--listTests", "--json", "--maxWorkers=2"],
            cwd=wt / "frontend", env=env, timeout=150)
        enumeration_seconds = time.monotonic() - start
        from select_tests import canonical_inventory
        assert canonical_inventory(enumerated.decode(), wt) == sorted(paths)
        entry = dict(sha=sha, inventory=len(paths), complete_cli_wall_seconds=wall, reported_selection_seconds=r["seconds"],
                     separate_warm_jest_discovery_seconds=enumeration_seconds, selected=r["files"])
        (args.out / (sha + ".json")).write_text(json.dumps(entry))


if __name__ == "__main__":
    main()
