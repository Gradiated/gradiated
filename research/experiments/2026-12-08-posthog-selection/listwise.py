"""Fine-tune a Qwen reranker with one replay-positive and seven mined negatives per list."""
import argparse
import gzip
import json
import math
import os
from pathlib import Path
import random

import torch
import torch.distributed as dist
import torch.nn.functional as F
from torch.nn.parallel import DistributedDataParallel
from peft import get_peft_model, LoraConfig, TaskType
from transformers import AutoModelForCausalLM, AutoTokenizer

p=argparse.ArgumentParser()
p.add_argument("data",type=Path)
p.add_argument("base",type=Path)
p.add_argument("out",type=Path)
p.add_argument("--epochs",type=int,default=4)
args=p.parse_args()
rank=int(os.environ["LOCAL_RANK"])
world=int(os.environ["WORLD_SIZE"])
torch.cuda.set_device(rank)
torch.set_num_threads(2)
torch.manual_seed(20261208)
dist.init_process_group("nccl")
tok=AutoTokenizer.from_pretrained(args.base)
model=AutoModelForCausalLM.from_pretrained(args.base,dtype=torch.bfloat16,attn_implementation="sdpa").cuda()
total_params=sum(p.numel() for p in model.parameters())
assert total_params<1_000_000_000
model=get_peft_model(model,LoraConfig(r=8,lora_alpha=16,lora_dropout=.05,target_modules=["q_proj","k_proj","v_proj","o_proj"],task_type=TaskType.CAUSAL_LM))
model=DistributedDataParallel(model,device_ids=[rank],gradient_as_bucket_view=True)
optimizer=torch.optim.AdamW((p for p in model.parameters() if p.requires_grad),lr=4e-5)
def encode(text):
    return tok.encode(text,add_special_tokens=False)
prefix=encode('<|im_start|>system\nJudge whether the Document meets the requirements based on the Query and the Instruct provided. Note that the answer can only be "yes" or "no".<|im_end|>\n<|im_start|>user\n<Instruct>: Given a pull request diff, rank a test file higher if the change could cause that test to fail.\n<Query>: ')
sep=encode('\n<Document>: ')
suffix=encode('<|im_end|>\n<|im_start|>assistant\n<think>\n\n</think>\n\n')
yes,no=[tok.convert_tokens_to_ids(s) for s in ("yes","no")]
# Identical fixed prompt and context budget for mining, training and inference.
cases=json.loads((args.data/"cases.json").read_text())
excluded=json.loads((args.data/"excluded.json").read_text())
items=[]
for case in sorted(cases,key=lambda r:r["sha"]):
    sha=case["sha"]
    with gzip.open(args.data/"inputs"/f"{sha}.json.gz","rt") as fp:
        inp=json.load(fp)
    scores=json.loads((args.data/"scores"/f"{sha}.json").read_text())
    paths=inp["paths"]
    assert inp["missing"]==0 and scores["paths"]==paths and len(paths)==len(set(paths))
    gold=set(case["gold"])
    assert gold<=set(excluded[sha])
    rng=random.Random(sha)
    order=list(range(len(paths)))
    rng.shuffle(order)
    order.sort(key=lambda i:scores["scores"][i],reverse=True)
    avoid=set(excluded[sha])
    neg=[i for i in order if paths[i] not in avoid]
    bands=(neg[:24],neg[24:128],neg[128:])
    head=prefix+encode(inp["query"])[:634]+sep
    # Preselect all epochs' negatives so the tokenizer only encodes documents needed by this run.
    for target in sorted(gold):
        pos=paths.index(target)
        draws=[]
        for epoch in range(args.epochs):
            ids=[pos]+rng.sample(bands[0],3)+rng.sample(bands[1],2)+rng.sample(bands[2],2)
            rng.shuffle(ids)
            docs=tok([inp["docs"][i] for i in ids],add_special_tokens=False,truncation=True,
                     max_length=1024-len(head)-len(suffix))["input_ids"]
            draws.append(([head+d+suffix for d in docs],ids.index(pos)))
        items.append(draws)
if rank==0:
    print("base_parameters",total_params,"training_changes",len(cases),"lists_per_epoch",len(items),flush=True)
rng=random.Random(173)
for epoch in range(args.epochs):
    order=list(range(len(items)))
    rng.shuffle(order)
    model.train()
    loss_total=torch.zeros((),device="cuda")
    for start in range(0,len(order),world):
        chunk=order[start:start+world]
        valid=rank<len(chunk)
        item=chunk[rank] if valid else chunk[0]
        seqs,target=items[item][epoch]
        width=max(map(len,seqs))
        ids=torch.tensor([[tok.pad_token_id]*(width-len(s))+s for s in seqs],device="cuda")
        mask=torch.tensor([[0]*(width-len(s))+[1]*len(s) for s in seqs],device="cuda")
        logits=model(input_ids=ids,attention_mask=mask,use_cache=False,logits_to_keep=1).logits
        margins=logits[:,-1,yes].float()-logits[:,-1,no].float()
        loss=F.cross_entropy(margins[None,:],torch.tensor([target],device="cuda"))
        scaled=loss*(world/len(chunk) if valid else 0.)
        scaled.backward()
        torch.nn.utils.clip_grad_norm_(model.parameters(),1.)
        optimizer.step()
        optimizer.zero_grad(set_to_none=True)
        loss_total+=loss.detach()*valid
    dist.all_reduce(loss_total)
    assert torch.isfinite(loss_total)
    if rank==0:
        folder=args.out/f"epoch-{epoch+1}"
        model.module.save_pretrained(folder)
        tok.save_pretrained(folder)
        (folder/"ready").touch()
        print("epoch",epoch+1,"avg_loss",loss_total.item()/len(items),flush=True)
    dist.barrier()
dist.destroy_process_group()
