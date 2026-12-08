"""Commit to the finalist and named holdout cohorts before opening their replay outcomes."""
import argparse
import datetime as dt
import hashlib
import json
from pathlib import Path

HERE=Path(__file__).resolve().parent
SOURCES={
    "ci_full":["fresh-states","fresh-rollup"],
    "ci_forward_reserve":["forward-reserve"],
    "random_recent":["random-recent"],
    "october_checks":["october-check-states"],
    "october_replication":["october-replication"],
    "repair_parents":["repair-parents"],
    "edit_full":["fresh-edit-full"],
    "edit_targeted":["fixup-states"],
    "repair_followon":["repair-followon-parents"],
    "frontend_repair_targeted":["frontend-repair-parents"],
    "frontend_repair_full":["frontend-repair-parents"],
}
REFERENCE="astra-shard-module"


def digest(path):
    with path.open("rb") as fp: return hashlib.file_digest(fp,"sha256").hexdigest()


def encode(obj):
    return json.dumps(obj,sort_keys=True,separators=(",",":")).encode()


def predict_dir(fresh,key):
    return fresh/key/"fresh" if key.startswith("portfolio-") else fresh/key


def dataset(n,phase):
    audit=json.loads((n/"branch-audit.json").read_text())["details"]
    cohorts={}
    for name,sources in SOURCES.items():
        if (phase=="followon")!=(name in {"repair_followon","frontend_repair_targeted","frontend_repair_full"}):continue
        rows={}
        for src in sources:
            for r in map(json.loads,(n/(src+".jsonl")).open()):
                sha=r["sha"];pr=r["pr"]
                rows[sha]=dict(sha=sha,pr=pr,branch=r["branch"],base_tip=r["base_tip"],created=r["created"],source=r["src"])
                if "sampled_tests" in r:rows[sha]["sampled_tests"]=r["sampled_tests"]
        cohorts[name]=[rows[k] for k in sorted(rows)]
    ids={str(r["pr"]) for group in cohorts.values() for r in group}
    return dict(cohorts=cohorts,audit={k:audit[k] for k in sorted(ids)})


def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("night",type=Path);parser.add_argument("out",type=Path)
    parser.add_argument("--preview",action="store_true")
    args=parser.parse_args();n=args.night;f=n/"fresh-v2";t=n/"temporal/night";now=dt.datetime.now(dt.timezone.utc)
    if not args.preview and now<dt.datetime(2026,12,8,4,tzinfo=dt.timezone.utc):parser.error("The primary freeze starts at 05:00 Berlin")
    if args.out.exists():parser.error("The freeze directory must be new")
    candidates={}
    for p in sorted(t.glob("*/metrics.json")):
        name=p.parent.name
        if not (name.startswith(("portfolio-","expert-","native-prior-")) or name in {"cochange-portfolio","mix-coverage-cpu"}) or name.endswith("-full"):continue
        complete=n/name/"metrics.json"
        if not complete.exists():continue
        before=json.loads(p.read_text()).get("results",{})
        full=json.loads(complete.read_text()).get("results",{})
        if not all(k in before and k in full for k in ("train","dev","retro")): continue
        # The forwarding horizons are Jun-Aug -> Sep,Oct and Jun-Sep -> Oct,Nov-Dec.
        assert before["dev"].get("changes",80)==80 and before["retro"].get("changes",16)==16
        columns=[before["dev"]["caught"][0]+before["retro"]["caught"][0],full["train"]["caught"][0],before["dev"]["caught"][1]]
        # Only candidates independently reproducible from the supplied model bundle and CLI qualify.
        deployable=name in {"portfolio-replay-only","portfolio-initialized","mix-coverage-cpu"}
        if name in {"portfolio-failure-focused","portfolio-graph-negative","portfolio-large-warm"}:
            kind=name.removeprefix("portfolio-")
            encoder=n/("query-eval-"+kind)/"decision.json"
            if encoder.exists():
                epoch=json.loads(encoder.read_text())["selected"][0]
                weights=n/"remote/query-adapters"/kind/"fold--1"/f"adapter-{epoch}"/"adapter_model.safetensors"
                deployable=weights.is_file() and (n/name/"decision.json").is_file()
        candidates[name]=dict(selection_key=columns,deployable=deployable,forward_september=before["dev"]["caught"],
            forward_october=before["retro"]["caught"],full_training_oof=full["train"]["caught"],original_retrospective=full["retro"]["caught"],
            metrics_sha256=[digest(p),digest(complete)])
    eligible={k:v for k,v in candidates.items() if v["deployable"]}
    primary=max(eligible,key=lambda k:(eligible[k]["selection_key"],int(k=="mix-coverage-cpu")))
    secondary=max(eligible,key=lambda k:(eligible[k]["original_retrospective"][0],eligible[k]["selection_key"]))
    assert all(not v["deployable"] or v["selection_key"]<=eligible[primary]["selection_key"] for v in candidates.values())
    initial,follow=[dataset(n,phase) for phase in ("initial","followon")]
    assert not(set(initial["audit"])&set(follow["audit"]))
    methods=[primary,secondary,"dependency_tree",REFERENCE,"astra-shard","astra-code","ref-module-astra","mix-coverage-cpu"]
    weights={}
    for pat in ("portfolio-*/decision.json","mix-coverage-cpu/decision.json","query-eval-*/decision.json",
                "remote/query-adapters/*/fold--1/adapter-7/adapter_model.safetensors","remote/dense/models/nomic/snapshot.json",
                "slate-eval/budget-45.npz","graph-bag/ensemble.json","bag-symbol/ensemble.json","bag-profile/ensemble.json","bag-coverage/ensemble.json"):
        files=list(n.glob(pat));assert files
        for p in files:weights[str(p.relative_to(n))]=digest(p)
    weights["base_model"]=json.loads((n/"remote/dense/models/nomic/snapshot.json").read_text())["weights"]["model.safetensors"]
    catalog=json.loads((HERE/"artifacts.json").read_text())
    artifact=catalog["retrieval_and_coverage_models"]
    additional={k:v for k,v in catalog.items() if isinstance(v,dict) and k in {"structural_hard_negative_adapters","large_warm_adapter","cochange_models"}}
    scripts={p.name:digest(p) for p in sorted(HERE.glob("*.py"))}
    inputs={p.name.split(".")[0]:digest(p) for p in (f/"inputs").glob("*.json.gz")}
    preds={m:{p.stem:digest(p) for p in sorted(predict_dir(f,m).glob("*.json")) if p.stem in inputs} for m in set(methods)}
    stress=n/"inverse-stress"
    stress_preds={method:{p.stem:digest(p) for p in (stress/method).glob("*.json")} for method in
                  ("portfolio-focused","portfolio-replay","coverage-astra","dependency_tree-control","structural-control")}
    commitments=dict(inputs=inputs,predictions=preds,stress_predictions=stress_preds)
    args.out.mkdir(parents=True)
    for name,obj in [("initial",initial),("followon",follow),("predictions",commitments)]:
        (args.out/(name+".json")).write_bytes(encode(obj))
    result=dict(locked_at=now.isoformat(),preview=args.preview,primary_candidate=primary,reference=REFERENCE,
        retrospective_challenger=secondary,original_candidate="dependency_tree",original_reference="astra-code",supplemental_artifacts=additional,
        budgets=[.01,.05,.10],selection_evidence=candidates,artifact=artifact,weights=weights,scoring_scripts=scripts,
        denominator="Historical frontend Jest inventory at each PR head; budgets are max(1,floor(n*fraction)).",
        eligibility="1-5 unchanged test files fail by assertion twice at head and pass at merge base, PR/branch identity verified.",
        tie_break="Higher forward Sep+Oct 1% catch, full term branch-held-out 1%, Sep 5%, smaller parameter count. File rank ties use PCG64 seeded by CRC32 of the SHA.",
        reference_harness="Untuned Astra code excerpts for every file plus the same fixed current import diffusion and prior module coverage.",
        panels={k:digest(args.out/(k+".json")) for k in ("initial","followon","predictions")},
        references_also_reported=["astra-shard","astra-code","ref-module-astra"],
        stress_frame_sha256=digest(HERE/"inverse_stress_frame.json"),
        stress_eligibility_sha256=digest(n/"inverse-stress/eligible-prs.json"),
        prediction_commitments={m:len(v) for m,v in preds.items()})
    (args.out/"lock.json").write_text(json.dumps(result,indent=2))
    print(primary,secondary,eligible[primary]["selection_key"],"method availability",result["prediction_commitments"],flush=True)

if __name__=="__main__":main()
