"""Interpolate actual query-adapter weight deltas and score every file using the shared document index."""
import argparse
import gzip
import json
from pathlib import Path
import tempfile
import time
import numpy as np
from peft import PeftModel
import torch
from transformers import AutoModel, AutoTokenizer
from dense_rank import compare_chunks, load_documents
from query_tune import Queries


def main():
    parser=argparse.ArgumentParser()
    for arg in ("dense","spec","replay","warm","out"):parser.add_argument(arg,type=Path)
    parser.add_argument("--fold",type=int,required=True)
    a=parser.parse_args();a.out.mkdir(exist_ok=True,parents=True)
    spec=json.loads(a.spec.read_text());sources=spec.get("sources",{p:p for p in spec["shas"]})
    base_path=a.dense/"models/nomic";tok=AutoTokenizer.from_pretrained(base_path,local_files_only=True)
    qs=Queries(tok)
    base=AutoModel.from_pretrained(base_path,trust_remote_code=True,torch_dtype=torch.bfloat16,local_files_only=True).cuda()
    model=PeftModel.from_pretrained(base,a.replay/f"fold-{a.fold}/adapter-7",adapter_name="replay",is_trainable=False)
    model.load_adapter(a.warm/f"fold-{a.fold}/adapter-7",adapter_name="warm",is_trainable=False)
    bank=load_documents(a.dense/"encoded/nomic")
    tasks=[]
    for phase,ids in spec["shas"].items():
        for sha in ids:
            if (phase=="train" and spec["folds"][sha]==a.fold) or (phase!="train" and a.fold==-1):
                f=a.dense/sources[phase]/(sha+".json.gz")
                with gzip.open(f,"rt") as fp: item=json.load(fp)
                tasks.append((phase,sha,item["document_ids"],qs.chunks(f)))
    for pct in (25,50,75):
        name=f"mix{pct}";share=pct/100
        model.add_weighted_adapter(["replay","warm"],[1-share,share],name,combination_type="cat")
        model.set_adapter(name);model.eval()
        # Verify the combined weight of a real projection against independent dense delta arithmetic.
        layer=next(m for m in model.modules() if hasattr(m,"get_delta_weight") and hasattr(m,"lora_A") and name in m.lora_A)
        with torch.no_grad():
            mine=layer.get_delta_weight(name).float()
            target=(1-share)*layer.get_delta_weight("replay").float()+share*layer.get_delta_weight("warm").float()
            diff=float((mine-target).abs().max())
            assert torch.allclose(mine,target,atol=2e-6,rtol=3e-4),(diff,float(target.abs().max()))
        if a.fold==-1:
            dest=a.out/f"adapter-{pct}"
            if not dest.exists():
                with tempfile.TemporaryDirectory(dir=a.out) as folder:
                    model.save_pretrained(folder,selected_adapters=[name])
                    (Path(folder)/name).rename(dest)
        with torch.inference_mode():
            for phase,sha,keys,seqs in tasks:
                dest=a.out/f"epoch-{pct}"/phase/(sha+".npz")
                if dest.exists():continue
                dest.parent.mkdir(exist_ok=True,parents=True);start=time.monotonic()
                q=torch.cat([qs.encode(model,seqs[i:i+32]) for i in range(0,len(seqs),32)])
                scores=compare_chunks(q,[bank[k] for k in keys]).cpu().numpy()
                assert np.isfinite(scores).all() and len(scores)==len(keys)
                temp=dest.with_suffix(".tmp.npz")
                np.savez_compressed(temp,values=scores,seconds=time.monotonic()-start);temp.replace(dest)
        print("warm share",pct,"queries",len(tasks),"max delta error",diff,flush=True)
    (a.out/"completed.json").write_text(json.dumps(dict(queries=len(tasks),active_adapter_rank=16,base_parameters=136731648)))
if __name__=="__main__": main()
