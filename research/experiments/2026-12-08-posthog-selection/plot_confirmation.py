"""Draw the paired 1% file-budget comparison for the registered finalist and untuned Astra."""
import argparse
import json
from pathlib import Path

import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
import numpy as np


def main():
    parser=argparse.ArgumentParser()
    for arg in ("historical","initial","followon","out"):parser.add_argument(arg,type=Path)
    parser.add_argument("--stacked",type=Path)
    a=parser.parse_args()
    historical=json.loads(a.historical.read_text())["retro"]
    rows=[]
    def add(label,total,candidate,reference,ci):
        if total:
            rows.append((label,total,candidate,reference,ci[0][0],ci[1][0]))
    model=historical["metrics"]["focused"]
    add("November–December retrospective",historical["paired"],model["caught"][0],
        historical["metrics"]["astra_sharded_coverage"]["caught"][0],model["difference_95pp"])
    ci=json.loads((a.initial/"ci-unique-paired.json").read_text())
    if ci["paired_unique_heads"]:
        add("Fresh CI-failure sample",ci["paired_unique_heads"],ci["methods"][ci["candidate"]]["caught"][0],
            ci["methods"][ci["reference"]]["caught"][0],ci["difference_95pp"])
    names={"random_recent":"Fresh random PRs","repair_parents":"October repair parents","edit_full":"Pre-edit heads, full suite",
           "edit_targeted":"Pre-edit heads, targeted replay","repair_followon":"Follow-on repair parents",
           "frontend_repair_full":"Frontend-specific repair parents"}
    for report in (a.initial,a.followon):
        for name,g in json.loads((report/"primary.json").read_text()).items():
            if name in names and g.get("paired"):
                ref=g["paired_reference"];m,=set(g["metrics"])-{ref};primary=g["metrics"][m]
                add(names[name],g["paired"],primary["caught"][0],g["metrics"][ref]["caught"][0],primary["difference_95pp"])
    if a.stacked:
        stack=json.loads(a.stacked.read_bytes())["cohorts"]["stacked"]["comparisons"]["astra-shard-module"]
        rows.append(("Three PRs in one stack",stack["paired"],stack["methods"]["focused"]["caught"][0],
                     stack["methods"]["astra-shard-module"]["caught"][0],0,0))
    fig,(left,right)=plt.subplots(1,2,figsize=(11,max(3.2,1.9+.68*len(rows))),gridspec_kw={"width_ratios":[1.45,1]})
    for i,(label,n,c,r,lo,hi) in enumerate(rows):
        at=len(rows)-1-i;delta=100*(c-r)/n
        left.text(0,at,label,ha="left",va="center",fontsize=10,color="#263746")
        left.text(.82,at,f"{c}/{n}",ha="center",va="center",fontsize=10,color="#116857")
        left.text(.99,at,f"{r}/{n}",ha="center",va="center",fontsize=10,color="#684f8c")
        if n >= 4:
            right.hlines(at,lo,hi,color="#73968c",lw=2)
        right.scatter(delta,at,s=46,color="#116857",zorder=3)
    left.set_xlim(0,1.08);left.set_ylim(-.6,len(rows)-.4);left.axis("off")
    for x,label in [(0,"Evaluation sample"),(.82,"137M"),(.99,"Astra")]:
        left.text(x,len(rows)-.25,label,fontweight="bold",ha="left" if x==0 else "center",fontsize=10)
    right.axvline(0,color="#536471",lw=1,ls="--");right.set_ylim(left.get_ylim());right.set_yticks([])
    extent=max([10]+[max(abs(r[-1]),abs(r[-2])) for r in rows]);extent=min(100,max(10,np.ceil(extent/10)*10))
    right.set_xlim(-extent-extent*.05,extent+extent*.05);right.set_xlabel("137M minus Astra (percentage points)",fontsize=9)
    right.spines[["left","top","right"]].set_visible(False);right.grid(axis="x",alpha=.12)
    fig.suptitle("Failing changes caught with 1% of frontend Jest files",fontsize=15,fontweight="bold",x=.06,ha="left")
    fig.text(.06,.025,"Each row counts confirmed failing changes. Lines show 95% paired bootstrap intervals for samples with four or more changes.\nFrontend-specific failures count once across full and targeted replay. The three stacked PRs share one failing assertion.",fontsize=8,color="#526471")
    fig.subplots_adjust(left=.06,right=.97,top=.80,bottom=.25,wspace=.10)
    fig.savefig(a.out,dpi=180,bbox_inches="tight")
    plt.close(fig)


if __name__=="__main__":main()
