"""Score a single PR with the frozen CodeRank query adapter and its cached test documents."""
import argparse
import gzip
import json
from pathlib import Path
import numpy as np
from peft import PeftModel
import torch
from transformers import AutoModel, AutoTokenizer

from dense_rank import compare_chunks
from query_tune import Queries


def main():
    parser=argparse.ArgumentParser()
    for arg in ("corpus","record","adapter","output"): parser.add_argument(arg,type=Path)
    parser.add_argument("--diff-view",choices=("unified","edits","sides"),default="unified")
    args=parser.parse_args()
    base=args.corpus/"models/nomic"
    tok=AutoTokenizer.from_pretrained(base,local_files_only=True)
    net=AutoModel.from_pretrained(base,trust_remote_code=True,torch_dtype=torch.bfloat16,local_files_only=True).cuda()
    model=PeftModel.from_pretrained(net,args.adapter,is_trainable=False).eval()
    with gzip.open(args.record,"rt") as fp: item=json.load(fp)
    ids=item["document_ids"];need=set(ids);docs={}
    for part in sorted((args.corpus/"encoded/nomic").glob("test-*.npz")):
        with np.load(part) as data:
            keys=data["keys"]; rows=np.flatnonzero(np.isin(keys,list(need)))
            if not len(rows): continue
            offsets=data["offsets"];v=data["embeddings"]
            for i in rows: docs[int(keys[i])]=torch.from_numpy(v[offsets[i]:offsets[i+1]]).to("cuda")
            need.difference_update(docs)
            if not need: break
    if need: raise ValueError(f"{len(need)} test file versions missing from the index")
    queries=Queries(tok,diff_view=args.diff_view);tokens=queries.chunks(args.record)
    with torch.inference_mode():
        q=torch.cat([queries.encode(model,tokens[i:i+32]) for i in range(0,len(tokens),32)])
        scores=compare_chunks(q,[docs[k] for k in ids]).cpu().numpy()
    assert scores.shape==(len(ids),3) and np.isfinite(scores).all()
    args.output.parent.mkdir(exist_ok=True,parents=True)
    np.savez_compressed(args.output,values=scores)


if __name__=="__main__":
    main()
