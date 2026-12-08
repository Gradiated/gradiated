"""Measure resident CPU path encoding and an untuned term-overlap control on identical path features."""
import argparse
import json
import os
from pathlib import Path
import time

import numpy as np
from scipy import sparse
import torch
from path_tower import Tower,TABLE,load,path_ids,source_ids


def terms(sequences):
    indptr=[0];cols=[]
    for row in sequences:
        cols.extend(row);indptr.append(len(cols))
    mat=sparse.csr_matrix((np.ones(len(cols),dtype=np.float32),np.asarray(cols),np.asarray(indptr)),shape=(len(sequences),TABLE))
    mat.sum_duplicates()
    norm=np.sqrt(np.asarray(mat.multiply(mat).sum(1)).reshape(-1))
    return mat.multiply((1/np.maximum(norm,1e-8))[:,None]).tocsr()


@torch.inference_mode()
def main():
    parser=argparse.ArgumentParser(description=__doc__);parser.add_argument("data",type=Path);parser.add_argument("model",type=Path)
    a=parser.parse_args();aff=sorted(os.sched_getaffinity(0))[88:92];assert len(aff)==4
    os.sched_setaffinity(0,aff);torch.set_num_threads(4);torch.set_num_interop_threads(1)
    assert not torch.cuda.is_available()
    for scope in ("full","temporal"):
        rows=load(a.data/(scope+".json.gz"))
        names=sorted({p for r in rows for p in r["paths"]});index={p:i for i,p in enumerate(names)}
        docs=terms([path_ids(p) for p in names])
        for r in rows:
            out=a.model/scope/"lexical"/r["phase"];out.mkdir(parents=True,exist_ok=True)
            query=terms([source_ids(tuple(r["src"]))]);score=(docs@query.T).toarray().ravel()
            ids=[index[p] for p in r["paths"]];np.savez_compressed(out/(r["sha"]+".npz"),scores=score[ids])
        if scope!="full":continue
        cases=[r for r in rows if r["phase"]=="retro"];names=sorted({p for r in cases for p in r["paths"]});index={p:i for i,p in enumerate(names)}
        timing={}
        for epoch in (0,2,8):
            model=Tower();model.load_state_dict(torch.load(a.model/("pretrained.pt" if epoch==0 else f"full/fold--1/epoch-{epoch}.pt"),weights_only=True,map_location="cpu"));model.eval()
            path_ids.cache_clear();source_ids.cache_clear()
            start=time.monotonic();bank=torch.cat([model([path_ids(p) for p in names[i:i+512]],"doc") for i in range(0,len(names),512)])
            loaded=time.monotonic()-start;seconds=[]
            for r in cases:
                start=time.monotonic();q=model([source_ids(tuple(r["src"]))],"query")
                i=torch.tensor([index[p] for p in r["paths"]]);values=(q@bank[i].T)[0].numpy()
                order=np.argsort(-values,kind="stable");elapsed=time.monotonic()-start
                with np.load(a.model/f"full/fold--1/epoch-{epoch}/retro"/(r["sha"]+".npz")) as stored:
                    diff=float(np.max(abs(stored["scores"]-values)))
                seconds.append(dict(sha=r["sha"],files=len(order),seconds=elapsed,max_gpu_difference=diff))
            timing[str(epoch)]=dict(index_seconds=loaded,unique_test_paths=len(names),index_bytes=bank.element_size()*bank.numel(),
                               p50_seconds=float(np.median([r["seconds"] for r in seconds])),p95_seconds=float(np.percentile([r["seconds"] for r in seconds],95)),
                               largest_absolute_gpu_difference=max(r["max_gpu_difference"] for r in seconds),changes=len(seconds))
        (a.model/"resident-cpu.json").write_text(json.dumps(dict(logical_cpus=aff,epochs=timing),indent=2))


if __name__=="__main__":main()
