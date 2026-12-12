"""Pack only public revisions, paths and observed Jest statuses from the training archive."""
import argparse
import json
from pathlib import Path
from confirmation_archive import write_jsonl


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("archive", type=Path)
    parser.add_argument("out", type=Path)
    args = parser.parse_args()
    args.out.mkdir(parents=True, exist_ok=True)
    records = []
    for c in map(json.loads, (args.archive / "assertions.jsonl").open()):
        path = args.archive / "assertion-results" / (c["sha"] + ".json")
        row = {k: c[k] for k in ("sha", "merge_base", "branch", "day", "pr", "src", "sampled_tests", "failed_shard_sample")}
        raw = json.loads(path.read_bytes())
        assert c["sha"] == raw["sha"] and c["pr"] == raw["pr"]
        if raw.get("error"):
            row["error"] = True
        else:
            row.update({k: raw[k] for k in ("first", "second", "base_status", "positive", "passed")})
            positive = {p for p, status in row["first"].items() if status == "fail" and row["second"].get(p) == "fail" and row["base_status"].get(p) == "pass"}
            assert positive == set(row["positive"]) and set(row["passed"]) == {p for p, v in row["first"].items() if v == "pass"}
        records.append(row)
    assert len(records) == len({row["pr"] for row in records}) == 98
    write_jsonl(args.out / "observed-ci-labels.jsonl.gz", records)


if __name__ == "__main__":
    main()
