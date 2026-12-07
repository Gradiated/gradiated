"""Create three deterministic, branch-disjoint training folds for out-of-fold stacking."""
import hashlib
import json
from pathlib import Path
import sys

training,mine,out=map(Path,sys.argv[1:])
cases=json.loads((training/"cases.json").read_text())
branches=sorted({r["branch"] for r in cases},key=lambda b:hashlib.sha256(("fold1:"+b).encode()).digest())
fold={b:i%3 for i,b in enumerate(branches)}
for index in range(3):
    root=out/f"fold-{index}"
    train=root/"train"
    tin=train/"inputs"
    val=root/"inputs"
    tin.mkdir(exist_ok=True,parents=True)
    val.mkdir(exist_ok=True,parents=True)
    selected=[]
    for r in cases:
        held=fold[r["branch"]]==index
        dest=val if held else tin
        folder=(mine if held else training)/"inputs"
        name=r["sha"]+".json.gz"
        assert (folder/name).is_file()
        if not (dest/name).exists():
            (dest/name).symlink_to((folder/name).resolve())
        if not held: selected.append(r)
    (train/"cases.json").write_text(json.dumps(selected))
    print("fold",index,"train",len(selected),"full held-out",len(cases)-len(selected))
(out/"folds.json").write_text(json.dumps(fold))
