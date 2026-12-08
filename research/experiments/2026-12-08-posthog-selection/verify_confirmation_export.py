"""Recompute every reported paired file count from exported ranks, inventories and confirmed outcomes."""
import argparse
import gzip
import json
from pathlib import Path


def load_rows(path):
    with gzip.open(path,"rt") as fp:return list(map(json.loads,fp))


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    for name in ("export","initial","followon","out"):parser.add_argument(name,type=Path)
    a=parser.parse_args();d=a.export
    meta={r["sha"]:r for r in load_rows(d/"changes.jsonl.gz")}
    outcomes=load_rows(d/"replay-outcomes.jsonl.gz")
    ranks={};aggregates={}
    for phase,panel in (("initial",a.initial),("followon",a.followon)):
        for comparison in ("primary","ref-module-astra","astra-code"):
            report=json.loads((panel/(comparison+".json")).read_bytes())
            for group,part in report.items():
                counts={}
                for row in part.get("per_change",[]):
                    s=row["sha"];m=meta[s];paths=m["inventory_files"];gold=set(row["gold"])
                    assert m["pr"]==row["pr"] and phase+"/"+group in m["cohorts"]
                    records=[r for r in outcomes if r["sha"]==s and r["phase"]==phase and not r.get("replay_error")
                             and set(r.get("positive",[]))==gold and all(p in r["stable"] and r["base_status"][p]=="pass" for p in gold)]
                    assert records and all(r["base"]==m["merge_base"] for r in records)
                    for method,expected in row["files"].items():
                        if method not in ranks:
                            ranks[method]={r["sha"]:r["ranking"] for r in load_rows(d/(method+".jsonl.gz"))}
                        indices=ranks[method][s]
                        assert len(set(indices))==len(indices) and all(0<=i<len(paths) for i in indices)
                        selected=[paths[i] for i in indices]
                        found=[len(gold&set(selected[:max(1,int(len(paths)*b))])) for b in (.01,.05,.10)]
                        assert found==expected
                        counts.setdefault(method,[]).append(found)
                metrics={m:dict(caught=[sum(v[j]>0 for v in obs) for j in range(3)],files=[sum(v[j] for v in obs) for j in range(3)]) for m,obs in counts.items()}
                for m,vals in metrics.items():
                    assert vals["caught"]==part["metrics"][m]["caught"] and vals["files"]==part["metrics"][m]["files"]
                aggregates[phase+"/"+comparison+"/"+group]=dict(paired=part["paired"],metrics=metrics)
    a.out.write_text(json.dumps(dict(registered_changes=len(meta),exported_attempts=len(outcomes),comparisons=aggregates,
        scope="For every eligible paired row in the named reports, confirmed the repeated head failures and passing base from the exported public CI replays and independently recounted shortlist hits from the exported inventory indexes."),indent=2)+"\n")


if __name__=="__main__":main()
