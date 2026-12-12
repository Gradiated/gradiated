"""Build content-cached contextual token representations from complete test files and PR source diffs."""
import argparse
from collections import Counter
import gzip
import json
from pathlib import Path
import re
import sqlite3
import time
import zlib
import numpy as np
import torch
from torch.nn.functional import normalize
from transformers import AutoModel, AutoTokenizer
from query_tune import Queries


def main():
    parser=argparse.ArgumentParser()
    for arg in ("dense","tokens","out"):parser.add_argument(arg,type=Path)
    parser.add_argument("--part",type=int,required=True);parser.add_argument("--parts",type=int,default=4)
    a=parser.parse_args();a.out.mkdir(exist_ok=True,parents=True)
    path=a.dense/"models/nomic";tok=AutoTokenizer.from_pretrained(path,local_files_only=True)
    net=AutoModel.from_pretrained(path,trust_remote_code=True,torch_dtype=torch.bfloat16,local_files_only=True).cuda().eval()
    qreader=Queries(tok)
    rng=np.random.default_rng(8149)
    proj=np.linalg.qr(rng.standard_normal((net.config.hidden_size,128)))[0].astype(np.float32)
    projection=torch.tensor(proj,device="cuda")
    stop=set("the this const return var import from export function class with and for that expect jest frontend src test describe represent query searching relevant code changed files string true false null new mock async await when then else typescript tests require default undefined number should using into are have was you not has".split())
    vocab=tok.convert_ids_to_tokens(range(len(tok)))
    def quality(token):
        t=token.removeprefix("##").lower()
        if t in stop or not re.fullmatch(r"[a-z][a-z0-9_]{2,}",t):return 0.
        return min(1.7,.6+len(t)/10)
    lexical=np.array([quality(t) for t in vocab]);hashes=rng.random(len(tok))
    def select(seqs,cap,head):
        ids=np.concatenate([np.asarray(s,dtype=np.int32) for s in seqs])
        unique,counts=np.unique(ids,return_counts=True)
        allowed=lexical[unique]>0;valid=unique[allowed];frequency=counts[allowed]
        # Include names from the prefix, recurring domain terms and a seeded sample of rarer terms.
        priority=lexical[valid]*(1+.25*np.log1p(frequency))
        selected=list(dict.fromkeys(int(i) for i in head if lexical[i]>0))[:cap//5]
        for j in np.argsort(-priority-.02*hashes[valid],kind="stable"):
            token=int(valid[j])
            if token not in selected: selected.append(token)
            if len(selected)>=3*cap//4:break
        remaining=[int(i) for i in valid if i not in selected];remaining.sort(key=lambda i:hashes[i])
        selected+=remaining[:cap-len(selected)]
        return selected or [tok.cls_token_id]
    @torch.inference_mode()
    def encode(groups,cap):
        n=len(groups);allrows=[];owners=[]
        table=np.full((n,len(tok)),-1,dtype=np.int32);ids=np.full((n,cap),-1,dtype=np.int32)
        for j,(seqs,head) in enumerate(groups):
            chosen=select(seqs,cap,head)
            table[j,chosen]=j*cap+np.arange(len(chosen))
            ids[j,:len(chosen)]=chosen
            allrows.extend(seqs);owners.extend([j]*len(seqs))
        table=torch.from_numpy(table).cuda()
        acc=torch.zeros((n*cap,128),device="cuda");count=torch.zeros(n*cap,device="cuda")
        order=sorted(range(len(allrows)),key=lambda i:len(allrows[i]))
        for off in range(0,len(order),64):
            ix=order[off:off+64];s=[allrows[i] for i in ix];w=max(map(len,s))
            mat=np.full((len(ix),w),tok.pad_token_id,dtype=np.int64)
            for j,row in enumerate(s):mat[j,:len(row)]=row
            tokens=torch.from_numpy(mat).cuda();mask=tokens!=tok.pad_token_id
            hidden=net(input_ids=tokens,attention_mask=mask).last_hidden_state
            entries=table[torch.tensor([owners[i] for i in ix],device="cuda")[:,None],tokens]
            keep=entries>=0; owner=entries[keep].long()
            vec=normalize(hidden[keep].float(),dim=-1)@projection
            acc.index_add_(0,owner,vec);count.index_add_(0,owner,torch.ones_like(owner,dtype=torch.float32))
        result=normalize(acc,dim=-1).half().reshape(n,cap,-1).cpu().numpy()
        assert np.array_equal(count.reshape(n,cap).cpu().numpy()>0,ids>=0)
        return ids,result
    db=sqlite3.connect(f"file:{a.tokens}?mode=ro",uri=True)
    existing=set()
    for f in (a.out/"docs").glob(f"part-{a.part}-*.npz"):
        with np.load(f) as data: existing.update(data["keys"].tolist())
    items=[];groups=[]
    dest=a.out/"docs";dest.mkdir(exist_ok=True)
    def flush():
        ids,vec=encode(groups,128);tmp=dest/f"writing-{a.part}.tmp.npz"
        np.savez(tmp,keys=np.asarray(items),ids=ids,vec=vec)
        tmp.replace(dest/f"part-{a.part}-{items[0]}-{items[-1]}.npz");groups.clear();items.clear()
    start=time.monotonic()
    for key,name,of,raw in db.execute("SELECT id,path,offsets,tokens FROM docs WHERE id % ? = ? ORDER BY id",(a.parts,a.part)):
        if key in existing:continue
        offsets=np.frombuffer(of,np.int32);v=np.frombuffer(zlib.decompress(raw),np.uint16)
        rows=[v[s:e] for s,e in zip(offsets[:-1],offsets[1:],strict=True)]
        head=tok.encode(name,add_special_tokens=False,verbose=False)
        groups.append((rows,head));items.append(key)
        if len(items)==48:flush()
    if items: flush()
    print("document seconds",round(time.monotonic()-start,1),flush=True)
    for phase in ("train","dev","retro","fresh"):
        out=a.out/phase;out.mkdir(exist_ok=True)
        for f in sorted((a.dense/phase).glob("*.json.gz")):
            sha=f.name.split(".")[0];target=out/(sha+".npz")
            if int(sha[:8],16)%a.parts!=a.part or target.exists():continue
            with gzip.open(f,"rt") as fp:r=json.load(fp)
            rows=qreader.chunks(f)
            head=tok.encode("\n".join(r["changed_paths"]),add_special_tokens=False,verbose=False)
            ids,vec=encode([(rows,head)],64)
            tmp=target.with_suffix(".tmp.npz");np.savez(tmp,ids=ids[0],vec=vec[0]);tmp.replace(target)
    db.close();print("done",a.part,flush=True)


if __name__=="__main__":main()
