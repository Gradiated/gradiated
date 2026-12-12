"""Summarize source- and behavior-supervised variants at the two independent training horizons."""
import argparse
import json
from pathlib import Path


def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("night",type=Path)
    parser.add_argument("out",type=Path)
    a=parser.parse_args()
    roots={"trained_through_august":a.night/"temporal/night","trained_through_september":a.night}
    result={"budgets":[.01,.05,.10],"horizons":{},"inverse_training":{},"adaptive_batch":{}}
    families=("replay-only","initialized","graph-negative","failure-focused","large-warm","distill-30","distill-70","inverse-initialized","shard-warm","archive-shard-warm")
    for period,root in roots.items():
        phases={}
        for family in families:
            for prefix in ("query-eval-","portfolio-"):
                name=prefix+family
                p=root/name/"metrics.json"
                if not p.exists():continue
                raw=json.loads(p.read_text())
                phases[name]={k:raw[k] for k in ("results","selected","standalone","prefix","continuation") if k in raw}
        p=root/"cochange-portfolio/metrics.json"
        if p.exists():
            raw=json.loads(p.read_text())
            phases["cochange-portfolio"]={k:raw[k] for k in ("results","prefix","continuation")}
        result["horizons"][period]=phases
        adaptive=json.loads((root/"conditional-budget/metrics.json").read_text())
        result["adaptive_batch"][period]={b:dict(winner=v["winner"],training=v["training"],
           phases={phase:{m:{k:u for k,u in row.items() if k!="by_sha"} for m,row in methods.items()} for phase,methods in v["phases"].items()})
           for b,v in adaptive.items()}
    for stage in sorted((a.night/"reverse-fixes/stages").iterdir()):
        if not (stage/"audit.json").exists():continue
        row=dict(audit=json.loads((stage/"audit.json").read_text()),arms={})
        for p in sorted(stage.glob("*/metrics.json")):
            raw=json.loads(p.read_text())
            row["arms"][p.parent.name]={k:raw[k] for k in ("chosen_graph_fraction","training_cases","weight_per_synthetic_change","october","retrospective")}
        result["inverse_training"][stage.name]=row
    result["phase_names"]={"trained_through_august":{"train":"June–August branch-held-out","dev":"September","retro":"October"},
                           "trained_through_september":{"train":"June–September branch-held-out","dev":"October","retro":"November–December retrospective"}}
    a.out.write_text(json.dumps(result,indent=2)+"\n")


if __name__=="__main__":
    main()
