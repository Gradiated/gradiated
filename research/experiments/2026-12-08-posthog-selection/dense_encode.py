"""Index complete test files by content and encode all source diff windows using a pinned bi-encoder."""
import argparse
import gzip
import json
from pathlib import Path
import sqlite3
import time
import zlib

import numpy as np
import torch
from torch.nn.functional import normalize
from transformers import AutoModel, AutoTokenizer
from transformers.utils import logging


def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("data",type=Path)
    parser.add_argument("family",choices=("qwen","nomic","codet5"))
    parser.add_argument("partition",type=int)
    parser.add_argument("--parts",type=int,default=4)
    parser.add_argument("--batch",type=int,default=72)
    parser.add_argument("--documents-only",action="store_true",help="Index tests while leaving PR encoding to the fitted query adapter")
    args=parser.parse_args()
    logging.set_verbosity_error()
    torch.set_num_threads(2)
    num=args.partition
    path=args.data/"models"/args.family
    output=args.data/"encoded"/args.family
    output.mkdir(exist_ok=True,parents=True)
    tok=AutoTokenizer.from_pretrained(path,local_files_only=True)
    opts={"local_files_only":True,"torch_dtype":torch.bfloat16}
    if args.family in ("nomic","codet5"):
        opts.update(trust_remote_code=True)
    else:
        opts.update(attn_implementation="sdpa")
    model=AutoModel.from_pretrained(path,**opts).cuda().eval()
    parameters=sum(p.numel() for p in model.parameters())
    assert parameters<1_000_000_000
    print("base_parameters",parameters,flush=True)
    def token_ids(s):
        return tok.encode(s,add_special_tokens=False,verbose=False)
    def windows(prefix,body):
        lead=token_ids(prefix)[:80]
        payload=token_ids(body)
        width=448-len(lead)-tok.num_special_tokens_to_add(pair=False)
        stride=width-48
        chunks=[]
        for i in range(0,max(1,len(payload)),stride):
            chunks.append(tok.build_inputs_with_special_tokens(lead+payload[i:i+width]))
            if i+width>=len(payload):
                break
        return chunks
    @torch.inference_mode()
    def embed(seqs):
        sorted_indices=sorted(range(len(seqs)),key=lambda i:len(seqs[i]))
        outputs=None
        for offset in range(0,len(seqs),args.batch):
            ix=sorted_indices[offset:offset+args.batch]
            part=[seqs[i] for i in ix]
            width=max(map(len,part))
            ids=torch.tensor([s+[tok.pad_token_id]*(width-len(s)) for s in part],device="cuda")
            masks=torch.tensor([[1]*len(s)+[0]*(width-len(s)) for s in part],device="cuda")
            output=model(input_ids=ids,attention_mask=masks)
            if args.family=="codet5":
                pooled=output
            else:
                hidden=output.last_hidden_state
                pooled=(hidden[:,0] if args.family=="nomic" else hidden[torch.arange(len(ix),device="cuda"),masks.sum(1)-1])
            arr=normalize(pooled.float(),dim=-1).half().cpu().numpy()
            if outputs is None:
                outputs=np.empty((len(seqs),arr.shape[1]),np.float16)
            outputs[ix]=arr
        return outputs
    db=sqlite3.connect(args.data/"corpus.sqlite")
    previous=set()
    for part in output.glob(f"test-{num}-*.npz"):
        with np.load(part) as a:
            previous.update(int(i) for i in a["keys"])
    docs=0
    tokens=0
    count=0
    started=time.monotonic()
    def flush(block,keys):
        nonlocal tokens,count,docs
        seqs=[s for rows in block for s in rows]
        offsets=np.r_[0,np.cumsum([len(x) for x in block])]
        embeddings=embed(seqs)
        target=output/f"test-{num}-{keys[0]}-{keys[-1]}.npz"
        temp=target.with_suffix(".tmp.npz")
        np.savez(temp,keys=np.asarray(keys),offsets=offsets,embeddings=embeddings)
        temp.replace(target)
        tokens+=sum(map(len,seqs));count+=len(seqs);docs+=len(keys)
    rows=[];keys=[]
    for key,name,source in db.execute("SELECT id,path,source FROM tests WHERE (id % ?) = ? ORDER BY id",(args.parts,num)):
        if key in previous:
            continue
        chunks=windows("Jest test: "+name+"\n",zlib.decompress(source).decode("utf8","replace"))
        rows.append(chunks);keys.append(key)
        if len(rows)>=96:
            flush(rows,keys);rows=[];keys=[]
    if rows:
        flush(rows,keys)
    db.close()
    sec=time.monotonic()-started
    instruction=("Represent this query for searching relevant code: " if args.family=="nomic" else
                 "Instruct: Retrieve a Jest test whose behavior could fail after this source change.\nQuery: ")
    if args.family=="codet5":instruction=""
    q_count=0
    for stage in (() if args.documents_only else ("train","dev","retro","fresh")):
        folder=output/stage
        folder.mkdir(exist_ok=True)
        for file in sorted((args.data/stage).glob("*.json.gz")):
            sha=file.name.split(".")[0]
            if int(sha[:8],16)%args.parts!=num:
                continue
            target=folder/(sha+".npy")
            if target.exists():
                continue
            with gzip.open(file,"rt") as fp:
                c=json.load(fp)
            # Index all source hunks. Add compact global context and the names of non-code changes.
            segments=windows(instruction,c["compact"])
            segments+=windows(instruction+"Changed files:\n","\n".join(c["changed_paths"]))
            for name,diff in c["diff"]:
                segments+=windows(instruction+name+"\n",diff)
            arr=embed(segments)
            temp=target.with_suffix(".tmp.npy")
            np.save(temp,arr);temp.replace(target)
            q_count+=len(segments)
    metrics=dict(parameters=parameters,new_file_versions=docs,new_test_chunks=count,test_tokens=tokens,
                 index_seconds=sec,new_query_chunks=q_count,total_seconds=time.monotonic()-started)
    (output/f"timing-{num}-{time.time_ns()}.json").write_text(json.dumps(metrics))
    print(metrics,flush=True)


if __name__=="__main__":
    main()
