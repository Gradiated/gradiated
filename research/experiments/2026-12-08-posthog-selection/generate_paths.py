"""Train conditional filename generation and score every literal path using cached diff attention."""
import argparse
from functools import lru_cache
import gzip
import json
from pathlib import Path
import random
import re
import time

import numpy as np
from peft import get_peft_model, LoraConfig, PeftModel
import torch
from torch.nn.functional import cross_entropy
from transformers import AutoModelForCausalLM,AutoTokenizer,DynamicCache
from transformers.utils import logging


def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("data",type=Path);parser.add_argument("weak",type=Path);parser.add_argument("out",type=Path)
    parser.add_argument("mode",choices=("weak","replay","predict","stock"))
    parser.add_argument("--base",default="transfer/coder-base")
    parser.add_argument("--init",type=Path);parser.add_argument("--part",type=int,default=-1)
    args=parser.parse_args()
    args.out.mkdir(exist_ok=True,parents=True)
    logging.set_verbosity_error(); torch.set_num_threads(2);torch.manual_seed(7103)
    rng=random.Random(9203)
    tok=AutoTokenizer.from_pretrained(args.base,local_files_only=True)
    model=AutoModelForCausalLM.from_pretrained(args.base,local_files_only=True,torch_dtype=torch.bfloat16,attn_implementation="sdpa").cuda()
    if args.init:
        model=PeftModel.from_pretrained(model,args.init,is_trainable=args.mode!="predict")
    elif args.mode!="stock":
        model=get_peft_model(model,LoraConfig(r=8,lora_alpha=16,lora_dropout=.05,target_modules=["q_proj","k_proj","v_proj","o_proj"],task_type="CAUSAL_LM"))
    lm=model.get_base_model() if hasattr(model,"get_base_model") else model
    params=sum(p.numel() for p in model.parameters())
    mutable=sum(p.numel() for p in model.parameters() if p.requires_grad)
    assert params<1_000_000_000
    print("parameters",params,"trainable",mutable if args.mode not in ("stock","predict") else 0,flush=True)
    def ids(s): return tok.encode(s,add_special_tokens=False,verbose=False)
    before=ids("# Production code change\n");after=ids("\n# Jest test file likely to fail\n")
    @lru_cache(maxsize=24000)
    def filename(path):
        # Track the basename boundary using the fast tokenizer's character offsets.
        r=tok(path,add_special_tokens=False,return_offsets_mapping=True,verbose=False)
        split=path.rfind("/")+1
        tail=[end>split for _,end in r["offset_mapping"]]
        return r["input_ids"]+[tok.eos_token_id],tail+[False]
    def prompt(raw):
        return before+ids(raw)[:448]+after
    def views(logp,valid,tail):
        count=valid.sum(-1).clamp(min=1)
        full=(logp*valid).sum(-1)
        suffix=(logp*tail).sum(-1)/tail.sum(-1).clamp(min=1)
        return torch.stack((full/count,suffix,full/count.sqrt()),dim=-1)
    def target_logits(hidden,targets):
        return -cross_entropy(lm.lm_head(hidden).float().flatten(0,-2),targets.flatten(),reduction="none").reshape(targets.shape)
    def scores_full(prefix,paths):
        seqs=[filename(p) for p in paths]
        n=max(len(x) for x,_ in seqs)
        token=torch.tensor([prefix+x+[tok.pad_token_id]*(n-len(x)) for x,_ in seqs],device="cuda")
        valid=torch.tensor([[True]*len(x)+[False]*(n-len(x)) for x,_ in seqs],device="cuda")
        tail=torch.tensor([v+[False]*(n-len(v)) for _,v in seqs],device="cuda")
        mask=torch.cat((torch.ones((len(paths),len(prefix)),device="cuda",dtype=torch.bool),valid),1)
        h=lm.model(input_ids=token[:,:-1],attention_mask=mask[:,:-1],use_cache=False).last_hidden_state
        lp=target_logits(h[:,len(prefix)-1:],token[:,len(prefix):])
        return views(lp,valid,tail)
    @torch.inference_mode()
    def cached(prefix,paths,verify=False):
        encoded=lm.model(input_ids=torch.tensor([prefix],device="cuda"),use_cache=True)
        cache=encoded.past_key_values.to_legacy_cache()
        first=encoded.last_hidden_state[:,-1:,:]
        result=np.empty((len(paths),3),dtype=np.float32)
        order=sorted(range(len(paths)),key=lambda i:len(filename(paths[i])[0]))
        for off in range(0,len(order),96):
            ix=order[off:off+96]
            seqs=[filename(paths[i]) for i in ix];n=max(len(x) for x,_ in seqs);b=len(ix)
            token=torch.tensor([x+[tok.pad_token_id]*(n-len(x)) for x,_ in seqs],device="cuda")
            valid=torch.tensor([[True]*len(x)+[False]*(n-len(x)) for x,_ in seqs],device="cuda")
            tail=torch.tensor([v+[False]*(n-len(v)) for _,v in seqs],device="cuda")
            kv=DynamicCache.from_legacy_cache(tuple((k.expand(b,-1,-1,-1),v.expand(b,-1,-1,-1)) for k,v in cache))
            mask=torch.cat((torch.ones((b,len(prefix)),dtype=torch.bool,device="cuda"),valid[:,:-1]),1)
            h=lm.model(input_ids=token[:,:-1],attention_mask=mask,past_key_values=kv,use_cache=True).last_hidden_state
            lp=target_logits(torch.cat((first.expand(b,-1,-1),h),1),token)
            v=views(lp,valid,tail)
            result[ix]=v.cpu().numpy()
        if verify:
            other=scores_full(prefix,paths[:3]).float().cpu().numpy()
            # BF16 kernels use different reduction tilings for cached and full-prefix attention.
            maxerr=np.max(np.abs(other-result[:3]),axis=0)
            assert np.all(maxerr<np.array([.12,.17,.65])),maxerr
            print("full versus cached maximum numeric error",maxerr.tolist(),flush=True)
        return result
    records={}
    gold=json.loads((args.data/"training-gold.json").read_text())
    folds=json.loads((args.data/"folds.json").read_text())
    if args.mode=="weak":
        sources=[("weak",args.weak/"corpus")]
    else:
        phases=("fresh",) if args.mode=="predict" else ("train","dev","retro")
        sources=[(s,args.data/s) for s in phases]
    for phase,root in sources:
        for f in sorted(root.glob("*.json.gz")):
            with gzip.open(f,"rt") as fp: item=json.load(fp)
            sha=item["sha"]
            records[sha]=dict(phase=phase,paths=item["paths"],query=prompt(item["compact"]))
            if phase=="weak": gold[sha]=item["positive"]
    out=args.out if args.mode=="weak" else args.out/f"fold-{args.part}"
    out.mkdir(exist_ok=True,parents=True)
    def estimate(epoch,chosen):
        model.eval()
        allpaths=sorted({p for s in chosen for p in records[s]["paths"]})
        if not allpaths: return
        calibration=cached(before+ids("No change specified.")+after,allpaths)
        null=dict(zip(allpaths,calibration,strict=True))
        for j,s in enumerate(chosen):
            r=records[s];dest=out/f"epoch-{epoch}"/r["phase"]/(s+".npz")
            dest.parent.mkdir(exist_ok=True,parents=True)
            if dest.exists(): continue
            start=time.monotonic()
            raw=cached(r["query"],r["paths"],verify=j==0)
            delta=raw-np.stack([null[p] for p in r["paths"]])
            v=np.column_stack((raw,delta))
            assert np.isfinite(v).all()
            tmp=dest.with_suffix(".tmp.npz")
            np.savez_compressed(tmp,values=v,seconds=time.monotonic()-start);tmp.replace(dest)
        print("evaluated",epoch,len(chosen),flush=True)
    if args.mode=="stock":
        estimate(0,[s for s in records if int(s[:8],16)%4==args.part]);return
    if args.mode=="predict":
        epoch=int(args.init.name.split("-")[-1]);estimate(epoch,list(records));return
    pool={}
    def words(path):
        return set(re.findall(r"[a-z0-9]{3,}",re.sub(r"([a-z])([A-Z])",r"\1 \2",path).lower()))-{"frontend","src","products","test","jest"}
    for s,r in records.items():
        if r["phase"] not in ("weak","train") or (r["phase"]=="train" and folds[s]==args.part):continue
        pos=sorted(gold[s]);assert set(pos)<=set(r["paths"])
        negatives=[p for p in r["paths"] if p not in pos]
        if r["phase"]=="train":
            qwords=words(tok.decode(r["query"]))
            keyed=[(len(words(p)&qwords),rng.random(),p) for p in negatives]
            negatives=[p for _,_,p in sorted(keyed,reverse=True)]
        pool[s]=(pos,negatives)
    opt=torch.optim.AdamW((p for p in model.parameters() if p.requires_grad),lr=1.2e-4 if args.mode=="weak" else 6e-5,weight_decay=.03)
    order=sorted(pool);epochs=(1,3) if args.mode=="weak" else (2,6)
    for epoch in range(1,max(epochs)+1):
        model.train();start=time.monotonic();rng.shuffle(order);losses=[]
        for j,s in enumerate(order):
            pos,neg=pool[s];positive=rng.sample(pos,min(2,len(pos)))
            if args.mode=="weak":
                paths=positive+rng.sample(neg[:12],4)+rng.sample(neg[12:],3)
            else:
                paths=positive+rng.sample(neg[:45],4)+rng.sample(neg[45:150],2)+rng.sample(neg[150:],2)
            v=scores_full(records[s]["query"],paths)
            logits=5*(.5*v[:,0]+.5*v[:,1]);k=len(positive)
            loss=(torch.logsumexp(logits,0)-logits[:k].mean())-.22*v[:k,0].mean()
            (loss/4).backward()
            if (j+1)%4==0 or j+1==len(order):
                torch.nn.utils.clip_grad_norm_(model.parameters(),1.)
                opt.step();opt.zero_grad(set_to_none=True)
            losses.append(float(loss.detach()))
        print("trained",epoch,len(order),float(np.mean(losses)),round(time.monotonic()-start,2),flush=True)
        if epoch in epochs:
            model.save_pretrained(out/f"adapter-{epoch}")
            if args.mode=="replay":
                evaluate=[s for s,r in records.items() if (args.part==-1 and r["phase"] in ("dev","retro")) or
                          (args.part>=0 and r["phase"]=="train" and folds[s]==args.part)]
                estimate(epoch,evaluate)
    (out/"completed.json").write_text(json.dumps(dict(parameters=params,trained=mutable,changes=len(order),epochs=epochs)))


if __name__=="__main__":
    main()
