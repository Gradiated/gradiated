"""Measure the whole-inventory run-budget curve and transport of earlier recall thresholds."""
import argparse
import json
from pathlib import Path
import zlib

import numpy as np

PERCENT=(.05,.1,.25,.5,.75,1.,1.5,2.,3.,5.,7.5,10.,15.,20.,25.,35.,50.,75.,100.)


def cases(root):
    return json.loads((root/"cases.json").read_text())


def curve(rows,folder):
    ranks=[]
    for c in rows:
        rec=json.loads((folder/(c["sha"]+".json")).read_text())
        paths=rec["paths"];n=c["n_universe_run"]
        if "scores" in rec:
            ties=np.random.default_rng(zlib.crc32(c["sha"].encode())).random(n)
            paths=np.asarray(paths)[np.lexsort((ties,-np.asarray(rec["scores"])))].tolist()
        assert len(paths)==len(set(paths)) and len(paths)<=n
        hit=[i for i,p in enumerate(paths,1) if p in c["gold"]]
        ranks.append((n,len(paths),hit,len(c["gold"])))
    points=[]
    for pct in PERCENT:
        k=[max(1,int(n*(pct/100))) for n,_,_,_ in ranks]
        if any(cut>available for cut,(_,available,_,_) in zip(k,ranks)):continue
        hits=[sum(i<=cut for i in hit) for cut,(_,_,hit,_) in zip(k,ranks)]
        points.append(dict(percent=pct,caught=sum(x>0 for x in hits),known_files=sum(hits),selected=sum(k),
                           min_median_max_files=[min(k),float(np.median(k)),max(k)]))
    return dict(changes=len(ranks),known_failures=sum(q[3] for q in ranks),inventory_pairs=sum(q[0] for q in ranks),points=points)


def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("data",type=Path);parser.add_argument("out",type=Path)
    parser.add_argument("--chart",type=Path);a=parser.parse_args();d=a.data;n=d/"night";t=n/"temporal";tn=t/"night"
    hist=cases(d/"resume/allfiles")
    configs={"Replay-trained portfolio":n/"portfolio-replay-only-full/retro","Co-edit-initialized portfolio":n/"portfolio-initialized-full/retro",
             "Astra · two-pass + coverage":n/"ref-module-astra-retro","Dependency tree":n/"dependency-retro"}
    if not all((configs["Dependency tree"]/(r["sha"]+".json")).is_file() for r in hist):
        configs.pop("Dependency tree")
    allfile=n/"astra-shard-module-retro"
    if all((allfile/(r["sha"]+".json")).is_file() for r in hist):configs["Astra · all files + coverage"]=allfile
    result={"retrospective":{name:curve(hist,f) for name,f in configs.items()},"forward_calibration":{}}
    for model in ["replay-only","initialized"]:
        fits=tn/("portfolio-"+model+"-full")
        train=curve(cases(tn/"mining"),fits/"train")
        sep=curve(cases(t/"resume/qwen-ft/dev"),fits/"dev")
        octo=curve(cases(t/"resume/allfiles"),fits/"retro")
        transported=[]
        for target in (.8,.9,.95,.99):
            point=next(p for p in train["points"] if p["caught"]/train["changes"]>=target)
            i=PERCENT.index(point["percent"])
            transported.append(dict(training_target=target,percent=point["percent"],train=point["caught"],
                                    september=sep["points"][i]["caught"],october=octo["points"][i]["caught"]))
        result["forward_calibration"][model]=dict(train_changes=train["changes"],september_changes=sep["changes"],october_changes=octo["changes"],thresholds=transported)
    a.out.write_text(json.dumps(result,indent=2))
    if a.chart:
        import matplotlib
        matplotlib.use("Agg")
        import matplotlib.pyplot as plt
        fig,axes=plt.subplots(1,2,figsize=(11.2,4.4),layout="constrained")
        colors=["#115568","#AC5437","#6F57A5","#5A6D54","#904C78"]
        for (name,row),color in zip(result["retrospective"].items(),colors):
            points=[p for p in row["points"] if .1<=p["percent"]<=10.]
            for ax,key,total in zip(axes,("caught","known_files"),("changes","known_failures")):
                ax.plot([p["percent"] for p in points],[100*p[key]/row[total] for p in points],marker="o",ms=3,lw=1.8,color=color,label=name)
        for ax,title in zip(axes,("Changes with a failing file selected","Known failing files selected")):
            ax.set(title=title,xscale="log",ylim=(0,103),xlabel="Share of this revision’s Jest inventory (%)")
            ax.set_xticks([.1,.25,.5,1,2,5,10],["0.1","0.25","0.5","1","2","5","10"]);ax.set_yticks(range(0,101,20))
            ax.grid(axis="y",color="#dddddd",linewidth=.7);ax.spines[["top","right"]].set_visible(False)
        axes[0].set_ylabel("Recall (%)");fig.suptitle("PostHog frontend replay · 66 failing changes, 88 known failing test files",fontsize=13)
        fig.legend(*axes[0].get_legend_handles_labels(),loc="outside lower center",ncol=2,frameon=False)
        fig.savefig(a.chart,dpi=180,bbox_inches="tight");plt.close(fig)

if __name__=="__main__":main()
