"""Index test windows with the fitted shared adapter and score previously unseen PRs."""
import argparse
import gzip
import json
from pathlib import Path
import sqlite3
import time
import zlib
import numpy as np
from peft import PeftModel
import torch
from transformers import AutoModel, AutoTokenizer
from dense_rank import compare_chunks, load_documents
from query_tune import Queries


def main():
    parser=argparse.ArgumentParser()
    for arg in ("dense","tokens","adapter","out","cache"):parser.add_argument(arg,type=Path)
    parser.add_argument("--epoch",type=int,required=True)
    a=parser.parse_args();a.cache.mkdir(exist_ok=True,parents=True)
    base=a.dense/"models/nomic";tok=AutoTokenizer.from_pretrained(base,local_files_only=True)
    net=AutoModel.from_pretrained(base,trust_remote_code=True,torch_dtype=torch.bfloat16,local_files_only=True).cuda()
    model=PeftModel.from_pretrained(net,a.adapter,is_trainable=False).eval()
    reader=Queries(tok);records={};tasks=[]
    out=a.out/"fold--1"/f"epoch-{a.epoch}"/"fresh";out.mkdir(exist_ok=True,parents=True)
    for f in (a.dense/"fresh").glob("*.json.gz"):
        sha=f.name.split(".")[0]
        if (out/(sha+".npz")).exists():continue
        with gzip.open(f,"rt") as fp: item=json.load(fp)
        records[sha]=(f,item["document_ids"]);tasks.extend(item["document_ids"])
    if not tasks:return
    seen=set()
    for f in a.cache.glob("test-*.npz"):
        with np.load(f) as z:seen.update(z["keys"].tolist())
    db=sqlite3.connect(f"file:{a.tokens}?mode=ro",uri=True)
    needed=sorted(set(tasks)-seen)
    with torch.inference_mode():
        for i in range(0,len(needed),64):
            keys=needed[i:i+64];tokens=[];offsets=[0]
            for k in keys:
                z=db.execute("SELECT offsets,tokens FROM docs WHERE id=?",(k,)).fetchone()
                if z is None:raise ValueError(f"No tokens for key {k}")
                of=np.frombuffer(z[0],np.int32);v=np.frombuffer(zlib.decompress(z[1]),np.uint16)
                tokens.extend(v[s:e].tolist() for s,e in zip(of[:-1],of[1:],strict=True));offsets.append(len(tokens))
            order=sorted(range(len(tokens)),key=lambda i:len(tokens[i]));parts=[]
            for j in range(0,len(order),72):
                ix=order[j:j+72];parts.append(reader.encode(model,[tokens[h] for h in ix]).half().cpu().numpy())
            matrix=np.concatenate(parts)[np.argsort(order)]
            dest=a.cache/f"test-{keys[0]}-{keys[-1]}.npz";temp=dest.with_suffix(".tmp.npz")
            np.savez(temp,keys=keys,offsets=offsets,embeddings=matrix);temp.replace(dest)
        bank=load_documents(a.cache)
        for sha,(path,keys) in records.items():
            seq=reader.chunks(path);start=time.monotonic()
            q=torch.cat([reader.encode(model,seq[j:j+32]) for j in range(0,len(seq),32)])
            v=compare_chunks(q,[bank[k] for k in keys]).cpu().numpy()
            assert np.isfinite(v).all() and len(v)==len(keys)
            dest=out/(sha+".npz");temp=dest.with_suffix(".tmp.npz")
            np.savez_compressed(temp,values=v,seconds=time.monotonic()-start);temp.replace(dest)
    db.close();print("new test versions",len(needed),"PR queries",len(records),flush=True)


if __name__=="__main__":main()
