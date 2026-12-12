"""Finish the fixed two-pass comparator on any remaining registered synthetic inventories."""
import argparse
from concurrent.futures import ThreadPoolExecutor
import datetime as dt
import json
from pathlib import Path
import subprocess
import sys
import tempfile


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("stress", type=Path)
    args = parser.parse_args()
    f = args.stress
    code = Path(__file__).parent
    eligible = set(json.loads((f / "eligible-prs.json").read_bytes()))
    fixed = {r["sha"] for r in map(json.loads, (f / "qualified-states.jsonl").open()) if r["pr"] in eligible}
    cases = [json.loads(p.read_bytes())[0] for p in (f / "changes").glob("*/cases.json")]
    names = sorted((c["sha"] for c in cases if c["merge_base"] in fixed), reverse=True)
    assert len(set(names)) == len(eligible)
    deadline = dt.datetime(2026, 12, 8, 6, 54, tzinfo=dt.timezone.utc)
    def score(sha):
        with tempfile.TemporaryDirectory(dir=f, prefix="final-ref-") as tmp:
            q = Path(tmp)
            (q / (sha + ".json.gz")).symlink_to((f / "inputs" / (sha + ".json.gz")).resolve())
            for method in ("astra", "astra-code"):
                if (f / method / (sha + ".json")).is_file():
                    continue
                left = (deadline - dt.datetime.now(dt.timezone.utc)).total_seconds()
                if left <= 0:
                    return
                opts = ["--refine-from", f / "astra"] if method == "astra-code" else []
                cmd = [sys.executable, code / "run_astra.py", code / "astra_baseline.py", q, f / method, "--workers", "1", *opts]
                try:
                    subprocess.run(cmd, check=True, timeout=min(360, left))
                except (subprocess.TimeoutExpired, subprocess.CalledProcessError):
                    return
    with ThreadPoolExecutor(4) as pool:
        list(pool.map(score, names))


if __name__ == "__main__":
    main()
