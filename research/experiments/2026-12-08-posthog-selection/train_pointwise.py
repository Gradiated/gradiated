"""Fit Qwen's yes/no logit difference to replay-confirmed test relevance."""
import argparse
import gzip
import json
import math
import os
from pathlib import Path
import random
import time

import torch
from prompt import prompt_tokens
import torch.distributed as dist
from torch.nn.parallel import DistributedDataParallel
from peft import LoraConfig, TaskType, get_peft_model
from transformers import AutoModelForCausalLM, AutoTokenizer, get_cosine_schedule_with_warmup

parser=argparse.ArgumentParser()
parser.add_argument('dataset',type=Path)
parser.add_argument('output',type=Path)
parser.add_argument('--model',default='Qwen/Qwen3-Reranker-0.6B')
parser.add_argument('--epochs',type=int,default=2)
parser.add_argument('--batch',type=int,default=64)
parser.add_argument('--smoke',action='store_true')
parser.add_argument("--protocol",choices=["reranker","coder"],default="reranker")
args=parser.parse_args()
rank=int(os.environ['LOCAL_RANK'])
world=int(os.environ['WORLD_SIZE'])
assert args.batch % world == 0
torch.cuda.set_device(rank)
torch.set_num_threads(4)
dist.init_process_group('nccl')
torch.manual_seed(7433)
tokenizer=AutoTokenizer.from_pretrained(args.model)
prefix,delimiter,suffix=prompt_tokens(tokenizer,args.protocol)
yes,no=[tokenizer.convert_tokens_to_ids(word) for word in ('yes','no')]

labels={case['sha']:set(case['gold']) for case in json.loads((args.dataset/'cases.json').read_text())}
rows=[]
for path in sorted((args.dataset/'inputs').glob('*.json.gz')):
    with gzip.open(path,'rt') as stream:
        case=json.load(stream)
    assert case['missing']==0 and len(case['paths'])==len(case['docs'])
    query=tokenizer.encode(case['query'],add_special_tokens=False,truncation=True,max_length=634)
    head=prefix+query+delimiter
    docs=tokenizer(case['docs'],add_special_tokens=False,truncation=True,
                   max_length=1024-len(head)-len(suffix))['input_ids']
    rows.extend((head+document+suffix,test in labels[case['sha']])
                for document,test in zip(docs,case['paths'],strict=True))
assert rows and sum(label for _,label in rows)>0
assert sum(label for _,label in rows)==sum(map(len,labels.values()))
weight=min(12., (len(rows)-sum(label for _,label in rows))/sum(label for _,label in rows))
positive_weight=torch.tensor(weight,device='cuda')
model=AutoModelForCausalLM.from_pretrained(args.model,dtype=torch.bfloat16,
                                       attn_implementation='sdpa').cuda()
base_count=sum(p.numel() for p in model.parameters())
assert base_count<1_000_000_000
if rank==0: print("base_parameters",base_count,flush=True)
config=LoraConfig(r=16,lora_alpha=32,lora_dropout=.05,target_modules=['q_proj','v_proj'],
                  task_type=TaskType.CAUSAL_LM)
model=get_peft_model(model,config)
model=DistributedDataParallel(model,device_ids=[rank],gradient_as_bucket_view=True)
optimizer=torch.optim.AdamW((p for p in model.parameters() if p.requires_grad),lr=1e-4)
total=args.epochs*math.ceil(len(rows)/args.batch)
scheduler=get_cosine_schedule_with_warmup(optimizer,max(1,int(.05*total)),total)
loss_fn=torch.nn.BCEWithLogitsLoss(reduction='none',pos_weight=positive_weight)
if rank==0:
    model.module.print_trainable_parameters()
    print('examples',len(rows),'positive',sum(y for _,y in rows),'steps',total,flush=True)
rng=random.Random(7433)
steps=0
for epoch in range(1,args.epochs+1):
    start=time.monotonic()
    order=list(range(len(rows)))
    rng.shuffle(order)
    running=torch.zeros((),device='cuda')
    batches=0
    model.train()
    for b in range(0,len(order),args.batch):
        full=order[b:b+args.batch]
        padded=full+[full[0]]*((-len(full))%world)
        batch=[rows[i] for i in padded[rank::world]]
        sequences,targets=zip(*batch,strict=True)
        max_length=max(map(len,sequences))
        ids=torch.tensor([[tokenizer.pad_token_id]*(max_length-len(s))+s for s in sequences],device='cuda')
        mask=torch.tensor([[0]*(max_length-len(s))+[1]*len(s) for s in sequences],device='cuda')
        valid=torch.tensor([i<len(full) for i in range(rank,len(padded),world)],device='cuda')
        labels_tensor=torch.tensor(targets,device='cuda',dtype=torch.float32)
        logits=model(input_ids=ids,attention_mask=mask,use_cache=False,logits_to_keep=1).logits
        margin=logits[:, -1, yes].float()-logits[:, -1, no].float()
        loss=(loss_fn(margin,labels_tensor)*valid).sum()*world/len(full)
        loss.backward()
        torch.nn.utils.clip_grad_norm_(model.parameters(),1.)
        optimizer.step()
        scheduler.step()
        optimizer.zero_grad(set_to_none=True)
        running+=loss.detach()
        steps+=1
        batches+=1
        if steps%25==0 or args.smoke or b+args.batch>=len(order):
            dist.all_reduce(running)
            assert torch.isfinite(running)
            if rank==0:
                print(f'epoch={epoch} step={steps}/{total} loss={running.item()/(batches*world):.4f} seconds={time.monotonic()-start:.1f}',flush=True)
            running.zero_()
            batches=0
        if args.smoke:
            break
    if rank==0:
        checkpoint=args.output/f'epoch-{epoch}'
        model.module.save_pretrained(checkpoint)
        tokenizer.save_pretrained(checkpoint)
        (checkpoint/'ready').touch()
    dist.barrier()
    if args.smoke:
        break
dist.destroy_process_group()
