"""Export public inventories, ranked indexes and executed labels for the two supplemental panels."""
import argparse
from collections import defaultdict
import datetime as dt
import gzip
import json
from pathlib import Path
import zlib

import numpy as np
from confirmation_archive import write_jsonl
from freeze_campaign import digest


def read(path):
    return json.loads(path.read_bytes())


def ranking(path, sha, paths):
    r = read(path)
    assert r["sha"] == sha
    if "scores" in r:
        assert r["paths"] == paths and len(r["scores"]) == len(paths) and np.isfinite(r["scores"]).all()
        tie = np.random.default_rng(zlib.crc32(sha.encode())).random(len(paths))
        indices = np.lexsort((tie, -np.asarray(r["scores"]))).tolist()
    else:
        sequence = [row["path"] for row in r["ranking"]] if "ranking" in r else r["paths"]
        by_path = {p: i for i, p in enumerate(paths)}
        indices = [by_path[p] for p in sequence]
    assert len(set(indices)) == len(indices) >= max(1, len(paths) // 10)
    return dict(order=indices, source_sha256=digest(path))


def build_record(folder, case, methods):
    sha = case["sha"]
    row = dict(case)
    p = folder / "inputs" / (sha + ".json.gz")
    if p.exists():
        with gzip.open(p, "rt") as fp:
            paths = json.load(fp)["paths"]
        assert len(paths) == len(set(paths))
        row["inventory"] = paths
        row["rankings"] = {m: ranking(source, sha, paths) for m in methods
                           if (source := folder / m / (sha + ".json")).is_file()}
    return row


def verify_hits(row, gold):
    paths = row["inventory"]
    assert set(gold) <= set(paths)
    return {m: [len(set(gold).intersection(paths[i] for i in rank["order"][:max(1, int(len(paths) * b))]))
                for b in (.01, .05, .1)] for m, rank in row["rankings"].items()}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ("night", "stress_report", "package_report", "out"):
        parser.add_argument(name, type=Path)
    a = parser.parse_args()
    assert dt.datetime.now(dt.timezone.utc) >= dt.datetime(2026, 12, 8, 6, 15, tzinfo=dt.timezone.utc)
    a.out.mkdir(parents=True, exist_ok=True)
    pack = a.night / "package-panel"
    opened = read(a.package_report)
    eligible = {r["sha"]: r for r in opened["per_change"]}
    records = []
    for frame in ("states.jsonl", "ci-supplement.jsonl"):
        if not (pack / frame).exists():
            continue
        for line in (pack / frame).read_text().splitlines():
            c = json.loads(line)
            sha = c["sha"]
            row = build_record(pack, {k: c[k] for k in ("sha", "pr", "branch", "src")},
                               ("focused", "package-model", "astra-code", "astra-module", "package-astra"))
            row["identity_issues"] = read(pack / "identity-audit.json")["details"][sha]["issues"]
            p = pack / "opened" / (sha + ".result.json")
            if p.exists():
                raw = read(p)
                row["replay"] = {k: raw[k] for k in ("base", "n", "tested", "full", "n_other", "failed", "stable", "positive", "base_status") if k in raw}
                row["replay"]["error"] = bool(raw.get("error"))
                if sha in eligible:
                    gold = {p for p in raw["stable"] if raw["base_status"].get(p) == "pass"}
                    assert gold == set(eligible[sha]["known"])
                    measured = verify_hits(row, gold)
                    assert all(measured[m] == v for m, v in eligible[sha]["files"].items())
            records.append(row)
    write_jsonl(a.out / "package-panel.jsonl.gz", records)
    package_count = len(records)
    stress = a.night / "inverse-stress"
    report = read(a.stress_report)
    confirmed = {r["fixed"]: r for r in report["confirmed"]}
    registered = set(read(stress / "eligible-prs.json"))
    frames = {c["sha"]: c for c in map(json.loads, (stress / "qualified-states.jsonl").open()) if c["pr"] in registered}
    by_fixed = {c["merge_base"]: c for p in (stress / "changes").glob("*/cases.json") for c in read(p)}
    methods = tuple(report["by_method"])
    records, measured = [], defaultdict(list)
    for fixed, c in frames.items():
        row = dict(fixed=fixed, pr=c["pr"], changed=c["changed"], repaired_tests=c["tests"])
        if fixed in by_fixed:
            row = build_record(stress, dict(row, sha=by_fixed[fixed]["sha"]), methods)
        path = stress / "opened-outcomes" / (fixed + ".json")
        if path.exists():
            raw = read(path)
            row["replay"] = {k: raw[k] for k in ("original", "first", "second", "restored", "positive", "targets") if k in raw}
            row["replay"]["error"] = bool(raw.get("error"))
            if fixed in confirmed:
                gold = {p for p, status in raw["original"].items() if status == "pass"
                        and raw["first"].get(p) == raw["second"].get(p) == "fail" and raw["restored"].get(p) == "pass"}
                assert gold == set(confirmed[fixed]["positive"])
                if "inventory" in row:
                    for m, v in verify_hits(row, gold).items():
                        measured[m].append(v)
        records.append(row)
    assert len(records) == len(registered)
    write_jsonl(a.out / "inverse-stress.jsonl.gz", records)
    for m, result in report["by_method"].items():
        rows = np.array(measured[m], dtype=int).reshape(-1, 3)
        assert len(rows) == result["changes"]
        if len(rows):
            assert rows.sum(axis=0).tolist() == result["files"] and (rows > 0).sum(axis=0).tolist() == result["caught"]
    audit = dict(package_registered=package_count, package_confirmed=len(eligible), inverse_registered=len(records),
                 inverse_confirmed=len(confirmed), checked_stress_changes={m: len(v) for m, v in measured.items()},
                 package_report_sha256=digest(a.package_report), stress_report_sha256=digest(a.stress_report))
    (a.out / "supplemental-audit.json").write_text(json.dumps(audit, indent=2) + "\n")


if __name__ == "__main__":
    main()
