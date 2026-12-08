"""Combine complete graph scores and a frozen small language model's shortlist decisions."""
import argparse
import json
from pathlib import Path
from choice_fusion import combine


def main():
    parser=argparse.ArgumentParser()
    for arg in ("parent","choice","decision","out"):
        parser.add_argument(arg,type=Path)
    args=parser.parse_args()
    args.out.mkdir(exist_ok=True,parents=True)
    spec=json.loads(args.decision.read_text())
    family=spec["chosen"]
    weight=spec["arms"][family]["weight"]
    for file in sorted(args.choice.glob("*.json")):
        dest=args.out/file.name
        if dest.exists():
            continue
        parent=json.loads((args.parent/file.name).read_text())
        choice=json.loads(file.read_text())
        scores=combine(parent,choice,weight)
        temp=dest.with_suffix(".tmp")
        temp.write_text(json.dumps(dict(sha=parent["sha"],paths=parent["paths"],scores=scores.tolist(),
                                        seconds=parent["seconds"]+choice["seconds"],dependency_computation_included=False)))
        temp.replace(dest)


if __name__=="__main__":
    main()
