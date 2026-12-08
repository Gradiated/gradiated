"""Fit a small shared subword table with separate source and test projections."""
import argparse
from collections import Counter
import functools
import gzip
import json
from pathlib import Path
import random
import re
import time
import zlib

import numpy as np
import torch
from torch import nn
from torch.nn.functional import normalize

TABLE=32768
WIDTH=96


@functools.lru_cache(maxsize=160000)
def path_ids(path):
    parts=path.split("/")
    stem=re.sub(r"(?:\.(?:test|spec))?\.[^.]+$","",parts[-1])
    bits=lambda s:[p.lower() for p in re.findall(r"[A-Z]+(?=[A-Z][a-z]|$)|[A-Z]?[a-z]+|[0-9]+",s)]
    base=stem.lower();tokens=["file/"+"/".join([*parts[:-1],stem]).lower(),"stem/"+base,"stem/"+base]
    terms=[]
    for part in parts[:-1]:terms.extend(bits(part))
    terms.extend(bits(stem)*2)
    tokens.extend("word/"+word for word in terms if word not in {"src","frontend","test","products","common"})
    for size in (1,2,3):
        tokens.append("dir/"+"/".join(parts[:-1][-size:]).lower())
    letters="^"+base+"$"
    tokens.extend("char/"+letters[i:i+3] for i in range(len(letters)-2))
    return tuple(zlib.crc32(t.encode())%TABLE for t in tokens)


@functools.lru_cache(maxsize=24000)
def source_ids(paths):
    if not paths:return (0,)
    chosen=paths if len(paths)<=96 else [paths[i] for i in np.linspace(0,len(paths)-1,96).round().astype(int)]
    counts=Counter(i for p in chosen for i in path_ids(p))
    return tuple(i for i,c in counts.items() for _ in range(min(c,3)))


class Tower(nn.Module):
    def __init__(self):
        super().__init__()
        self.lookup=nn.EmbeddingBag(TABLE,WIDTH,mode="mean")
        self.query=nn.Linear(WIDTH,WIDTH,bias=False);self.doc=nn.Linear(WIDTH,WIDTH,bias=False)
        nn.init.eye_(self.query.weight);nn.init.eye_(self.doc.weight)
        nn.init.normal_(self.lookup.weight,std=0.1)

    def forward(self,rows,side):
        device=self.lookup.weight.device
        offsets=np.r_[0,np.cumsum([len(x) for x in rows[:-1]])]
        ids=torch.tensor([i for row in rows for i in row],dtype=torch.long,device=device)
        pooled=self.lookup(ids,torch.as_tensor(offsets,dtype=torch.long,device=device))
        return normalize((self.query if side=="query" else self.doc)(pooled),dim=-1)


def load(path):
    with gzip.open(path,"rt") as fp:return json.load(fp)


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("data",type=Path);parser.add_argument("out",type=Path)
    parser.add_argument("mode",choices=("weak","train"));parser.add_argument("--scope",choices=("full","temporal"),default="full")
    parser.add_argument("--fold",type=int,default=-1)
    a=parser.parse_args();a.out.mkdir(exist_ok=True,parents=True)
    torch.manual_seed(702);rng=random.Random(631);torch.set_num_threads(2)
    model=Tower().cuda();path=a.out/"pretrained.pt"
    opt=torch.optim.AdamW(model.parameters(),lr=.002 if a.mode=="weak" else .0003,weight_decay=.001)
    if a.mode=="weak":
        rows=load(a.data/"coedits.json.gz");stats=[]
        for epoch in range(6):
            rng.shuffle(rows);losses=[];tick=time.monotonic()
            for start in range(0,len(rows),80):
                block=rows[start:start+80];names=[rng.choice(c["tests"]) for c in block]
                query=model([source_ids(tuple(c["src"])) for c in block],"query")
                docs=model([path_ids(p) for p in names],"doc")
                logits=14*(query@docs.T)
                positive=torch.tensor([[n in c["tests"] for n in names] for c in block],device="cuda")
                loss=(torch.logsumexp(logits,1)-torch.logsumexp(logits.masked_fill(~positive,-torch.inf),1)).mean()
                opt.zero_grad(set_to_none=True);loss.backward();opt.step();losses.append(loss.item())
            stats.append(dict(epoch=epoch+1,loss=np.mean(losses),seconds=time.monotonic()-tick))
        torch.save(model.state_dict(),path)
        (a.out/"pretraining.json").write_text(json.dumps(dict(rows=len(rows),prs=len({r["pr"] for r in rows}),
             parameters=sum(t.numel() for t in model.parameters()),epochs=stats),indent=2))
        return
    model.load_state_dict(torch.load(path,weights_only=True));records=load(a.data/(a.scope+".json.gz"))
    training=[r for r in records if r["phase"]=="train" and r["fold"]!=a.fold]
    evaluated=[r for r in records if (a.fold<0 and r["phase"]!="train") or (a.fold>=0 and r["phase"]=="train" and r["fold"]==a.fold)]
    dest=a.out/a.scope/f"fold-{a.fold}";dest.mkdir(parents=True,exist_ok=True)
    @torch.inference_mode()
    def evaluate(epoch):
        names=sorted({p for r in evaluated for p in r["paths"]});index={p:i for i,p in enumerate(names)}
        docs=torch.cat([model([path_ids(p) for p in names[i:i+512]],"doc") for i in range(0,len(names),512)])
        for r in evaluated:
            q=model([source_ids(tuple(r["src"]))],"query")
            ids=torch.tensor([index[p] for p in r["paths"]],device="cuda")
            score=(q@docs[ids].T)[0].cpu().numpy()
            target=dest/f"epoch-{epoch}"/r["phase"];target.mkdir(exist_ok=True,parents=True)
            np.savez_compressed(target/(r["sha"]+".npz"),scores=score)
        if a.fold<0 and epoch:torch.save(model.state_dict(),dest/f"epoch-{epoch}.pt")
    evaluate(0)
    for epoch in range(1,9):
        rng.shuffle(training)
        for start in range(0,len(training),12):
            block=training[start:start+12];buckets=[];masks=[]
            for row in block:
                pos=set(row["gold"]);hard=[p for p in row["hard"] if p not in pos]
                hard=rng.sample(hard,min(len(hard),32));omit=pos|set(hard);easy=[p for p in row["paths"] if p not in omit]
                names=sorted(pos)+hard+rng.sample(easy,min(len(easy),32))
                buckets.append(names);masks.append(len(pos))
            q=model([source_ids(tuple(r["src"])) for r in block],"query")
            d=model([path_ids(p) for names in buckets for p in names],"doc")
            i=0;loss=0
            for j,(names,k) in enumerate(zip(buckets,masks,strict=True)):
                val=14*(q[j]@d[i:i+len(names)].T)
                loss+=torch.logsumexp(val,0)-torch.logsumexp(val[:k],0);i+=len(names)
            opt.zero_grad(set_to_none=True);(loss/len(block)).backward();opt.step()
        if epoch in (2,8):evaluate(epoch)
    (dest/"complete.json").write_text(json.dumps(dict(training=len(training),evaluated=len(evaluated))))


if __name__=="__main__":main()
