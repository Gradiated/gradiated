"""Reconstruct the dataset that was available before September and reserve whole later branches."""
import argparse
from collections import Counter
import json
from pathlib import Path
import random


def link(src,dst):
    dst.parent.mkdir(exist_ok=True,parents=True)
    if not dst.exists(): dst.symlink_to(src.resolve())


def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("data",type=Path);parser.add_argument("out",type=Path)
    args=parser.parse_args()
    data=args.data;n=data/"night";out=args.out;root=out/"night"
    training=json.loads((n/"mining/cases.json").read_text())
    sep=[r for r in training if r["day"][:7]=="2026-09"]
    octs=json.loads((data/"resume/qwen-ft/dev/cases.json").read_text())
    protected={r["branch"] for r in sep+octs}
    early=[r for r in training if r["day"]<"2026-09-01" and r["branch"] not in protected]
    assert max(r["day"] for r in early)<min(r["day"] for r in sep)<min(r["day"] for r in octs)
    phases={"train":early,"dev":sep,"retro":octs}
    source={"train":"train","dev":"train","retro":"dev"}
    dirs={"train":root/"mining","dev":out/"resume/qwen-ft/dev","retro":out/"resume/allfiles"}
    for stage,rows in phases.items():
        dest=dirs[stage]; dest.mkdir(exist_ok=True,parents=True)
        (dest/"cases.json").write_text(json.dumps(rows))
        src=n/"mining" if stage in ("train","dev") else data/"resume/qwen-ft/dev"
        for c in rows:
            name=c["sha"]+".json.gz"
            link(src/"inputs"/name,dest/"inputs"/name)
            link(n/"dense"/source[stage]/name,root/"dense"/stage/name)
            for family in ("nomic",):
                link(n/"remote/dense/rank"/family/"raw"/source[stage]/(c["sha"]+".npz"),
                     root/"raw"/family/"raw"/stage/(c["sha"]+".npz"))
    for name in ("portable/cache","dependencies","coverage-features","symbol-graph"):
        link(n/name,root/name)
    branches=sorted({r["branch"] for r in early}); random.Random(4809).shuffle(branches)
    by={b:i%3 for i,b in enumerate(branches)}
    folds={r["sha"]:by[r["branch"]] for r in early}
    (root/"choice").mkdir(exist_ok=True,parents=True)
    (root/"choice/folds.json").write_text(json.dumps(folds))
    spec=dict(sources=source,shas={k:[r["sha"] for r in v] for k,v in phases.items()},folds=folds,
              training_gold={r["sha"]:r["gold"] for r in early})
    (out/"gpu-input.json").write_text(json.dumps(spec))
    report=dict(cutoff="2026-09-01",available_before=sum(r["day"]<"2026-09-01" for r in training),used_before=len(early),
                unique_training_branches=len(branches),september=len(sep),october=len(octs),
                training_months=dict(Counter(r["day"][:7] for r in early)),shared_training_validation_branches=0)
    (out/"split.json").write_text(json.dumps(report,indent=2))
    print(report,flush=True)


if __name__=="__main__":
    main()
