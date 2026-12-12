"""Score complete test inventories against coverage profiles with a frozen sub-1B encoder."""
import argparse
import gzip
import json
from pathlib import Path

import numpy as np
import torch
from dense_rank import compare_chunks,load_documents


def main():
    p=argparse.ArgumentParser()
    p.add_argument("profiles",type=Path);p.add_argument("queries",type=Path)
    p.add_argument("--partition",type=int,required=True);p.add_argument("--parts",type=int,default=3)
    a=p.parse_args();torch.set_num_threads(2);root=a.profiles
    bank=load_documents(root/"encoded/nomic")
    ids=json.loads((root/"ids.json").read_text())
    cases=json.loads((root/"changes.json").read_text())
    dest=root/"dense-scores";dest.mkdir(exist_ok=True)
    for sha,state in sorted(cases.items()):
        if int(sha[:8],16)%a.parts!=a.partition:continue
        target=dest/(sha+".npz")
        phase=state["phase"];snap=state["snapshot"]
        qfile=a.queries/"encoded/nomic"/phase/(sha+".npy")
        meta=a.queries/phase/(sha+".json.gz")
        if target.is_file() or not qfile.is_file() or not meta.is_file():continue
        with gzip.open(meta,"rt") as fp:paths=json.load(fp)["paths"]
        lookup=ids.get(snap,{})
        known=[i for i,p in enumerate(paths) if p in lookup]
        values=np.zeros((len(paths),3),dtype=np.float32)
        measured=np.zeros(len(paths),dtype=bool)
        if known:
            docs=[bank[lookup[paths[i]]] for i in known];q=torch.from_numpy(np.load(qfile)).to("cuda").float()
            with torch.inference_mode():values[known]=compare_chunks(q,docs).cpu().numpy()
            measured[known]=True
        assert np.isfinite(values).all()
        tmp=target.with_suffix(".tmp.npz")
        np.savez_compressed(tmp,paths=paths,values=values,measured=measured);tmp.replace(target)


if __name__=="__main__":main()
