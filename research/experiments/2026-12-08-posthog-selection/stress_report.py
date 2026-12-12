"""Measure registered, independently replayed inverse fixes after the stress panel opens."""
import argparse
from collections import Counter
import datetime as dt
import json
from pathlib import Path
import subprocess
import tarfile
import tempfile

from compare import measure
from fresh_report import permutation
from freeze_campaign import digest


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("night", type=Path)
    parser.add_argument("out", type=Path)
    parser.add_argument("--cached", action="store_true")
    args = parser.parse_args()
    now = dt.datetime.now(dt.timezone.utc)
    if now < dt.datetime(2026,12,8,5,45,tzinfo=dt.timezone.utc):
        parser.error("The November inverse-fix outcomes open at 06:45 Berlin")
    n = args.night
    stress = n / "inverse-stress"
    lock = json.loads((n / "finalist-lock/lock.json").read_text())
    verified = json.loads((n / "freeze-archive/verified.json").read_text())
    assert not lock["preview"] and verified["sha256"] == digest(n/"freeze-archive/retrieval-and-coverage.tar.gz")
    assert lock["stress_eligibility_sha256"] == digest(stress / "eligible-prs.json")
    assert lock["panels"]["predictions"] == digest(n / "finalist-lock/predictions.json")
    eligible = set(json.loads((stress / "eligible-prs.json").read_text()))
    meta = {r["sha"]:r for r in map(json.loads,(stress / "qualified-states.jsonl").open()) if r["pr"] in eligible}
    assert len(meta) == len(eligible)
    files = stress / "opened-outcomes"
    files.mkdir(exist_ok=True)
    if not args.cached:
        command = "cd ~/night/inverse-stress/outcomes && find . -maxdepth 1 -name '*.json' -print0 | tar --null -T - -czf -"
        with tempfile.TemporaryFile() as temp:
            subprocess.run(["tools/gradctl/gradctl","compute","ssh","--provider","nebius","tsel-exec-js6","--",command],
                           check=True,stdout=temp,timeout=240)
            temp.seek(0)
            with tarfile.open(fileobj=temp,mode="r:gz") as archive:
                for m in archive:
                    p = Path(m.name)
                    assert m.isfile() and len(p.parts) == 1 and len(p.stem) == 40
                    if p.stem not in meta: continue
                    data = archive.extractfile(m).read()
                    dest = files / p.name
                    if dest.exists(): assert dest.read_bytes() == data
                    else: dest.write_bytes(data)
    cases = {}
    for p in (stress/"changes").glob("*/cases.json"):
        row, = json.loads(p.read_text())
        assert row["gold"] == [] and row["sha"] == p.parent.name
        cases[row["merge_base"]] = row
    summary = Counter(planned=len(meta))
    examples = []
    data = []
    for fixed, m in sorted(meta.items()):
        p = files / (fixed + ".json")
        if not p.exists():
            summary["pending"] += 1
            continue
        r = json.loads(p.read_text())
        assert r["sha"] == fixed and r["pr"] == m["pr"]
        if "error" in r:
            summary["replay_error"] += 1
            continue
        summary["completed"] += 1
        positives = sorted(p for p in r["original"] if r["original"][p]=="pass" and
                           r["first"].get(p)==r["second"].get(p)=="fail" and r["restored"].get(p)=="pass")
        assert positives == sorted(set(r["positive"]))
        summary["observed_test_files"] += len(r["original"])
        summary["observed_failures"] += len(positives)
        summary["observed_failures_in_fix_tests"] += len(set(positives) & set(r["targets"]))
        if not positives:
            summary["zero_confirmed"] += 1
            continue
        summary["positive_changes"] += 1
        examples.append(dict(pr=r["pr"],fixed=fixed,positive=positives,inventory_files=len(r["inventory"])))
        if fixed not in cases: continue
        c = dict(cases[fixed],gold=positives,branch="pr-"+str(r["pr"]))
        assert c["n_universe_run"] == len(r["inventory"]) and set(positives) <= set(r["inventory"])
        data.append(c)
    primary_map={"portfolio-failure-focused":"portfolio-focused","portfolio-replay-only":"portfolio-replay"}
    main_method=primary_map.get(lock["primary_candidate"])
    methods=list(dict.fromkeys([m for m in (main_method,"portfolio-focused","portfolio-replay","coverage-astra","dependency_tree-control","structural-control") if m]))
    committed=json.loads((n/"finalist-lock/predictions.json").read_text()).get("stress_predictions",{})
    by_method = {}
    for m in methods:
        selected = [c for c in data if (stress/m/(c["sha"]+".json")).is_file()]
        if not selected:
            by_method[m]=dict(changes=0)
            continue
        prior=0
        for c in selected:
            sha=c["sha"]
            ref=committed.get(m,{}).get(sha)
            if ref:
                assert ref == digest(stress/m/(sha+".json"))
                prior+=1
        vals, counts=measure(selected,{m:stress/m})
        by_method[m]=dict(changes=len(selected),known_failing_files=vals["known_failures"],caught=(counts[m]>0).sum(0).tolist(),
                          files=counts[m].sum(0).tolist(),before_primary_freeze=prior)
    pairs={}
    for m in methods:
        if m=="coverage-astra": continue
        folders={k:stress/k for k in ("coverage-astra",m)}
        complete=[c for c in data if all((path/(c["sha"]+".json")).is_file() for path in folders.values())]
        if complete:
            v,counts=measure(complete,folders)
            delta=(counts[m]>0).astype(int)-(counts["coverage-astra"]>0).astype(int)
            pairs[m]=dict(**v,only_candidate=(delta>0).sum(0).tolist(),only_reference=(delta<0).sum(0).tolist(),
                          paired_permutation_p=permutation(delta,complete))
    result=dict(as_of=now.isoformat(),primary=main_method,reference="two-pass untuned Astra with import graph and prior module coverage",
                construction="Only production files reverted. Actual executed tests comprise the fix's enumerated co-edited tests, three nearby and three random controls. Candidate ranks cover the whole inventory.",
                availability=dict(summary),by_method=by_method,comparisons=pairs,confirmed=examples)
    args.out.parent.mkdir(exist_ok=True,parents=True)
    args.out.write_text(json.dumps(result,indent=2)+"\n")
    print(dict(summary),by_method,flush=True)


if __name__=="__main__":
    main()
