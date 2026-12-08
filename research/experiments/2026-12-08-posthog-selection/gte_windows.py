"""Use the existing trained GTE to cross-encode every token window of every candidate test."""
import argparse
from collections import Counter
from functools import lru_cache
import gzip
import json
import os
from pathlib import Path
import re
import sqlite3
import time
import zlib

os.environ.setdefault("TORCH_COMPILE_DISABLE","1")
import numpy as np
import torch
from transformers import AutoModelForSequenceClassification, AutoTokenizer


def words(s):
    return {w for w in re.findall(r"[a-z0-9]{3,}",re.sub(r"([a-z])([A-Z])",r"\1 \2",s).lower())
            if w not in {"frontend","src","products","test","tests","jest","const","function","import","from","return","false","true","expect","string","this","that"}}


def main():
    parser=argparse.ArgumentParser()
    for arg in ("corpus","model","out"):
        parser.add_argument(arg,type=Path)
    parser.add_argument("--part",type=int,required=True)
    parser.add_argument("--parts",type=int,default=8)
    parser.add_argument("--stages",nargs="+",default=["dev","retro"])
    parser.add_argument("--limit",type=int)
    args=parser.parse_args()
    args.out.mkdir(exist_ok=True,parents=True)
    torch.set_num_threads(2)
    tok=AutoTokenizer.from_pretrained(args.model,local_files_only=True)
    model=AutoModelForSequenceClassification.from_pretrained(args.model,local_files_only=True,torch_dtype=torch.bfloat16,
                                                            attn_implementation="sdpa").cuda().eval()
    n=sum(v.numel() for v in model.parameters())
    assert n<1_000_000_000
    print("parameters",n,flush=True)
    db=sqlite3.connect(args.corpus/"corpus.sqlite")
    def ids(s):
        return tok.encode(s,add_special_tokens=False,verbose=False)
    @lru_cache(maxsize=6000)
    def document(ident):
        name,source=db.execute("select path,source from tests where id=?",(ident,)).fetchone()
        raw=zlib.decompress(source).decode(errors="replace")
        head=ids(name+"\n")[:64]
        tokens=ids(raw)
        width=448-len(head)
        doc=[]
        for i in range(0,max(1,len(tokens)),width-48):
            doc.append(head+tokens[i:i+width])
            if i+width>=len(tokens): break
        return name,words(name)|words(raw[:1800]),doc
    @torch.inference_mode()
    def score(r):
        segments=[]
        # Index each hunk separately. Keep relevant file identity available for repeated common symbols.
        for path,patch in r["diff"]:
            for span in re.split(r"(?m)^(?=@@ )",patch):
                if not span.strip(): continue
                segments.append((path,span,words(path),words(span)))
        df=Counter(w for _,_,a,b in segments for w in a|b)
        weight={w:np.log1p(len(segments)/(f+.5)) for w,f in df.items()}
        paths=r["paths"]
        start=time.monotonic()
        prefix=ids("Changed files: "+", ".join(r["changed_paths"]))[:70]
        fallback=ids(r["compact"])[:224]
        @lru_cache(maxsize=None)
        def query(i):
            if i<0: return fallback
            name,span,*_=segments[i]
            return prefix+ids("\n"+name+"\n"+span)[:224-len(prefix)]
        output=np.empty((len(paths),3),dtype=np.float32)
        count=total=0
        # The file group size bounds host memory for large inventories and permits length sorting.
        for start_idx in range(0,len(paths),96):
            lists=[]
            rows=[]
            for j in range(start_idx,min(start_idx+96,len(paths))):
                name,docwords,windows=document(r["document_ids"][j])
                assert paths[j]==name
                pathwords=words(name)
                rank=[sum(weight[w] for w in docwords&b)+3*sum(weight[w] for w in pathwords&a)
                      for _,_,a,b in segments]
                idx=int(np.argmax(rank)) if rank and max(rank)>0 else -1
                q=[tok.cls_token_id]+query(idx)+[tok.sep_token_id]
                lists.append([])
                for w in windows:
                    seq=q+w+[tok.sep_token_id]
                    rows.append((j-start_idx,seq,len(lists[-1])))
                    lists[-1].append(0.)
                    total+=len(seq)
            count+=len(rows)
            rows.sort(key=lambda t:len(t[1]))
            for off in range(0,len(rows),96):
                group=rows[off:off+96]
                width=max(len(row) for _,row,_ in group)
                tokens=torch.tensor([row+[tok.pad_token_id]*(width-len(row)) for _,row,_ in group],device="cuda")
                mask=torch.tensor([[1]*len(row)+[0]*(width-len(row)) for _,row,_ in group],device="cuda")
                logits=model(input_ids=tokens,attention_mask=mask).logits.flatten().float().tolist()
                for (j,_,part),value in zip(group,logits,strict=True):
                    lists[j][part]=value
            for j,v in enumerate(lists):
                output[start_idx+j]=[v[0],max(v),np.mean(sorted(v,reverse=True)[:3])]
        return output,count,total,time.monotonic()-start
    for stage in args.stages:
        dest=args.out/stage; dest.mkdir(exist_ok=True)
        files=sorted((args.corpus/stage).glob("*.json.gz"))[args.part::args.parts]
        if args.limit: files=files[:args.limit]
        for f in files:
            out=dest/(f.name.split(".")[0]+".npz")
            if out.exists(): continue
            with gzip.open(f,"rt") as fp: r=json.load(fp)
            values,count,tokens,sec=score(r)
            assert np.isfinite(values).all()
            temp=out.with_suffix(".tmp.npz")
            np.savez_compressed(temp,values=values,seconds=sec,pairs=count,tokens=tokens)
            temp.replace(out)
            print(stage,r["sha"][:10],len(values),count,tokens,round(sec,2),flush=True)


if __name__=="__main__":
    main()
