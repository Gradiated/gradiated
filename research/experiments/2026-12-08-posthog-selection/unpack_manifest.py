"""Reconstruct the original compact all-file and sampled training inputs from a public clone."""
import argparse
import gzip
import json
from pathlib import Path
import subprocess
import sys

p=argparse.ArgumentParser()
p.add_argument("repo",type=Path,help="PostHog Git repository with the manifest commit and base objects")
p.add_argument("out",type=Path)
p.add_argument("--split",choices=["train","pointwise","october","retrospective"],required=True)
a=p.parse_args()
here=Path(__file__).parent
rows=[]
inventory=[]
with gzip.open(here/"replay_manifest.jsonl.gz","rt") as fp:
    for row in map(json.loads,fp):
        if row["split"]!=("train" if a.split=="pointwise" else a.split): continue
        paths=row.pop("paths")
        sample=row.pop("pointwise_sample",None)
        if a.split=="pointwise":
            paths=sample
            row["n_universe_run"]=len(paths)
        assert len(paths)==row["n_universe_run"] and set(row["gold"])<=set(paths)
        inventory.append({"sha":row["sha"],"paths":paths})
        rows.append(row)
a.out.mkdir(exist_ok=True,parents=True)
cases=a.out/"cases.json"
universes=a.out/"universes.jsonl"
cases.write_text(json.dumps(rows))
universes.write_text("".join(json.dumps(r)+"\n" for r in inventory))
subprocess.run([sys.executable,str(here/"compact_inputs.py"),str(a.repo),str(cases),str(universes),str(a.out/"inputs")],check=True)
if len(list((a.out/"inputs").glob("*.json.gz")))!=len(rows):
    raise SystemExit("Some Git objects are missing. Check the build output and fetch the corresponding public commits.")
