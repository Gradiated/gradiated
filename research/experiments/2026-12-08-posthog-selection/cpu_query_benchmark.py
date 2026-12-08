"""Measure resident CPU-only all-file ranking with the same frozen query adapter and test windows."""
import argparse
import gzip
import json
import os
from pathlib import Path
import time

import numpy as np
from peft import PeftModel
import torch
from torch.nn.functional import normalize
from transformers import AutoModel,AutoTokenizer
from query_tune import Queries


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    for k in ("data","adapter","out"):parser.add_argument(k,type=Path)
    parser.add_argument("--precision",choices=("fp32","int8"),required=True);parser.add_argument("--cores",type=int,default=4)
    parser.add_argument("--partition",type=int,default=0);parser.add_argument("--parts",type=int,default=1)
    parser.add_argument("--core-offset",type=int,default=0)
    parser.add_argument("--query-cap",type=int,help="Encode at most this many uniformly spaced original query windows")
    parser.add_argument("--repeats-only",action="store_true",help="Warm up one chronological request, then time the ten prespecified requests")
    a=parser.parse_args();assert 0<=a.partition<a.parts and a.core_offset>=0
    a.out.mkdir(parents=True,exist_ok=True)
    aff=sorted(os.sched_getaffinity(0))[a.core_offset:a.core_offset+a.cores];assert len(aff)==a.cores;os.sched_setaffinity(0,aff);torch.set_num_threads(len(aff));torch.set_num_interop_threads(1)
    assert not torch.cuda.is_available()
    clock=time.monotonic;start=clock();model_root=a.data/"models/nomic"
    tok=AutoTokenizer.from_pretrained(model_root,local_files_only=True)
    base=AutoModel.from_pretrained(model_root,trust_remote_code=True,torch_dtype=torch.float32,local_files_only=True)
    model=PeftModel.from_pretrained(base,a.adapter,is_trainable=False).merge_and_unload().eval()
    params=sum(p.numel() for p in model.parameters());assert params<1_000_000_000
    if a.precision=="int8":
        from torch.ao.quantization import per_channel_dynamic_qconfig,quantize_dynamic
        model=quantize_dynamic(model,{torch.nn.Linear:per_channel_dynamic_qconfig},inplace=True)
    loaded=clock();records=sorted((a.data/"retro").glob("*.json.gz"))
    metadata={};needed=set()
    for f in records:
        with gzip.open(f,"rt") as fp:r=json.load(fp)
        metadata[r["sha"]]=r["document_ids"];needed.update(r["document_ids"])
    docs={}
    for part in sorted((a.data/"encoded/nomic").glob("test-*.npz")):
        with np.load(part) as data:
            keys=data["keys"];ix=[i for i,k in enumerate(keys) if int(k) in needed]
            if not ix:continue
            offsets=data["offsets"];arr=data["embeddings"]
            for i in ix:docs[int(keys[i])]=torch.from_numpy(arr[offsets[i]:offsets[i+1]].copy())
    assert set(docs)==needed
    ready=clock();results=[]
    def invoke(sha):
        t0=clock();seqs=Queries(tok).chunks(a.data/"retro"/(sha+".json.gz"))
        if a.query_cap and len(seqs)>a.query_cap:
            seqs=[seqs[j] for j in np.linspace(0,len(seqs)-1,a.query_cap).round().astype(int)]
        tokenized=clock();queries=[]
        with torch.inference_mode():
            for i in range(0,len(seqs),24):
                rows=seqs[i:i+24];width=max(map(len,rows))
                ids=torch.tensor([v+[tok.pad_token_id]*(width-len(v)) for v in rows])
                mask=torch.tensor([[1]*len(v)+[0]*(width-len(v)) for v in rows])
                queries.append(normalize(model(input_ids=ids,attention_mask=mask).last_hidden_state[:,0].float(),dim=-1))
            q=torch.cat(queries);encoded=clock();bank=[docs[k] for k in metadata[sha]]
            vec=torch.cat(bank).float();owner=torch.repeat_interleave(torch.arange(len(bank)),torch.tensor([len(d) for d in bank]),output_size=len(vec))
            first=None;top=None
            for i in range(0,len(q),16):
                cos=q[i:i+16]@vec.T
                pooled=torch.full((len(cos),len(bank)),-2.).scatter_reduce_(1,owner.expand_as(cos),cos,reduce="amax")
                if first is None:first=pooled[0]
                candidates=pooled if top is None else torch.cat((top,pooled))
                top=torch.topk(candidates,min(3,len(candidates)),dim=0).values
            value=torch.stack((first,top[0],top.mean(0)),1).numpy()
        assert value.shape==(len(bank),3) and np.isfinite(value).all()
        done=clock()
        return value,dict(sha=sha,files=len(bank),query_windows=len(seqs),total=done-t0,
                          read_and_tokenize=tokenized-t0,query_forward=encoded-tokenized,all_file_comparison=done-encoded)
    for record in ([] if a.repeats_only else records[a.partition::a.parts]):
        sha=record.name.split(".")[0];v,r=invoke(sha);results.append(r)
        np.savez_compressed(a.out/(sha+".npz"),values=v,seconds=r["total"])
    with gzip.open(Path.home()/"night/cli/cli-benchmark-plan.json.gz","rt") as fp:chron=json.load(fp)
    steady=[]
    if a.repeats_only:invoke(chron[0]["sha"])
    for c in chron[a.partition::a.parts]:
        _,r=invoke(c["sha"]);steady.append(r)
    result=dict(precision=a.precision,query_cap=a.query_cap,partition=a.partition,parts=a.parts,parameters_before_quantization=params,cores=aff,worker_cpu_model=next(
          (v.split(":",1)[1].strip() for v in Path("/proc/cpuinfo").read_text().splitlines() if v.startswith("model name")),"unknown"),
          torch_version=torch.__version__,quantized_engine=torch.backends.quantized.engine,model_load_seconds=loaded-start,index_load_seconds=ready-loaded,
          resident_document_versions=len(docs),index_embedding_bytes=sum(v.numel()*v.element_size() for v in docs.values()),
          first_pass=results,repeated_requests=steady)
    (a.out/"timings.json").write_text(json.dumps(result,indent=2))
    print(a.precision,len(results),np.median([r["total"] for r in results]),flush=True)


if __name__=="__main__":main()
