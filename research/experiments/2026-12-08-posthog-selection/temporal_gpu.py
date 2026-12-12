"""Remap immutable document embeddings to the earlier training horizon."""
import json
from pathlib import Path

src=Path("dense");dest=Path("temporal/dense")
s=json.loads(Path("temporal/gpu-input.json").read_text())
def link(a,b):
    b.parent.mkdir(exist_ok=True,parents=True)
    if not b.exists(): b.symlink_to(a.resolve())
for name in ("models","encoded"): link(src/name,dest/name)
for phase,ids in s["shas"].items():
    for sha in ids:
        link(src/s["sources"][phase]/(sha+".json.gz"),dest/phase/(sha+".json.gz"))
        if phase=="train":
            link(src/"rank/nomic/raw/train"/(sha+".npz"),dest/"rank/nomic/raw/train"/(sha+".npz"))
(dest/"folds.json").write_text(json.dumps(s["folds"]))
(dest/"training-gold.json").write_text(json.dumps(s["training_gold"]))
