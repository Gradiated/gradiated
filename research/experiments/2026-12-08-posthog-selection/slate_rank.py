"""Fit PR-conditioned residual risk models with complete-inventory likelihoods."""
import argparse
import json
import math
from pathlib import Path
import random

import numpy as np
import torch
from torch import nn
from torch.nn import functional as F


class SlateRanker(nn.Module):
    def __init__(self,width,context,form):
        super().__init__()
        self.form=form
        if form=="linear":
            self.head=nn.Linear(width,1,bias=False)
            nn.init.zeros_(self.head.weight)
        else:
            self.files=nn.Linear(width,48)
            self.condition=nn.Linear(context,48)
            self.head=nn.Sequential(nn.GELU(),nn.Dropout(.12),nn.Linear(48,24),nn.GELU(),nn.Linear(24,1))
            nn.init.zeros_(self.head[-1].weight)
            nn.init.zeros_(self.head[-1].bias)

    def forward(self,x,ctx,prior):
        latent=x if self.form=="linear" else self.files(x)+self.condition(ctx)
        return self.head(latent).squeeze(-1)+prior


def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("data",type=Path)
    parser.add_argument("out",type=Path)
    parser.add_argument("--fold",type=int,required=True)
    parser.add_argument("--form",choices=["linear","residual","budget"],required=True)
    args=parser.parse_args()
    args.out.mkdir(exist_ok=True,parents=True)
    device=torch.device("cuda" if torch.cuda.is_available() else "cpu")
    torch.manual_seed(1871)
    rng=random.Random(1871)
    torch.set_num_threads(2)
    folds=json.loads((args.data/"folds.json").read_text())
    datasets={}
    for phase in ("train","dev","retro"):
        for f in sorted((args.data/phase).glob("*.npz")):
            if phase!="train" and args.fold!=-1:
                continue
            with np.load(f) as a:
                # Validation features may be transformed jointly within a PR, independently of labels.
                x=torch.tensor(a["x"],dtype=torch.float32,device=device)
                ctx=torch.tensor(a["ctx"],device=device)
                prior=torch.tensor(a["prior"],device=device)
                y=torch.tensor(a["y"],device=device) if phase=="train" and folds[f.stem]!=args.fold else None
            datasets[f.stem]=(phase,x,ctx,prior,y)
    training=[s for s,(phase,*_) in datasets.items() if phase=="train" and folds[s]!=args.fold]
    assert training and set(folds)=={s for s,(phase,*_) in datasets.items() if phase=="train"}
    assert all(folds[s]!=args.fold for s in training)
    _,x0,c0,_,_=datasets[training[0]]
    net=SlateRanker(x0.shape[1],len(c0),args.form).to(device)
    print("parameters",sum(p.numel() for p in net.parameters()),"training",len(training),flush=True)
    opt=torch.optim.AdamW(net.parameters(),lr=.002 if args.form=="linear" else .0007,weight_decay=.025)
    epochs=(8,20,45)
    for epoch in range(1,max(epochs)+1):
        net.train()
        rng.shuffle(training)
        for start in range(0,len(training),8):
            losses=[]
            for sha in training[start:start+8]:
                _,x,ctx,prior,y=datasets[sha]
                pred=net(x,ctx,prior)
                positive=pred[y]
                normalizer=torch.logsumexp(pred,0)
                all_gold=normalizer-positive.mean()
                any_gold=normalizer-torch.logsumexp(positive,0)
                loss=.6*all_gold+.4*any_gold
                if args.form=="budget":
                    negative=pred[~y]
                    cutoff=max(1,int(len(pred)*.01))
                    band=negative.topk(min(len(negative),2*cutoff)).values[max(0,cutoff//2):]
                    best=torch.logsumexp(2*positive,0)/2
                    loss=.35*loss+F.softplus(1+band.mean()-best)
                losses.append(loss)
            opt.zero_grad(set_to_none=True)
            total=torch.stack(losses).mean()
            total.backward()
            torch.nn.utils.clip_grad_norm_(net.parameters(),3.)
            opt.step()
        if epoch in epochs:
            net.eval()
            torch.save(net.state_dict(),args.out/f"epoch-{epoch}.pt")
            folder=args.out/f"scores-{epoch}"
            folder.mkdir(exist_ok=True)
            with torch.inference_mode():
                for sha,(phase,x,ctx,prior,_) in datasets.items():
                    keep=phase!="train" if args.fold==-1 else folds[sha]==args.fold
                    if keep:
                        pred=net(x,ctx,prior).cpu().numpy()
                        assert np.isfinite(pred).all()
                        np.save(folder/(sha+".npy"),pred)
            print("epoch",epoch,"evaluated",len(list(folder.glob("*.npy"))),flush=True)


if __name__=="__main__":
    main()
