"""Fine-tune query and document representations through one shared sub-1B adapter."""
import argparse
from functools import lru_cache
import gzip
import json
from pathlib import Path
import random
import sqlite3
import time
import zlib

import numpy as np
from peft import get_peft_model, LoraConfig, PeftModel
import torch
from torch.nn import functional as F
from transformers import AutoModel, AutoTokenizer
from dense_rank import compare_chunks, load_documents
from query_tune import Queries


def main():
    parser=argparse.ArgumentParser()
    for arg in ("dense","tokens","spec","out"): parser.add_argument(arg,type=Path)
    parser.add_argument("--part",type=int,required=True)
    parser.add_argument("--init",type=Path)
    args=parser.parse_args()
    torch.manual_seed(8585);rng=random.Random(3017);torch.set_num_threads(2)
    args.out.mkdir(exist_ok=True,parents=True)
    spec=json.loads(args.spec.read_text()); folds=spec["folds"]
    src=spec.get("sources",{p:p for p in spec["shas"]})
    base_dir=args.dense/"models/nomic"
    tok=AutoTokenizer.from_pretrained(base_dir,local_files_only=True)
    queries=Queries(tok)
    base=AutoModel.from_pretrained(base_dir,trust_remote_code=True,torch_dtype=torch.bfloat16,local_files_only=True).cuda()
    if args.init: model=PeftModel.from_pretrained(base,args.init,is_trainable=True)
    else: model=get_peft_model(base,LoraConfig(r=8,lora_alpha=16,lora_dropout=.05,target_modules=["Wqkv","out_proj"]))
    params=sum(p.numel() for p in model.parameters());mutable=sum(p.numel() for p in model.parameters() if p.requires_grad)
    assert 0<mutable<params<1_000_000_000
    bank=load_documents(args.dense/"encoded/nomic")
    db=sqlite3.connect(f"file:{args.tokens}?mode=ro",uri=True)
    @lru_cache(maxsize=18000)
    def document(key):
        row=db.execute("SELECT offsets,tokens FROM docs WHERE id=?",(int(key),)).fetchone()
        if row is None: raise ValueError(f"Missing token cache key {key}")
        offset=np.frombuffer(row[0],np.int32)
        values=np.frombuffer(zlib.decompress(row[1]),np.uint16)
        assert len(offset)==1+len(bank[key]) and offset[-1]==len(values)
        return [values[a:b] for a,b in zip(offset[:-1],offset[1:],strict=True)]
    rec={};train=[];evaluate=[]
    for phase,shas in spec["shas"].items():
        for sha in shas:
            path=args.dense/src[phase]/(sha+".json.gz")
            with gzip.open(path,"rt") as fp: item=json.load(fp)
            ids=item["document_ids"]; r=dict(phase=phase,keys=ids,path=path)
            rec[sha]=r
            if phase=="train" and folds[sha]!=args.part:
                train.append(sha)
                with np.load(args.dense/"rank/nomic/raw/train"/(sha+".npz")) as fp: raw=fp["values"][:,2]
                y=set(spec["training_gold"][sha])
                r["pos"]=[k for k,p in zip(ids,item["paths"],strict=True) if p in y]
                r["neg"]=[ids[i] for i in np.argsort(-raw,kind="stable") if item["paths"][i] not in y]
                r["base_query"]=torch.from_numpy(np.load(args.dense/"encoded/nomic"/src[phase]/(sha+".npy"))).to("cuda")
            elif (phase=="train" and folds[sha]==args.part) or (phase!="train" and args.part==-1):
                evaluate.append(sha)
    assert train and evaluate and not set(train).intersection(evaluate)
    optimizer=torch.optim.AdamW((p for p in model.parameters() if p.requires_grad),lr=3e-5,weight_decay=.025)
    def sample_query(r):
        rows=queries.chunks(r["path"])
        indices=[0]+rng.sample(range(1,len(rows)),min(3,len(rows)-1))
        return [rows[i] for i in indices],r["base_query"][indices]
    @torch.inference_mode()
    def evaluate_model(epoch):
        model.eval();start=time.monotonic()
        fitted={};keys=sorted({k for sha in evaluate for k in rec[sha]["keys"]})
        for i in range(0,len(keys),64):
            block=keys[i:i+64]
            words=[seq.tolist() for k in block for seq in document(k)]
            ordered=sorted(range(len(words)),key=lambda j:len(words[j]))
            pieces=[]
            for off in range(0,len(words),72):
                ix=ordered[off:off+72]
                pieces.append(queries.encode(model,[words[j] for j in ix]).half())
            allrows=torch.cat(pieces)[torch.tensor(np.argsort(ordered),device="cuda")]
            cursor=0
            for k in block:
                end=cursor+len(document(k));fitted[k]=allrows[cursor:end];cursor=end
        index_seconds=time.monotonic()-start
        for sha in evaluate:
            r=rec[sha];start=time.monotonic()
            rows=queries.chunks(r["path"])
            q=torch.cat([queries.encode(model,rows[i:i+32]) for i in range(0,len(rows),32)])
            v=compare_chunks(q,[fitted[k] for k in r["keys"]]).cpu().numpy()
            assert np.isfinite(v).all() and len(v)==len(r["keys"])
            dest=args.out/f"epoch-{epoch}"/r["phase"]/(sha+".npz");dest.parent.mkdir(exist_ok=True,parents=True)
            np.savez_compressed(dest,values=v,seconds=time.monotonic()-start)
        print("reindexed",len(keys),"document versions in",round(index_seconds,1),"seconds; evaluated",len(evaluate),flush=True)
    print("parameters",params,"trainable",mutable,"training changes",len(train),flush=True)
    for epoch in range(1,7):
        model.train();start=time.monotonic();rng.shuffle(train);losses=[]
        for j,sha in enumerate(train):
            r=rec[sha];qrows,frozen=sample_query(r)
            pos=rng.sample(r["pos"],min(2,len(r["pos"])));neg=r["neg"]
            keys=pos+rng.sample(neg[:64],3)+rng.sample(neg[64:220],2)+rng.sample(neg[220:],2)
            docrows=[];ends=[0]
            for k in keys:
                sim=(frozen@bank[k].T).amax(0)
                picked=sim.topk(min(2,len(sim))).indices.tolist()
                if len(sim)>2 and rng.random()<.30: picked[-1]=rng.choice([h for h in range(len(sim)) if h not in picked])
                docrows.extend(document(k)[h].tolist() for h in picked);ends.append(len(docrows))
            emb=queries.encode(model,qrows+docrows)
            q=emb[:len(qrows)];docs=emb[len(qrows):]
            cross=q@docs.T
            logits=torch.stack([cross[:,a:b].flatten().topk(min(3,len(q)*(b-a))).values.mean() for a,b in zip(ends[:-1],ends[1:],strict=True)])*20
            loss=torch.logsumexp(logits,0)-logits[:len(pos)].mean()
            (loss/4).backward()
            if (j+1)%4==0 or j+1==len(train):
                torch.nn.utils.clip_grad_norm_(model.parameters(),1.)
                optimizer.step();optimizer.zero_grad(set_to_none=True)
            losses.append(loss.item())
        print("epoch",epoch,"loss",round(float(np.mean(losses)),3),"seconds",round(time.monotonic()-start,1),flush=True)
        if epoch in (2,6):
            model.save_pretrained(args.out/f"adapter-{epoch}");evaluate_model(epoch)
    db.close()
    (args.out/"completed.json").write_text(json.dumps(dict(parameters=params,trainable=mutable,training=len(train),epochs=[2,6])))


if __name__=="__main__":
    main()
