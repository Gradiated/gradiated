"""Use every cached code window, and fit a query-side residual projection on replay changes."""
import argparse
import gzip
import json
from pathlib import Path
import random
import time

import numpy as np
import torch
from torch import nn
from torch.nn.functional import normalize


class Project(nn.Module):
    def __init__(self,width):
        super().__init__()
        self.down=nn.Linear(width,32,bias=False)
        self.up=nn.Linear(32,width,bias=False)
        nn.init.zeros_(self.up.weight)
    def forward(self,q):
        return normalize(q+self.up(torch.tanh(self.down(q))),dim=-1)


def load_documents(encoded):
    docs={}
    for f in sorted(encoded.glob("test-*.npz")):
        with np.load(f) as part:
            matrix=torch.from_numpy(part["embeddings"]).to("cuda")
            keys,offsets=part["keys"],part["offsets"]
            for key,start,end in zip(keys,offsets[:-1],offsets[1:],strict=True):
                assert int(key) not in docs and start<end
                docs[int(key)]=matrix[int(start):int(end)]
    return docs


def compare_chunks(q,d):
    chunks=torch.cat(d)
    owner=torch.repeat_interleave(torch.arange(len(d),device="cuda"),
                                  torch.tensor([len(v) for v in d],device="cuda"),output_size=len(chunks))
    best=None
    first=None
    for offset in range(0,len(q),16):
        cosine=(q[offset:offset+16].half()@chunks.T).float()
        pooled=torch.full((len(cosine),len(d)),-2.,device="cuda")
        pooled=pooled.scatter_reduce(1,owner[None,:].expand_as(cosine),cosine,reduce="amax")
        if first is None: first=pooled[0]
        prev=pooled if best is None else torch.cat((best,pooled))
        best=torch.topk(prev,min(3,len(prev)),dim=0).values
    return torch.stack((first,best[0],best.mean(0)),dim=1)


class Corpus:
    def __init__(self,data,family,stages=("train","dev","retro","fresh")):
        self.data=data
        self.encoded=data/"encoded"/family
        self.docs=load_documents(self.encoded)
        self.width=next(iter(self.docs.values())).shape[1]
        self.items={}
        for stage in stages:
            for f in sorted((data/stage).glob("*.json.gz")):
                sha=f.name.split(".")[0]
                with gzip.open(f,"rt") as fp: item=json.load(fp)
                assert all(i in self.docs for i in item["document_ids"])
                self.items[sha]=(stage,item["paths"],item["document_ids"])

    def values(self,sha,local,model=None):
        stage,paths,keys=self.items[sha]
        q=torch.from_numpy(np.load(self.encoded/stage/(sha+".npy"))).to("cuda").float()
        if model is not None:
            q=model(q)
        d=[self.docs[keys[i]] for i in local]
        return compare_chunks(q,d)


def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("data",type=Path)
    parser.add_argument("family",choices=("qwen","nomic","codet5"))
    parser.add_argument("mode",choices=("raw","fit","predict"))
    parser.add_argument("part",type=int)
    args=parser.parse_args()
    torch.manual_seed(249)
    torch.set_num_threads(2)
    corpus=Corpus(args.data,args.family)
    output=args.data/"rank"/args.family
    output.mkdir(exist_ok=True,parents=True)
    def score_cases(shas,folder,model):
        if model is not None:
            model.eval()
        with torch.inference_mode():
            for sha in shas:
                stage,paths,keys=corpus.items[sha]
                out=folder/stage
                out.mkdir(exist_ok=True,parents=True)
                dest=out/(sha+".npz")
                if dest.exists():
                    continue
                start=time.monotonic()
                v=corpus.values(sha,range(len(paths)),model).cpu().numpy()
                assert np.isfinite(v).all() and len(v)==len(paths)
                temp=dest.with_suffix(".tmp.npz")
                np.savez_compressed(temp,values=v,seconds=time.monotonic()-start)
                temp.replace(dest)
    if args.mode=="raw":
        score_cases([s for s in corpus.items if int(s[:8],16)%4==args.part],output/"raw",None)
        return
    folds=json.loads((args.data/"folds.json").read_text())
    gold=json.loads((args.data/"training-gold.json").read_text())
    part=args.part
    model=Project(corpus.width).cuda()
    root=output/f"fold-{part}"
    root.mkdir(exist_ok=True,parents=True)
    if args.mode=="fit":
        training=[s for s in folds if folds[s]!=part]
        rng=random.Random(3107)
        pool={}
        for sha in training:
            stage,paths,keys=corpus.items[sha]
            positive=[i for i,p in enumerate(paths) if p in gold[sha]]
            with np.load(output/"raw"/stage/(sha+".npz")) as f:
                raw=f["values"][:,2]
            negative=[int(i) for i in np.argsort(-raw,kind="stable") if i not in positive]
            assert len(positive)==len(gold[sha])
            pool[sha]=positive,negative
        opt=torch.optim.AdamW(model.parameters(),lr=.0008,weight_decay=.08)
        for epoch in range(1,17):
            model.train()
            rng.shuffle(training)
            for start in range(0,len(training),8):
                losses=[]
                for sha in training[start:start+8]:
                    pos,neg=pool[sha]
                    choices=pos+rng.sample(neg[:48],8)+rng.sample(neg[48:192],5)+rng.sample(neg[192:],5)
                    scores=corpus.values(sha,choices,model)
                    z=25*(.5*scores[:,0]+.5*scores[:,2])
                    losses.append(torch.logsumexp(z,0)-z[:len(pos)].mean())
                loss=torch.stack(losses).mean()
                opt.zero_grad(set_to_none=True)
                loss.backward()
                torch.nn.utils.clip_grad_norm_(model.parameters(),2.)
                opt.step()
            if epoch in (4,16):
                torch.save(model.state_dict(),root/f"projection-{epoch}.pt")
                testing=[s for s,(stage,*_) in corpus.items.items() if
                         (part==-1 and stage in ("dev","retro")) or (part>=0 and stage=="train" and folds[s]==part)]
                score_cases(testing,root/f"epoch-{epoch}",model)
                print("epoch",epoch,"evaluated",len(testing),flush=True)
    else:
        for epoch in (4,16):
            model.load_state_dict(torch.load(root/f"projection-{epoch}.pt",weights_only=True))
            score_cases([s for s,(stage,*_) in corpus.items.items() if stage=="fresh"],root/f"epoch-{epoch}",model)


if __name__=="__main__":
    main()
