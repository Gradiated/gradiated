"""Freeze an edited-diff challenger from forward scores before the stacked-PR comparison opens."""
import argparse
import datetime as dt
import json
from pathlib import Path
from freeze_campaign import digest


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("night", type=Path)
    parser.add_argument("model", choices=("diff-edits","diff-sides"))
    args=parser.parse_args()
    n=args.night
    out=n/(args.model+"-lock")
    now=dt.datetime.now(dt.timezone.utc)
    assert now<dt.datetime(2026,12,8,6,33,tzinfo=dt.timezone.utc) and not (n/"stacked-ci/opened").exists()
    dev=json.loads((n/"temporal/night"/("portfolio-"+args.model)/"metrics.json").read_bytes())["results"]["dev"]
    assert dev["changes"]==80 and dev["caught"][0]>61 and dev["caught"][1]>=71
    base=n/("query-eval-"+args.model)/"decision.json";portfolio=n/("portfolio-"+args.model)/"decision.json"
    epoch=json.loads(base.read_bytes())["selected"][0]
    adapter=n/"remote/hard-queries"/("full-"+args.model)/"fold--1"/f"adapter-{epoch}"
    files=[base,portfolio,adapter/"adapter_model.safetensors",adapter/"adapter_config.json",n/"stacked-ci/frame.json",n/"stacked-ci/states.jsonl",n/"stacked-ci/identity-audit.json"]
    w=Path(__file__).parent
    spec=dict(model=args.model,locked_at=now.isoformat(),forward_development=dev,original_primary="portfolio-failure-focused",reference="astra-shard-module",
              independent_sample="Three separately registered PR heads in one connected stack, sealed until 07:37 Berlin. Previously opened CI and repair outcomes are diagnostic for this challenger.",
              files={str(p.relative_to(n)):digest(p) for p in files},scripts={name:digest(w/name) for name in ("query_tune.py","infer_code_query.py","select_tests.py","score_dense.py","portfolio.py")})
    out.mkdir(exist_ok=True)
    dest=out/"lock.json"
    if dest.exists():
        old=json.loads(dest.read_bytes())
        assert old["files"]==spec["files"] and old["scripts"]==spec["scripts"]
    else:dest.write_text(json.dumps(spec,indent=2)+"\n")
    print(args.model,dev["caught"],flush=True)


if __name__=="__main__":
    main()
