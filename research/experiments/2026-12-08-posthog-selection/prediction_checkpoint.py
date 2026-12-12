"""Attest to every available prediction for a registered panel before the scheduled opening."""
import argparse
import datetime as dt
import json
from pathlib import Path

from freeze_campaign import digest, encode, predict_dir


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("night",type=Path);parser.add_argument("kind",choices=("followon","package","stacked"))
    parser.add_argument("out",type=Path);a=parser.parse_args();n=a.night
    now=dt.datetime.now(dt.timezone.utc)
    if a.kind=="followon":
        assert now<dt.datetime(2026,12,8,5,45,tzinfo=dt.timezone.utc) and not (n/"opened-followon").exists()
        f=n/"fresh-v2"; frame=n/"finalist-lock/followon.json"
        registry={r["sha"] for group in json.loads(frame.read_bytes())["cohorts"].values() for r in group}
        methods=["portfolio-failure-focused","portfolio-initialized","trace-challenger","astra-code","astra-shard","ref-module-astra",
                 "astra-shard-module","mix-coverage-cpu","dependency_tree","ref-module-structural"]
    else:
        minute = 37 if a.kind == "stacked" else 15
        f = n / ("stacked-ci" if a.kind == "stacked" else "package-panel")
        assert now < dt.datetime(2026,12,8,6,minute,tzinfo=dt.timezone.utc) and not (f/"opened").exists()
        frame=f/"states.jsonl"
        registry={r["sha"] for r in map(json.loads,frame.open())}
        if (f/"ci-supplement.jsonl").exists():registry.update(r["sha"] for r in map(json.loads,(f/"ci-supplement.jsonl").open()))
        methods=(["focused","diff-edits","diff-sides","astra-code","astra-module","astra-shard-module"] if a.kind == "stacked" else
                 ["focused","package-model","astra-code","astra-module","package-astra"])
    inputs={s:digest(f/"inputs"/(s+".json.gz")) for s in sorted(registry) if (f/"inputs"/(s+".json.gz")).is_file()}
    predictions={}
    for m in methods:
        root=predict_dir(f,m) if a.kind=="followon" else f/m
        predictions[m]={s:digest(root/(s+".json")) for s in inputs if (root/(s+".json")).is_file()}
    a.out.mkdir(exist_ok=False,parents=True)
    (a.out/"predictions.json").write_bytes(encode(dict(inputs=inputs,predictions=predictions)))
    stress={}
    if a.kind=="followon":
        for m in ("portfolio-focused","portfolio-replay","coverage-astra","dependency_tree-control","structural-control"):
            stress[m]={p.stem:digest(p) for p in (n/"inverse-stress"/m).glob("*.json")}
        (a.out/"stress-predictions.json").write_bytes(encode(stress))
    audit=dict(locked_at=now.isoformat(),panel=a.kind,frame_sha256=digest(frame),registered=len(registry),inputs=len(inputs),
               predictions={m:len(d) for m,d in predictions.items()},stress={m:len(d) for m,d in stress.items()},
               predictions_sha256=digest(a.out/"predictions.json"))
    (a.out/"audit.json").write_text(json.dumps(audit,indent=2));print(audit,flush=True)


if __name__=="__main__":main()
