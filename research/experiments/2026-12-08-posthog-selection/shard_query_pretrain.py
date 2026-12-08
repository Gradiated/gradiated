"""Pretrain query LoRA from observed failed shards without assigning per-file fail labels."""
import argparse
import gzip
import json
from pathlib import Path
import random

import numpy as np
from peft import get_peft_model,LoraConfig
from scipy.stats import rankdata
import torch
from transformers import AutoModel,AutoTokenizer
from dense_rank import compare_chunks,load_documents
from graph_heuristic import score
from query_tune import Queries


def main():
    p=argparse.ArgumentParser()
    for arg in ("root","out"):p.add_argument(arg,type=Path)
    a=p.parse_args();a.out.mkdir(exist_ok=True,parents=True)
    root=a.root;rng=random.Random(3107);torch.manual_seed(249);torch.set_num_threads(2)
    base=root/"models/nomic";tok=AutoTokenizer.from_pretrained(base,local_files_only=True)
    net=get_peft_model(AutoModel.from_pretrained(base,trust_remote_code=True,torch_dtype=torch.bfloat16,local_files_only=True).cuda(),
                       LoraConfig(r=8,lora_alpha=16,lora_dropout=.05,target_modules=["Wqkv","out_proj"]))
    assert sum(p.numel() for p in net.parameters())<1_000_000_000
    bank=load_documents(root/"encoded/nomic");queries=Queries(tok)
    labels=json.loads((root/"labels.json").read_text());data={}
    for s,k in labels.items():
        p=root/"corpus"/(s+".json.gz")
        with gzip.open(p,"rt") as fp:r=json.load(fp)
        with np.load(root/"dependencies"/(s+".npz")) as fp:
            assert fp["paths"].tolist()==r["paths"]
            graph=score(fp["x"])["symbol_diffusion"]
        n=len(r["paths"]);cut=max(1,int(.01*n))
        offset=np.log((n+cut)/(rankdata(-graph)+cut))
        assignment=np.asarray(k["assigned"])
        assert len(assignment)==n and set(assignment)==set(range(1,k["shard_count"]+1))
        data[s]=dict(path=p,docs=[bank[i] for i in r["document_ids"]],prior=torch.as_tensor(offset,device="cuda",dtype=torch.float32),
                     slices=[torch.as_tensor(np.flatnonzero(assignment==j),device="cuda") for j in k["failed"]])
    optimizer=torch.optim.AdamW((p for p in net.parameters() if p.requires_grad),lr=5e-5,weight_decay=.03)
    order=sorted(data)
    for epoch in range(1,6):
        rng.shuffle(order);net.train();losses=[]
        for start in range(0,len(order),5):
            batch=order[start:start+5];optimizer.zero_grad(set_to_none=True)
            for s in batch:
                r=data[s];full=queries.chunks(r["path"])
                sampled=[0]+rng.sample(list(range(1,len(full))),min(2,len(full)-1))
                q=queries.encode(net,[full[i] for i in sampled])
                scores=compare_chunks(q,r["docs"])
                z=24*(.4*scores[:,0]+.6*scores[:,2])+r["prior"]
                loss=torch.logsumexp(z,0)-torch.stack([torch.logsumexp(z[index],0) for index in r["slices"]]).mean()
                (loss/len(batch)).backward();losses.append(float(loss.detach()))
            torch.nn.utils.clip_grad_norm_(net.parameters(),1.)
            optimizer.step()
        print(epoch,len(order),float(np.mean(losses)),flush=True)
    net.save_pretrained(a.out/"adapter-5")
    (a.out/"completed.json").write_text(json.dumps(dict(epochs=5,changes=len(data),parameters=sum(p.numel() for p in net.parameters()))))


if __name__=="__main__":main()
