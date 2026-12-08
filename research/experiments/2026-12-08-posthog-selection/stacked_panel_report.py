"""Measure failures relative to the actual base branch of newly observed stacked PRs."""
import argparse
import datetime as dt
import json
from pathlib import Path
import subprocess
import tarfile
import tempfile

from freeze_campaign import digest
from supplemental_archive import build_record, verify_hits
from confirmation_archive import write_jsonl


def read(path):
    return json.loads(path.read_bytes())


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("panel", type=Path)
    parser.add_argument("out", type=Path)
    args = parser.parse_args()
    f = args.panel
    now = dt.datetime.now(dt.timezone.utc)
    assert now >= dt.datetime(2026,12,8,6,37,tzinfo=dt.timezone.utc)
    command = 'cd ~/night/stacked-ci/replays && find . -maxdepth 1 -name "*.result.json" -print0 | tar --null -T - -czf -'
    target = f / "opened"
    target.mkdir(exist_ok=True)
    with tempfile.TemporaryFile() as temp:
        subprocess.run(["tools/gradctl/gradctl","compute","ssh","--provider","nebius","tsel-exec-js6","--",command],
                       stdout=temp, check=True, timeout=180)
        temp.seek(0)
        with tarfile.open(fileobj=temp, mode="r:gz") as archive:
            for obj in archive:
                path = Path(obj.name)
                assert obj.isfile() and len(path.parts) == 1 and path.name.endswith(".result.json")
                content = archive.extractfile(obj).read()
                dest = target / path.name
                if dest.exists():
                    assert dest.read_bytes() == content
                else:
                    dest.write_bytes(content)
    cases = list(map(json.loads, (f/"states.jsonl").open()))
    identities = read(f/"identity-audit.json")["details"]
    metadata = {r["sha"]:r for r in read(f/"blind-cases.json")} if (f/"blind-cases.json").exists() else {}
    assert read(f/"frame.json")["frame_sha256"] == digest(f/"states.jsonl")
    totals = dict(registered=len(cases), eligible_by_identity=0, completed=0, errors=0, pending=0, zero_confirmed=0,
                  over_five=0, eligible=0, currently_listed_eligible=0)
    methods = ["focused", "astra-code", "astra-module", "astra-shard-module"]
    for variant in ("diff-edits", "diff-sides"):
        if (f / variant).is_dir():
            methods.append(variant)
    rows, exported = [], []
    for c in cases:
        s = c["sha"]
        row = build_record(f, {k: c[k] for k in ("sha","pr","branch","base_branch","base_tip")}, methods)
        exported.append(row)
        row["identity"] = identities[s]
        if identities[s]["issues"]:
            continue
        totals["eligible_by_identity"] += 1
        path = target / (s + ".result.json")
        if not path.exists():
            totals["pending"] += 1
            continue
        raw = read(path)
        assert all(raw[k] == c[k] for k in ("sha","pr","branch","base_tip"))
        row["replay"] = {k: raw[k] for k in ("base","positive","stable","base_status","failed","n","tested","full","n_other") if k in raw}
        if raw.get("error"):
            row["replay"]["error"] = True
            totals["errors"] += 1
            continue
        assert raw["n"] == raw["tested"] and raw["full"]
        totals["completed"] += 1
        gold = set(raw["positive"])
        assert gold == {p for p in raw["stable"] if raw["base_status"][p] == "pass"}
        if not gold:
            totals["zero_confirmed"] += 1
        elif len(gold) > 5:
            totals["over_five"] += 1
        else:
            totals["eligible"] += 1
            totals["currently_listed_eligible"] += identities[s]["head_currently_listed"]
            if s in metadata:
                assert metadata[s]["merge_base"] == raw["base"] and metadata[s]["n_universe_run"] == raw["n"]
            scores = verify_hits(row, gold) if "inventory" in row else {}
            rows.append(dict(sha=s, pr=c["pr"], cohort="stacked", known=sorted(gold), inventory=raw["n"], files=scores))
    paired = {}
    for ref in methods[1:]:
        sub = [r for r in rows if "focused" in r["files"] and ref in r["files"]]
        paired[ref] = dict(paired=len(sub), methods={m:dict(caught=[sum(r["files"][m][j]>0 for r in sub) for j in range(3)],
            files=[sum(r["files"][m][j] for r in sub) for j in range(3)]) for m in ("focused",ref)})
    challengers = {}
    for model in ("diff-edits", "diff-sides"):
        if model not in methods:
            continue
        sub = [r for r in rows if model in r["files"] and "astra-shard-module" in r["files"]]
        challengers[model] = dict(paired=len(sub), methods={m: dict(caught=[sum(r["files"][m][j]>0 for r in sub) for j in range(3)],
            files=[sum(r["files"][m][j] for r in sub) for j in range(3)]) for m in (model, "astra-shard-module")})
    write_jsonl(f/"stacked-ci-export.jsonl.gz",exported)
    result = dict(as_of=now.isoformat(), cohorts={"stacked":dict(flow=totals, comparisons=paired,qualified_challengers=challengers)}, per_change=rows,
                  interpretation="The registered head branches form one connected stack. Each target is the immutable workflow's base, including feature branches. Outcomes do not supply independent evidence across three stacks.")
    args.out.write_text(json.dumps(result, indent=2)+"\n")
    print(totals, paired, flush=True)


if __name__ == "__main__":
    main()
