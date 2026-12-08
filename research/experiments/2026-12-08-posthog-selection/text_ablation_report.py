"""Measure fixed-model neural and portfolio recall under changes to inference text."""
import argparse
from collections import defaultdict
import json
from pathlib import Path
import zlib

import numpy as np
from scipy.stats import rankdata
from graph_heuristic import score
from portfolio import orders,nested


def read(path):
    return json.loads(path.read_bytes())


def evaluate(data,original,horizon):
    phase="retro" if horizon=="full" else "dev"
    cases=read(data/("resume/allfiles" if horizon=="full" else "resume/qwen-ft/dev")/"cases.json")
    n=data/"night"
    raw=original/"remote/text-ablation"/horizon
    bank=original/"remote/hard-queries"/(horizon+"-failure-focused")/"fold--1/epoch-7"/phase
    cfg=read(n/"portfolio-failure-focused/decision.json")
    assert read(n/"query-eval-failure-focused/decision.json")["selected"]==[7,"max",.5]
    stats=defaultdict(list);errors=[];overlap=[]
    for c in cases:
        s=c["sha"];cpu=read(n/"mix-coverage-cpu"/phase/(s+".json"));paths=np.asarray(cpu["paths"])
        with np.load(n/"dependencies"/(s+".npz")) as f:
            assert np.array_equal(f["paths"],paths)
            diffusion=score(f["x"])["symbol_diffusion"]
        bag=read(n/"graph-bag"/(phase+"-scores")/(s+".json"));assert bag["paths"]==cpu["paths"]
        graph=rankdata(-np.asarray(bag["scores"]));tie=np.random.default_rng(zlib.crc32(s.encode())).random(len(paths))
        target=np.isin(paths,c["gold"]);cuts=np.maximum(1,(len(paths)*np.array([.01,.05,.10])).astype(int));k=cuts[0]
        with np.load(raw/(s+".npz")) as datafile, np.load(bank/(s+".npz")) as baseline:
            full=datafile["full_code"];archive=baseline["values"][:,1]
            errors.append(float(np.max(abs(full-archive))))
            for key,vec in [("archived_full_code",archive),*[(col,datafile[col]) for col in datafile.files]]:
                enc=.5/(k+graph)+.5/(k+rankdata(-vec))
                spec=orders(np.column_stack((cpu["scores"],enc,diffusion)),s,[cfg["prefix"],cfg["continuation"]])
                picked=nested(*spec,k)
                if key=="archived_full_code":
                    reference=picked[:k].copy()
                if key=="full_code":
                    overlap.append(len(set(reference)&set(picked[:k]))/k)
                solo=np.lexsort((tie,-vec))
                for label,order in (("retriever",solo),("portfolio",picked)):
                    stats[(key,label)].append(np.cumsum(target[order])[cuts-1])
    result={}
    for (name,kind),rows in stats.items():
        counts=np.stack(rows)
        result.setdefault(name,{})[kind]=dict(caught=(counts>0).sum(axis=0).tolist(),files=counts.sum(axis=0).tolist())
    ref=read(n/"portfolio-failure-focused/metrics.json")["results"][phase]
    assert all(ref[k]==result["archived_full_code"]["portfolio"][k] for k in ("caught","files"))
    windows=read(raw/"counts.json"); assert len(windows)==len(cases)
    wt={key:{col:int(sum(w[key][col] for w in windows)) for col in windows[0][key]} for key in ("query_windows","test_windows")}
    return dict(changes=len(cases),known_files=sum(len(c["gold"]) for c in cases),windows_across_changes=wt,
                largest_absolute_recomputed_control_score_difference=max(errors),mean_recomputed_control_top1pct_overlap=float(np.mean(overlap)),metrics=result)


def main():
    parser=argparse.ArgumentParser(description=__doc__);parser.add_argument("data",type=Path);parser.add_argument("out",type=Path)
    a=parser.parse_args();n=a.data/"night"
    result={name:evaluate(d,n,name) for name,d in (("temporal",n/"temporal"),("full",a.data))}
    result["design"]="Fixed fitted failure-focused query encoder and portfolio. Rows name PR view and test representation. Full includes compact query, path list and eligible source diff windows. Compact keeps only the original summary. Paths is a changed-file list or a test path embedded with the original document encoder. Structural rank inputs stay fixed."
    a.out.write_text(json.dumps(result,indent=2)+"\n")


if __name__=="__main__":main()
