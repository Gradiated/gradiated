"""Measure compact query-window budgets with the appropriate held-out or full-fit adapter."""
import argparse
import gzip
import json
from pathlib import Path

import numpy as np
from peft import PeftModel
import torch
from transformers import AutoModel,AutoTokenizer
from dense_rank import load_documents
from query_tune import Queries


def select_windows(length, cap):
    if cap>=length:return np.arange(length)
    return np.linspace(0,length-1,cap).round().astype(int)


@torch.inference_mode()
def main():
    parser=argparse.ArgumentParser(description=__doc__)
    for name in ("data","fit","out"):parser.add_argument(name,type=Path)
    parser.add_argument("--fold",type=int,required=True);parser.add_argument("--eval-phase",required=True)
    a=parser.parse_args();d=a.data;fold=a.fold;stage="train" if fold>=0 else a.eval_phase
    out=a.out/stage;out.mkdir(parents=True,exist_ok=True)
    parts=json.loads((d/"folds.json").read_bytes());root=d/"models/nomic"
    tok=AutoTokenizer.from_pretrained(root,local_files_only=True);encoder=Queries(tok)
    base=AutoModel.from_pretrained(root,trust_remote_code=True,torch_dtype=torch.bfloat16,local_files_only=True).cuda().eval()
    model=PeftModel.from_pretrained(base,a.fit/f"fold-{fold}"/"adapter-7",is_trainable=False).eval()
    bank=load_documents(d/"encoded/nomic")
    for path in sorted((d/stage).glob("*.json.gz")):
        sha=path.name.split(".")[0];dest=out/(sha+".npz")
        if (fold>=0 and parts[sha]!=fold) or dest.exists():continue
        with gzip.open(path,"rt") as fp: item=json.load(fp)
        seq=encoder.chunks(path);windows=len(seq);files=len(item["paths"])
        vectors=[bank[k] for k in item["document_ids"]];docs=torch.cat(vectors)
        owner=torch.repeat_interleave(torch.arange(files,device="cuda"),torch.tensor([len(v) for v in vectors],device="cuda"),output_size=len(docs))
        caps=(4,8,16,32);where={cap:select_windows(windows,cap) for cap in caps}
        selected=np.unique(np.concatenate(list(where.values())));scores=[]
        for offset in range(0,len(selected),16):
            ix=selected[offset:offset+16];q=encoder.encode(model,[seq[i] for i in ix]);sim=(q.half()@docs.T).float()
            pooled=torch.full((len(ix),files),-2.,device="cuda").scatter_reduce(1,owner[None,:].expand_as(sim),sim,reduce="amax")
            scores.append(pooled.cpu().numpy())
        union=np.vstack(scores);values={f"cap_{c}":union[np.searchsorted(selected,ix)].max(axis=0) for c,ix in where.items()}
        assert all(v.shape==(files,) and np.isfinite(v).all() for v in values.values())
        tmp=dest.with_suffix(".tmp.npz");np.savez_compressed(tmp,windows=windows,**values);tmp.replace(dest)


if __name__=="__main__":main()
