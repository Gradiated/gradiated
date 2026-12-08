"""Measure all available fixed-budget controls and candidates on the identical historical PRs."""
import argparse
import json
from pathlib import Path

from compare import measure
from fresh_report import permutation


def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("data",type=Path)
    parser.add_argument("out",type=Path)
    args=parser.parse_args()
    n=args.data/"night"
    report={}
    for phase,dataset in (("dev",args.data/"resume/qwen-ft/dev"),("retro",args.data/"resume/allfiles")):
        expected=json.loads((dataset/"cases.json").read_text())
        methods={"astra_sharded_coverage":n/("astra-shard-module-"+phase),"astra_sharded_text":n/("astra-shard-"+phase),
                 "astra_two_pass_coverage":n/("ref-module-astra-"+phase),"focused":n/"portfolio-failure-focused"/phase,
                 "initialized":n/"portfolio-initialized"/phase,"replay_only":n/"portfolio-replay-only"/phase}
        paired=[c for c in expected if all((d/(c["sha"]+".json")).is_file() for d in methods.values())]
        if not paired:
            report[phase]=dict(planned=len(expected),paired=0)
            continue
        result,counts=measure(paired,methods)
        result["planned"]=len(expected)
        result["paired"]=len(paired)
        result["paired_sha"]=[c["sha"] for c in paired]
        result["discordances"]={}
        for name,value in counts.items():
            diff=(value>0).astype(int)-(counts["astra_sharded_coverage"]>0).astype(int)
            result["discordances"][name]=dict(only_candidate=(diff>0).sum(axis=0).tolist(),
                only_reference=(diff<0).sum(axis=0).tolist(),
                paired_permutation_p=permutation(diff,[dict(pr=c["branch"]) for c in paired]))
        report[phase]=result
        print(phase,len(paired),{k:v["caught"] for k,v in result["metrics"].items()})
    args.out.write_text(json.dumps(report,indent=2)+"\n")


if __name__=="__main__":main()
