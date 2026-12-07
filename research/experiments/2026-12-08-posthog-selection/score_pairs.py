"""Score every discovered Jest file for each prepared change."""
import argparse
import gzip
import json
import os
from pathlib import Path
import time

os.environ.setdefault("TORCH_COMPILE_DISABLE", "1")

import torch
from prompt import prompt_tokens
from transformers import AutoModelForCausalLM, AutoModelForSequenceClassification, AutoTokenizer

parser=argparse.ArgumentParser()
parser.add_argument('inputs',type=Path)
parser.add_argument('out',type=Path)
parser.add_argument('--model',required=True)
parser.add_argument('--qwen',action='store_true')
parser.add_argument('--batch',type=int,default=128)
parser.add_argument('--part',type=int,default=0)
parser.add_argument('--parts',type=int,default=1)
parser.add_argument('--smoke',action='store_true')
parser.add_argument("--protocol",choices=["reranker","coder"],default="reranker")
args=parser.parse_args()
args.out.mkdir(parents=True,exist_ok=True)
torch.set_num_threads(3)
tokenizer=AutoTokenizer.from_pretrained(args.model)
if args.qwen:
    model=AutoModelForCausalLM.from_pretrained(args.model,torch_dtype=torch.bfloat16,
                                               attn_implementation='sdpa').cuda().eval()
    prefix,delimiter,suffix=prompt_tokens(tokenizer,args.protocol)
    yes,no=[tokenizer.convert_tokens_to_ids(w) for w in ('yes','no')]
else:
    model=AutoModelForSequenceClassification.from_pretrained(args.model,torch_dtype=torch.bfloat16,
                                                             attn_implementation='sdpa').cuda().eval()


def batches(case):
    queries=case.get("queries")
    unique=list(dict.fromkeys(queries)) if queries is not None else [case["query"]]
    encoded=tokenizer(unique,add_special_tokens=False,truncation=True,max_length=634)["input_ids"]
    heads={q:(prefix+ids+delimiter if args.qwen else [tokenizer.cls_token_id]+ids+[tokenizer.sep_token_id])
           for q,ids in zip(unique,encoded,strict=True)}
    tail=suffix if args.qwen else [tokenizer.sep_token_id]
    docs=tokenizer(case["docs"],add_special_tokens=False,truncation=True,max_length=1024)["input_ids"]
    if queries is None:
        queries=[case["query"]]*len(docs)
    seq=[]
    for q,d in zip(queries,docs,strict=True):
        head=heads[q]
        seq.append(head+d[:1024-len(head)-len(tail)]+tail)
    order=sorted(range(len(seq)),key=lambda i:len(seq[i]))
    for start in range(0,len(order),args.batch):
        indices=order[start:start+args.batch]
        seqs=[seq[i] for i in indices]
        width=max(map(len,seqs))
        pads=[[tokenizer.pad_token_id]*(width-len(seq)) for seq in seqs]
        masks=[[0]*len(pad) for pad in pads]
        if args.qwen:
            ids=[p+s for p,s in zip(pads,seqs)]
            mask=[m+[1]*len(s) for m,s in zip(masks,seqs)]
        else:
            ids=[s+p for s,p in zip(seqs,pads)]
            mask=[[1]*len(s)+m for s,m in zip(seqs,masks)]
        yield indices,torch.tensor(ids,device='cuda'),torch.tensor(mask,device='cuda')


@torch.inference_mode()
def score(case):
    scores=[None]*len(case['paths'])
    for indices,ids,mask in batches(case):
        if args.qwen:
            logits=model(input_ids=ids,attention_mask=mask,use_cache=False,logits_to_keep=1).logits
            values=(logits[:, -1, yes].float()-logits[:, -1, no].float()).tolist()
        else:
            values=model(input_ids=ids,attention_mask=mask).logits.flatten().float().tolist()
        for i,value in zip(indices,values,strict=True):
            scores[i]=value
    return scores


inputs=sorted(args.inputs.glob('*.json.gz'))[args.part::args.parts]
assert inputs
if args.smoke:
    inputs=inputs[:1]
for path in inputs:
    with gzip.open(path,'rt') as f:
        case=json.load(f)
    output=args.out/f"{case['sha']}.json"
    if output.exists():
        continue
    start=time.monotonic()
    scores=score(case)
    seconds=time.monotonic()-start
    assert len(scores)==len(case['paths']) and all(value is not None for value in scores)
    tmp=output.with_suffix('.tmp')
    tmp.write_text(json.dumps({'sha':case['sha'],'seconds':seconds,'paths':case['paths'],'scores':scores,
                               'missing':case['missing']},allow_nan=False))
    tmp.replace(output)
    print(case['sha'][:10],len(scores),round(seconds,2),flush=True)
