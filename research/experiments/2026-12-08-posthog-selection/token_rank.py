"""Fit token-level late interaction heads over cached contextual code tokens and exact matches."""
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


class TokenHead(nn.Module):
    def __init__(self):
        super().__init__()
        self.query=nn.Sequential(nn.Linear(128,32,bias=False),nn.Tanh(),nn.Linear(32,128,bias=False))
        self.document=nn.Sequential(nn.Linear(128,32,bias=False),nn.Tanh(),nn.Linear(32,128,bias=False))
        self.center=nn.Parameter(torch.zeros(128))
        self.token_weight=nn.Linear(128,1)
        for layer in (self.query[-1],self.document[-1],self.token_weight):
            nn.init.zeros_(layer.weight)
        nn.init.zeros_(self.token_weight.bias)

    def project(self,v,fn):
        x=v.float()-self.center
        return normalize(x+fn(x),dim=-1).half()

    def compare(self,query,qids,idf,docs,dids):
        q=self.project(query,self.query)
        # Pad tokens get zero weight and cannot be a best match.
        sim=(q@docs.transpose(1,2)).float().masked_fill(dids[:,None,:]<0,-2.)
        peak=sim.amax(-1)
        exact=((qids[None,:,None]==dids[:,None,:]) & (dids[:,None,:]>=0)).any(-1)
        keep=qids>=0
        weights=idf*(.5+torch.sigmoid(self.token_weight(query.float()).squeeze(-1)))
        weights=weights*keep;weights=weights/weights.sum().clamp(min=1e-6)
        mean=peak[:,keep].mean(1)
        semantic=(peak*weights).sum(1)
        bonus=((peak+.20*exact)*weights).sum(1)
        return torch.stack((mean,semantic,bonus),1)


def main():
    parser=argparse.ArgumentParser()
    for arg in ("dense","index","spec","out"):parser.add_argument(arg,type=Path)
    parser.add_argument("--fold",type=int,required=True)
    a=parser.parse_args();a.out.mkdir(exist_ok=True,parents=True)
    spec=json.loads(a.spec.read_text());src=spec.get("sources",{p:p for p in spec["shas"]})
    folds=spec["folds"];rng=random.Random(3109);torch.manual_seed(460);torch.set_num_threads(2)
    chunks=[]
    for f in sorted((a.index/"docs").glob("part-*.npz")):
        with np.load(f) as z:chunks.append((z["keys"],z["ids"],z["vec"]))
    n=max(int(keys.max()) for keys,_,_ in chunks)+1
    ids=np.full((n,128),-1,dtype=np.int32);bank=torch.zeros((n,128,128),device="cuda",dtype=torch.float16)
    for keys,tokens,embedding in chunks:
        ids[keys]=tokens;bank[torch.tensor(keys,device="cuda")]=torch.from_numpy(embedding).cuda()
    del chunks
    tokenids=torch.from_numpy(ids).cuda()
    train=[];evaluate=[];records={}
    for phase,shas in spec["shas"].items():
        for sha in shas:
            with gzip.open(a.dense/src[phase]/(sha+".json.gz"),"rt") as fp:item=json.load(fp)
            keys=np.array(item["document_ids"]);dids=ids[keys]
            assert (dids>=0).any(1).all()
            with np.load(a.index/src[phase]/(sha+".npz")) as f:qids=f["ids"]; vec=f["vec"]
            freq=np.bincount(dids[dids>=0],minlength=max(65536,int(qids.max())+1))
            idf=np.clip(np.log1p(len(keys)/(1+freq[qids.clip(min=0)])),.05,8).astype(np.float32)
            r=dict(phase=phase,keys=keys,q=torch.from_numpy(vec).cuda(),ids=torch.from_numpy(qids).cuda(),idf=torch.from_numpy(idf).cuda())
            records[sha]=r
            if phase=="train" and folds[sha]!=a.fold:
                y=np.isin(item["paths"],spec["training_gold"][sha]);r["pos"]=keys[y].tolist()
                with np.load(a.dense/"rank/nomic/raw/train"/(sha+".npz")) as f:raw=f["values"][:,2]
                r["neg"]=keys[np.argsort(-raw,kind="stable")[~y[np.argsort(-raw,kind="stable")]]].tolist()
                train.append(sha)
            elif (phase=="train" and folds[sha]==a.fold) or (phase!="train" and a.fold==-1):evaluate.append(sha)
    assert train and evaluate and not set(train).intersection(evaluate)
    folder=a.out/f"fold-{a.fold}";folder.mkdir(exist_ok=True)
    model=TokenHead().cuda();opt=torch.optim.AdamW(model.parameters(),lr=.0009,weight_decay=.025)
    def score(r,docs,keys):
        return model.compare(r["q"],r["ids"],r["idf"],docs,tokenids[keys])
    @torch.inference_mode()
    def predict(epoch):
        model.eval()
        projected=torch.cat([model.project(bank[i:i+128],model.document) for i in range(0,n,128)])
        part=a.out/"raw" if epoch==0 else folder/f"epoch-{epoch}"
        for sha in evaluate:
            r=records[sha];out=part/r["phase"];out.mkdir(exist_ok=True,parents=True)
            dest=out/(sha+".npz")
            if dest.exists():continue
            start=time.monotonic();vals=[]
            for j in range(0,len(r["keys"]),128):
                keys=torch.tensor(r["keys"][j:j+128],device="cuda")
                vals.append(score(r,projected[keys],keys))
            v=torch.cat(vals).cpu().numpy()
            assert np.isfinite(v).all() and len(v)==len(r["keys"])
            tmp=dest.with_suffix(".tmp.npz")
            np.savez_compressed(tmp,values=v,seconds=time.monotonic()-start);tmp.replace(dest)
    print("train",len(train),"held-out",len(evaluate),"weights",sum(p.numel() for p in model.parameters()),flush=True)
    predict(0)
    for epoch in range(1,11):
        model.train();start=time.monotonic();rng.shuffle(train);losses=[]
        for j,s in enumerate(train):
            r=records[s];neg=r["neg"];p=rng.sample(r["pos"],min(2,len(r["pos"])))
            keys=torch.tensor(p+rng.sample(neg[:64],5)+rng.sample(neg[64:220],3)+rng.sample(neg[220:],4),device="cuda")
            values=score(r,model.project(bank[keys],model.document),keys)
            logits=30*(.25*values[:,0]+.5*values[:,1]+.25*values[:,2])
            loss=torch.logsumexp(logits,0)-logits[:len(p)].mean()
            (loss/4).backward()
            if (j+1)%4==0 or j+1==len(train):
                torch.nn.utils.clip_grad_norm_(model.parameters(),2.);opt.step();opt.zero_grad(set_to_none=True)
            losses.append(loss.item())
        if epoch in (3,10):
            torch.save(model.state_dict(),folder/f"head-{epoch}.pt");predict(epoch)
        print(epoch,round(float(np.mean(losses)),3),round(time.monotonic()-start,1),flush=True)
    (folder/"completed.json").write_text(json.dumps(dict(train=len(train),epochs=[3,10])))


if __name__=="__main__":main()
