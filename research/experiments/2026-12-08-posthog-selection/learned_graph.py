"""Learn message transmission across six import hops with a full-inventory ranking objective."""
import argparse
import json
from pathlib import Path
import random
import time
import numpy as np
import torch
from torch import nn
from torch.nn import functional as F


class Propagation(nn.Module):
    def __init__(self, learn_edges):
        super().__init__()
        self.learn_edges=learn_edges
        self.edge=nn.Linear(7,4,bias=False)
        nn.init.zeros_(self.edge.weight)
        self.degree_free=nn.Parameter(torch.zeros(2,4))
        self.step=nn.Parameter(torch.zeros(6,4))
        self.readout=nn.Sequential(nn.Linear(24,16),nn.Tanh(),nn.Linear(16,1))
        nn.init.zeros_(self.readout[-1].weight);nn.init.zeros_(self.readout[-1].bias)
        self.register_buffer("start",torch.tensor([[.30,.65,.90,.65],[.1,.18,.25,.18]]))

    def forward(self,g):
        src,dst,edge,degree,seed,tests=g
        base=self.start
        if self.learn_edges: base=base+.35*torch.tanh(self.degree_free)
        norm=(degree[src,0,None]*base[0]+degree[dst,1,None]*base[1]).clamp(0,20)
        multiplier=(.35+.65*edge[:,0,None])*torch.exp(-norm)
        if self.learn_edges: multiplier=multiplier*torch.exp(self.edge(edge).clamp(-3,3))
        # Named imports intersecting actual hunk tokens carry more initial evidence.
        initial=(.12+.33*edge[:,1]+.88*edge[:,2]).clamp(max=1)
        first=torch.stack((torch.ones_like(initial),initial,initial,torch.ones_like(initial)),1)
        weights=multiplier*first
        h=seed[:,None].expand(-1,4)
        scores=[]
        for hop in range(6):
            w=weights if hop==0 else multiplier
            if self.learn_edges: w=w*torch.exp(self.step[hop].clamp(-1.5,1.5))
            nxt=torch.zeros_like(h).index_add_(0,dst,w*h[src])
            h=nxt.clamp(max=1e5)
            scores.append(h[tests])
        raw=torch.stack(scores,dim=1)
        damping=raw.new_tensor([1,.5,.25,.125,.0625,.03125])
        prior=torch.log1p(100*(raw[:,:,1]*damping).sum(1))
        features=torch.log1p(100*raw).flatten(1)
        return prior+self.readout(features)[:,0]


def tensors(path,gold):
    with np.load(path) as a:
        arrays=[a[k] for k in ("src","dst","edge","degree","seeds","tests")]
        valid=np.isin(a["paths"],gold)
    values=[torch.from_numpy(v).cuda() for v in arrays]
    src,dst,edge,degree,seeds,tests=values
    graph=(src.long(),dst.long(),edge.float(),degree.float().clamp(min=1).log(),seeds.float(),tests.long())
    return graph,torch.from_numpy(valid).cuda()


def main():
    parser=argparse.ArgumentParser()
    for arg in ("graphs","spec","out"): parser.add_argument(arg,type=Path)
    parser.add_argument("--fold",type=int,required=True)
    parser.add_argument("--form",choices=("fixed","learned"),required=True)
    args=parser.parse_args()
    args.out.mkdir(exist_ok=True,parents=True)
    spec=json.loads(args.spec.read_text()); folds=spec["folds"]
    rng=random.Random(3108);torch.manual_seed(315);torch.set_num_threads(2)
    model=Propagation(args.form=="learned").cuda()
    if args.form=="fixed":
        for param in (model.edge.weight,model.degree_free,model.step): param.requires_grad_(False)
    opt=torch.optim.AdamW((p for p in model.parameters() if p.requires_grad),lr=.0035,weight_decay=.025)
    train=[s for s,p in folds.items() if p!=args.fold]
    evaluation=[s for s,p in folds.items() if p==args.fold] if args.fold>=0 else spec["shas"]["dev"]+spec["shas"]["retro"]
    dates=spec["training_gold"]
    assert train and evaluation and set(train).isdisjoint(evaluation)
    bank={sha:tensors(args.graphs/(sha+".npz"),dates.get(sha,[]) if sha in train else []) for sha in train+evaluation}
    print("train",len(train),"evaluation",len(evaluation),"parameters",sum(p.numel() for p in model.parameters()),flush=True)
    for epoch in range(1,25):
        model.train();start=time.monotonic();rng.shuffle(train);losses=[]
        for j,s in enumerate(train):
            g,y=bank[s];pred=model(g)
            pos=pred[y];k=max(1,int(len(y)*.01));neg=pred[~y].topk(min(2*k,int((~y).sum()))).values
            nll=torch.logsumexp(pred,0)-(.5*torch.logsumexp(pos,0)+.5*pos.mean())
            loss=.5*nll+F.softplus(.5+neg[k//2:].mean()-torch.logsumexp(pos,0))
            (loss/8).backward()
            if (j+1)%8==0 or j+1==len(train):
                torch.nn.utils.clip_grad_norm_(model.parameters(),3.);opt.step();opt.zero_grad(set_to_none=True)
            losses.append(loss.item())
        if epoch in (3,10,24):
            model.eval();torch.save(model.state_dict(),args.out/f"epoch-{epoch}.pt")
            folder=args.out/f"scores-{epoch}";folder.mkdir(exist_ok=True)
            with torch.inference_mode():
                for sha in evaluation:
                    pred=model(bank[sha][0]).cpu().numpy()
                    assert np.isfinite(pred).all()
                    np.save(folder/(sha+".npy"),pred)
        print(epoch,float(np.mean(losses)),round(time.monotonic()-start,1),flush=True)


if __name__=="__main__":
    main()
