"""Fit the query-side code encoder while reusing a fixed test-document embedding index."""
import argparse
import gzip
import json
from pathlib import Path
import random
import time

import numpy as np
from peft import get_peft_model, LoraConfig, PeftModel
import torch
from torch.nn.functional import normalize
from transformers import AutoModel, AutoTokenizer
from transformers.utils import logging
from dense_rank import compare_chunks, Corpus, load_documents


class Queries:
    def __init__(self, tokenizer, family="nomic", diff_view="unified"):
        self.tok=tokenizer
        self.family=family
        self.diff_view=diff_view
        self.cache={}

    def chunks(self,path):
        if path in self.cache:
            return self.cache[path]
        with gzip.open(path,"rt") as fp:
            r=json.load(fp)
        entries=[("",r["compact"]),("Changed files:\n","\n".join(r["changed_paths"]))]
        for name, patch in r["diff"]:
            if self.diff_view == "unified":
                entries.append((name + "\n", patch))
                continue
            edits = [line for line in patch.splitlines() if line.startswith(("+", "-"))]
            if self.diff_view == "edits":
                if edits:
                    entries.append((name + "\n", "\n".join(edits)))
            else:
                for prefix, label in (("-", "Before change"), ("+", "After change")):
                    side = [line[1:] for line in edits if line.startswith(prefix)]
                    if side:
                        entries.append((label + ": " + name + "\n", "\n".join(side)))
        self.cache[path]=self.tokenize_entries(entries)
        return self.cache[path]

    def tokenize_entries(self, entries):
        instruction="Represent this query for searching relevant code: "
        if self.family=="qwen": instruction="Instruct: Retrieve a Jest test whose behavior could fail after this source change.\nQuery: "
        if self.family=="codet5": instruction=""
        output=[]
        for prefix,body in entries:
            lead=self.tok.encode(instruction+prefix,add_special_tokens=False,verbose=False)[:80]
            payload=self.tok.encode(body,add_special_tokens=False,verbose=False)
            width=448-len(lead)-self.tok.num_special_tokens_to_add(pair=False)
            for i in range(0,max(1,len(payload)),width-48):
                output.append(self.tok.build_inputs_with_special_tokens(lead+payload[i:i+width]))
                if i+width>=len(payload): break
        return output

    def encode(self,model,rows):
        n=max(map(len,rows))
        ids=torch.tensor([v+[self.tok.pad_token_id]*(n-len(v)) for v in rows],device="cuda")
        mask=torch.tensor([[1]*len(v)+[0]*(n-len(v)) for v in rows],device="cuda")
        output=model(input_ids=ids,attention_mask=mask)
        if self.family=="codet5":return normalize(output.float(),dim=-1)
        hidden=output.last_hidden_state
        pooled=hidden[torch.arange(len(rows),device="cuda"),mask.sum(1)-1] if self.family=="qwen" else hidden[:,0]
        return normalize(pooled.float(),dim=-1)


def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("data",type=Path)
    parser.add_argument("weak",type=Path)
    parser.add_argument("out",type=Path)
    parser.add_argument("mode",choices=("weak","replay","predict"))
    parser.add_argument("--init",type=Path)
    parser.add_argument("--family",choices=("nomic","qwen","codet5"),default="nomic")
    parser.add_argument("--observed-controls",action="store_true",help="Pretrain only against tested passing inverse-fix controls")
    parser.add_argument("--structural-negatives",type=Path)
    parser.add_argument("--failure-focused",action="store_true")
    parser.add_argument("--distill-weight",type=float,default=0.)
    parser.add_argument("--observed-replay",type=Path,help="Jointly train on archived positive files and their observed passing controls")
    parser.add_argument("--observed-copies",type=int,choices=(1,3),default=1)
    parser.add_argument("--diff-view", choices=("unified", "edits", "sides"), default="unified")
    parser.add_argument("--passage-sampling", choices=("guided", "hard-negative"))
    parser.add_argument("--part",type=int,default=-1)
    args=parser.parse_args()
    if args.passage_sampling and (args.mode != "replay" or not args.failure_focused or args.observed_replay):
        parser.error("Passage sampling requires the original failure-focused replay training set")
    if args.observed_replay and (args.mode!="replay" or not args.failure_focused or args.distill_weight):
        parser.error("Joint observed replay requires supervised failure-focused training")
    if args.observed_controls and args.mode!="weak":parser.error("Observed controls are a pretraining option")
    args.out.mkdir(exist_ok=True,parents=True)
    logging.set_verbosity_error()
    rng=random.Random(3107)
    torch.manual_seed(249)
    torch.set_num_threads(2)
    base_path=args.data/"models"/args.family
    tok=AutoTokenizer.from_pretrained(base_path,local_files_only=True)
    queries=Queries(tok,args.family,args.diff_view)
    base=AutoModel.from_pretrained(base_path,trust_remote_code=True,torch_dtype=torch.bfloat16,local_files_only=True).cuda()
    if args.init:
        model=PeftModel.from_pretrained(base,args.init,is_trainable=args.mode!="predict")
    else:
        modules={"nomic":["Wqkv","out_proj"],"qwen":["q_proj","v_proj"],"codet5":["q","v"]}[args.family]
        model=get_peft_model(base,LoraConfig(r=8,lora_alpha=16,lora_dropout=.05,target_modules=modules))
    total=sum(p.numel() for p in model.parameters())
    mutable=sum(p.numel() for p in model.parameters() if p.requires_grad)
    assert total < 1_000_000_000
    print("parameters",total,"trainable",mutable,flush=True)
    pool={}
    records={}
    structural={}
    if args.structural_negatives:
        if args.mode!="replay":parser.error("Structural negatives apply to supervised replay training")
        with gzip.open(args.structural_negatives,"rt") as fp: structural=json.load(fp)
    if args.failure_focused and not structural:parser.error("Failure-focused training requires structural negatives")
    if args.distill_weight and (not structural or args.failure_focused or not 0<args.distill_weight<1):
        parser.error("Distillation requires structural supervision and a weight between zero and one")
    hard_by_sha={}
    teacher_by_sha={}
    passage_candidates={}
    if args.mode=="weak":
        bank=load_documents(args.weak/"encoded"/args.family)
        for f in sorted((args.weak/"corpus").glob("*.json.gz")):
            with gzip.open(f,"rt") as fp: item=json.load(fp)
            sha=item["sha"]
            keys=item["document_ids"]
            pset=set(item["positive"])
            pos=[i for i,p in zip(keys,item["paths"],strict=True) if p in pset]
            neg=[i for i,p in zip(keys,item["paths"],strict=True) if p not in pset]
            assert pos and (len(neg)>0 if args.observed_controls else len(neg)==20)
            pool[sha]=pos,neg
            records[sha]=f
        # The whole query-side adapter is trained only on data from before the first replay month.
        epochs=(2,7) if args.observed_controls else (1,3)
        output=args.out
    else:
        stages = ("fresh",) if args.mode == "predict" else ("train", "dev", "retro")
        corpus=Corpus(args.data,args.family,stages)
        folds=json.loads((args.data/"folds.json").read_text())
        gold=json.loads((args.data/"training-gold.json").read_text())
        bank=corpus.docs
        output=args.out/f"fold-{args.part}"
        output.mkdir(exist_ok=True,parents=True)
        for sha,(phase,paths,keys) in corpus.items.items():
            records[sha]=args.data/phase/(sha+".json.gz")
            if phase!="train" or folds[sha]==args.part:
                continue
            with np.load(args.data/"rank"/args.family/"raw/train"/(sha+".npz")) as f:
                scores=f["values"][:,2]
            pos=[k for p,k in zip(paths,keys,strict=True) if p in gold[sha]]
            neg=[keys[i] for i in np.argsort(-scores,kind="stable") if paths[i] not in gold[sha]]
            if structural:
                pairs=dict(zip(paths,keys,strict=True))
                hard_by_sha[sha]=[pairs[p] for p in structural[sha]["hard"]]
                assert set(hard_by_sha[sha]).isdisjoint(pos)
                if args.distill_weight:
                    teacher_by_sha[sha]={pairs[path]:rank for rank,path in enumerate(structural[sha]["teacher"],1)}
            assert len(pos)==len(gold[sha])
            pool[sha]=pos,neg
            if args.passage_sampling:
                q = torch.from_numpy(np.load(corpus.encoded / "train" / (sha + ".npy"))).to("cuda")
                assert len(q) == len(queries.chunks(records[sha]))
                hard = list(dict.fromkeys(hard_by_sha[sha] + neg))[:8]
                negative_similarity = (q @ torch.cat([bank[key] for key in hard]).T).amax(dim=1).float()
                if args.passage_sampling == "guided":
                    positive_similarity = (q @ torch.cat([bank[key] for key in pos]).T).amax(dim=1).float()
                    relevance = positive_similarity - negative_similarity
                else:
                    relevance = negative_similarity
                passage_candidates[sha] = (torch.argsort(relevance[1:], descending=True, stable=True)[:4] + 1).tolist()
        epochs=(2,7)
    def evaluate(epoch,stage_filter):
        model.eval()
        with torch.inference_mode():
            for sha,(phase,paths,keys) in corpus.items.items():
                if not stage_filter(sha,phase):
                    continue
                dest=output/f"epoch-{epoch}"/phase/(sha+".npz")
                dest.parent.mkdir(exist_ok=True,parents=True)
                if dest.exists(): continue
                seqs=queries.chunks(records[sha])
                start=time.monotonic()
                q=torch.cat([queries.encode(model,seqs[i:i+32]) for i in range(0,len(seqs),32)])
                v=compare_chunks(q,[bank[k] for k in keys]).cpu().numpy()
                assert np.isfinite(v).all() and v.shape==(len(paths),3)
                temp=dest.with_suffix(".tmp.npz")
                np.savez_compressed(temp,values=v,seconds=time.monotonic()-start,query_windows=len(seqs))
                temp.replace(dest)
    if args.mode=="predict":
        assert args.part==-1 and args.init
        epoch=int(args.init.name.split("-")[-1])
        evaluate(epoch,lambda _,stage:stage=="fresh")
        return
    assert mutable>0 and pool
    opt=torch.optim.AdamW((p for p in model.parameters() if p.requires_grad),lr=8e-5 if args.mode=="weak" else 4e-5,weight_decay=.03)
    observed=set()
    observed_bank={}
    if args.observed_replay:
        observed_bank=load_documents(args.observed_replay/"encoded"/args.family)
        for f in sorted((args.observed_replay/"corpus").glob("*.json.gz")):
            with gzip.open(f,"rt") as fp:item=json.load(fp)
            sha=item["sha"];assert sha not in records
            positive=set(item["positive"]);pairs=list(zip(item["paths"],item["document_ids"],strict=True))
            pos=[k for p,k in pairs if p in positive];neg=[k for p,k in pairs if p not in positive]
            assert pos and neg and set(pos).isdisjoint(neg)
            observed.add(sha);records[sha]=f;pool[sha]=pos,neg
    order=sorted(pool)+sorted(observed)*(args.observed_copies-1)
    for epoch in range(1,max(epochs)+1):
        start=time.monotonic()
        model.train()
        rng.shuffle(order)
        errors=[]
        for lo in range(0,len(order),8):
            group=order[lo:lo+8]
            chunks=[]
            counts=[]
            docs=[]
            positives=[]
            soft_targets=[]
            for sha in group:
                seqs=queries.chunks(records[sha])
                if args.passage_sampling and len(seqs) > 2:
                    first = rng.choice(passage_candidates[sha])
                    second = rng.choice([j for j in range(1, len(seqs)) if j != first])
                    ix = [0, first, second]
                else:
                    ix=[0]+rng.sample(list(range(1,len(seqs))),min(2,len(seqs)-1))
                chunks.extend(seqs[i] for i in ix)
                counts.append(len(ix))
                pos,neg=pool[sha]
                chosen=rng.sample(pos,min(3,len(pos)))
                positives.append(len(chosen))
                if args.observed_controls or sha in observed:
                    chosen+=neg
                elif args.mode=="weak":
                    chosen+=rng.sample(neg[:12],8)+rng.sample(neg[12:],4)
                elif structural:
                    hard=hard_by_sha[sha]
                    hard=rng.sample(hard,min(8,len(hard)))
                    seen=set(hard);near=[k for k in neg[:192] if k not in seen]
                    dense=rng.sample(near,min(len(near),14-len(hard)))
                    seen.update(dense)
                    chosen+=hard+dense+rng.sample([k for k in neg if k not in seen],18-len(seen))
                else:
                    chosen+=rng.sample(neg[:48],8)+rng.sample(neg[48:192],5)+rng.sample(neg[192:],5)
                if args.distill_weight:
                    teacher=teacher_by_sha[sha];cut=structural[sha]["cut"]
                    # Unlisted candidates have only the explicit uniform-smoothing probability.
                    probabilities=np.array([1/(cut+teacher[k]) if k in teacher else 0. for k in chosen])
                    if probabilities.sum():probabilities/=probabilities.sum()
                    else:probabilities[:]=1/len(chosen)
                    soft_targets.append(torch.as_tensor(.95*probabilities+.05/len(chosen),device="cuda",dtype=torch.float32))
                source=observed_bank if sha in observed else bank
                docs.append([source[k] for k in chosen])
            embeddings=queries.encode(model,chunks).split(counts)
            losses=[]
            for q,d,count in zip(embeddings,docs,positives,strict=True):
                scores=compare_chunks(q,d)
                z=24*(.4*scores[:,0]+.6*scores[:,2])
                if args.failure_focused:
                    loss=torch.logsumexp(z,0)-torch.logsumexp(z[:count],0)
                    source_sha=group[len(losses)]
                    losses.append(loss*(2.5 if source_sha not in observed and structural[source_sha]["difficult"] else 1.))
                else:
                    supervised=torch.logsumexp(z,0)-z[:count].mean()
                    if args.distill_weight:
                        distillation=-(soft_targets[len(losses)]*torch.log_softmax(z,0)).sum()
                        supervised=(1-args.distill_weight)*supervised+args.distill_weight*distillation
                    losses.append(supervised)
            loss=torch.stack(losses).mean()
            opt.zero_grad(set_to_none=True)
            loss.backward()
            torch.nn.utils.clip_grad_norm_(model.parameters(),1.)
            opt.step()
            errors.append(float(loss.detach()))
        print("epoch",epoch,"changes",len(order),"loss",np.mean(errors),"seconds",time.monotonic()-start,flush=True)
        if epoch in epochs:
            model.save_pretrained(output/f"adapter-{epoch}")
            if args.mode=="replay":
                evaluate(epoch,lambda sha,stage:(args.part==-1 and stage in ("dev","retro")) or
                                              (args.part>=0 and stage=="train" and folds[sha]==args.part))
    (output/"completed.json").write_text(json.dumps(dict(parameters=total,trainable=mutable,training=len(order),epochs=epochs,**(dict(unique_original=len(pool)-len(observed),observed_archive=len(observed),archive_copies=args.observed_copies) if observed else {}))))


if __name__=="__main__":
    main()
