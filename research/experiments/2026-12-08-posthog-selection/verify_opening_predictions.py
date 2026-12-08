"""Verify the second preopening checkpoint and measure its overlap with eligible predictions."""
import argparse
import datetime as dt
import json
from pathlib import Path
from freeze_campaign import digest,predict_dir


def read(path):return json.loads(path.read_bytes())


def main():
    parser=argparse.ArgumentParser(description=__doc__);parser.add_argument("night",type=Path)
    parser.add_argument("panel",choices=("followon","package","stacked"));parser.add_argument("report",type=Path);parser.add_argument("out",type=Path)
    a=parser.parse_args();n=a.night;checkpoint=n/(a.panel+"-preopening")
    cutoff=dt.datetime(2026,12,8,5 if a.panel=="followon" else 6,{"followon":45,"package":15,"stacked":37}[a.panel],tzinfo=dt.timezone.utc)
    assert dt.datetime.now(dt.timezone.utc)>=cutoff
    audit=read(checkpoint/"audit.json");spec=read(checkpoint/"predictions.json")
    assert dt.datetime.fromisoformat(audit["locked_at"])<cutoff and audit["predictions_sha256"]==digest(checkpoint/"predictions.json")
    archive=read(n/(a.panel+"-preopening-archive")/"verified.json")
    assert archive["verified_bytes"]>0
    f=n/{"followon":"fresh-v2","package":"package-panel","stacked":"stacked-ci"}[a.panel]
    for sha,sha256 in spec["inputs"].items():
        assert digest(f/"inputs"/(sha+".json.gz"))==sha256
    for m,objects in spec["predictions"].items():
        folder=predict_dir(f,m) if a.panel=="followon" else f/m
        for sha,sha256 in objects.items():assert digest(folder/(sha+".json"))==sha256
    if a.panel=="followon":
        for m,objects in read(checkpoint/"stress-predictions.json").items():
            for sha,sha256 in objects.items():assert digest(n/"inverse-stress"/m/(sha+".json"))==sha256
    raw=read(a.report);summary={}
    if a.panel=="followon":
        for key,group in raw.items():
            paired={r["sha"] for r in group.get("per_change", [])}
            eligible=paired|set(group["eligible_without_predictions"])
            m="portfolio-failure-focused";ref="astra-shard-module"
            summary[key]=dict(eligible=len(eligible),paired=len(paired),paired_both_preopening=len(paired&set(spec["predictions"][m])&set(spec["predictions"][ref])),
                              eligible_preopening_by_method={k:len(eligible&objects.keys()) for k,objects in spec["predictions"].items()})
    else:
        for cohort in raw["cohorts"]:
            obs={r["sha"] for r in raw["per_change"] if r["cohort"]==cohort}
            summary[cohort]=dict(eligible=len(obs),eligible_preopening_by_method={k:len(obs&objects.keys()) for k,objects in spec["predictions"].items()})
    a.out.write_text(json.dumps(dict(preopening=audit,verified_archive=archive,eligible_coverage=summary),indent=2)+"\n")


if __name__=="__main__":main()
