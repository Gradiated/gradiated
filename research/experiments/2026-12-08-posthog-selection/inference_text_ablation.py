"""Score the same files after withholding test bodies or source diff windows at inference."""
import argparse
import gzip
import json
from pathlib import Path

import numpy as np
from peft import PeftModel
import torch
from transformers import AutoModel,AutoTokenizer
from dense_rank import compare_chunks,load_documents
from query_tune import Queries


@torch.inference_mode()
def main():
    parser=argparse.ArgumentParser(description=__doc__)
    for name in ("data","adapter","out"):parser.add_argument(name,type=Path)
    parser.add_argument("--phase",required=True,choices=("dev","retro"))
    args=parser.parse_args();args.out.mkdir(exist_ok=True,parents=True)
    records=sorted((args.data/args.phase).glob("*.json.gz"))
    def read(path):
        with gzip.open(path,"rt") as fp:return json.load(fp)
    paths=sorted({p for f in records for p in read(f)["paths"]})
    root=args.data/"models/nomic";tok=AutoTokenizer.from_pretrained(root,local_files_only=True)
    model=AutoModel.from_pretrained(root,trust_remote_code=True,torch_dtype=torch.bfloat16,local_files_only=True).cuda().eval()
    query=Queries(tok);path_bank={}
    for i in range(0,len(paths),64):
        batch=paths[i:i+64]
        seqs=[tok.build_inputs_with_special_tokens(tok.encode("Jest test: "+p+"\n",add_special_tokens=False,verbose=False)[:80]) for p in batch]
        vec=query.encode(model,seqs).half()
        path_bank.update({p:vec[j:j+1] for j,p in enumerate(batch)})
    model=PeftModel.from_pretrained(model,args.adapter,is_trainable=False).eval()
    docs=load_documents(args.data/"encoded/nomic")
    counts=[]
    for f in records:
        r=read(f);sha=r["sha"];dest=args.out/(sha+".npz")
        if dest.exists():continue
        views={"full":query.chunks(f),"paths":query.tokenize_entries([("Changed files:\n","\n".join(r["changed_paths"]))]),
               "compact":query.tokenize_entries([("",r["compact"])])}
        code=[docs[k] for k in r["document_ids"]];names=[path_bank[p] for p in r["paths"]]
        values={}
        for qkind,seqs in views.items():
            q=torch.cat([query.encode(model,seqs[i:i+32]) for i in range(0,len(seqs),32)])
            for dkind,bank in (("code",code),("paths",names)):
                v=compare_chunks(q,bank)[:,1].cpu().numpy()
                assert np.isfinite(v).all() and len(v)==len(r["paths"])
                values[qkind+"_"+dkind]=v
        np.savez_compressed(dest,**values)
        counts.append(dict(sha=sha,query_windows={k:len(v) for k,v in views.items()},
                           test_windows=dict(code=sum(len(b) for b in code),paths=len(names))))
    (args.out/"counts.json").write_text(json.dumps(counts))


if __name__=="__main__":main()
