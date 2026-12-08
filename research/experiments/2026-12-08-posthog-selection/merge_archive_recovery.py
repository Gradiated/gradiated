"""Combine independent, disjoint first-pass and recovered historical test observations."""
import argparse
from collections import Counter
import json
from pathlib import Path


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for key in ("archive","recovered","out"):
        parser.add_argument(key,type=Path)
    args = parser.parse_args()
    args.out.mkdir(parents=True,exist_ok=True)
    for name in ("assertions.jsonl","lexical","dependencies"):
        (args.out/name).symlink_to((args.archive/name).resolve(),target_is_directory=name!="assertions.jsonl")
    dest = args.out / "assertion-results"
    dest.mkdir()
    counts = Counter()
    for path in sorted((args.archive/"assertion-results").glob("*.json")):
        row = json.loads(path.read_bytes())
        out = row.copy()
        p = args.recovered / path.name
        counts["original_results"] += 1
        if p.is_file():
            retry = json.loads(p.read_bytes())
            assert all(retry[key]==row[key] for key in ("sha","day","pr","branch"))
            counts["retried_changes"] += 1
            if "error" in retry:
                counts["retry_errors"] += 1
            elif "error" in row:
                out = retry
                counts["resolved_setup_errors"] += 1
            else:
                eligible = {p for p,v in row["first"].items() if v=="other"}
                assert set(retry["first"])==eligible
                for key in ("first","second","base_status"):
                    if key!="first": assert set(row[key]).isdisjoint(retry[key])
                    out[key] = {**row[key],**retry[key]}
                for key in ("positive","passed"):
                    assert set(row[key]).isdisjoint(retry[key])
                    out[key] = sorted(row[key]+retry[key])
            if "error" not in retry:
                counts["retried_file_pairs"] += len(retry["first"])
                counts["recovered_passing"] += len(retry["passed"])
                counts["recovered_positive"] += len(retry["positive"])
                counts["new_positive_changes"] += bool(retry["positive"]) and not row.get("positive")
                counts["still_inconclusive"] += sum(v=="other" for v in retry["first"].values())
        (dest/path.name).write_text(json.dumps(out))
    (args.out/"recovery.json").write_text(json.dumps(counts,indent=2)+"\n")
    print(dict(counts),flush=True)


if __name__=="__main__":
    main()
