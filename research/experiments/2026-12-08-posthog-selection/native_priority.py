"""Reorder existing full-inventory rankings using the proportion of evidence assigned to native CI tests."""
import argparse
import gzip
import json
from pathlib import Path
import numpy as np
from scipy.stats import rankdata
from portable import rank_counts


def reorder(values,paths,native,alpha):
    r=rankdata(-values)
    k=max(1,int(len(paths)*.01))
    x=-np.log(.5*k+r)
    if native.get("mode")=="selective":
        chosen=np.isin(paths,native["paths"])
        x+=alpha*chosen
    return x


def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("data",type=Path);parser.add_argument("native",type=Path);parser.add_argument("out",type=Path)
    parser.add_argument("--channel",required=True)
    parser.add_argument("--fresh",type=Path);parser.add_argument("--decision",type=Path)
    parser.add_argument("--fixed",type=float,help="Use a prespecified log prior bonus")
    parser.add_argument("--retro-only",action="store_true")
    args=parser.parse_args();n=args.data/"night";args.out.mkdir(exist_ok=True,parents=True)
    roots={"train":n/"mining","dev":args.data/"resume/qwen-ft/dev","retro":args.data/"resume/allfiles"}
    if args.retro_only:roots={"retro":roots["retro"]}
    if args.fresh:roots={"fresh":args.fresh}
    def source(phase):
        if phase=="fresh":
            if args.channel.startswith("portfolio-"): return args.fresh/args.channel/"fresh"
            return args.fresh/args.channel
        if args.channel.startswith("ref-") or args.channel.startswith("astra-shard-"):return n/(args.channel+"-"+phase)
        if args.channel.startswith("portfolio-"):return n/args.channel/phase
        return n/args.channel/phase
    grid=[0.,.35,.7,1.4,3.,20.]
    def stage(phase,settings,write=False):
        records={};errors=0
        filename="blind-cases.json" if phase=="fresh" else "cases.json"
        for c in json.loads((roots[phase]/filename).read_text()):
            sha=c["sha"];dest=args.out/phase/(sha+".json")
            casefile=args.native/(sha+".json");parent=source(phase)/(sha+".json")
            if phase=="fresh" and (dest.exists() or not (casefile.exists() and parent.exists())):continue
            if phase=="fresh" and args.channel.startswith("portfolio-") and not (args.fresh/(args.channel+"-full")/phase/(sha+".json")).is_file():continue
            base=json.loads(parent.read_text());native=json.loads(casefile.read_text())
            assert native["sha"]==base["sha"]==sha
            errors+=int("error" in native)
            with gzip.open(roots[phase]/"inputs"/(sha+".json.gz"),"rt") as fp: paths=json.load(fp)["paths"]
            if "scores" in base:
                assert base["paths"]==paths;v=np.array(base["scores"])
            else:
                # The portfolio stores its complete top tenth. Deeper ranks require its actual full order.
                full=(args.fresh or n)/(args.channel+"-full")/phase/(sha+".json")
                if not full.exists(): raise ValueError(f"Missing complete ranking for native conditioning: {sha}")
                parent_full=json.loads(full.read_text());assert parent_full["paths"]==paths
                v=np.array(parent_full["scores"])
                ordered=np.argsort(-v,kind="stable")
                assert [paths[i] for i in ordered[:len(base["paths"])]]==base["paths"]
            paths=np.array(paths);result=[]
            for alpha in (settings(sha) if callable(settings) else settings):
                scores=reorder(v,paths,native,alpha)
                if phase!="fresh":result.append(rank_counts(scores,paths,c["gold"],sha))
                if write:
                    dest.parent.mkdir(exist_ok=True,parents=True);tmp=dest.with_suffix(".tmp")
                    tmp.write_text(json.dumps(dict(sha=sha,paths=paths.tolist(),scores=scores.tolist(),seconds=0,
                                                   latency_measured=False,native_status=native.get("mode","error"))))
                    tmp.replace(dest)
            records[sha]=result
        return records,errors
    def sums(rows):
        v=np.asarray(rows)
        return dict(caught=(v>0).sum(axis=0).tolist(),files=v.sum(axis=0).tolist())
    if args.fresh:
        locked=json.loads(args.decision.read_text());assert locked["channel"]==args.channel
        stage("fresh",[locked["selected"]],True);return
    if args.fixed is not None:
        selected=args.fixed;decisions=None
    else:
        vals,_=stage("train",grid);folds=json.loads((n/"choice/folds.json").read_text())
        def choose(rows):
            m=sums(rows);return max(range(len(grid)),key=lambda i:(m["caught"][i][0],m["files"][i][0],m["caught"][i][1],-i))
        decisions={p:grid[choose([v for s,v in vals.items() if folds[s]!=p])] for p in set(folds.values())}
        selected=grid[choose(list(vals.values()))]
    spec=dict(channel=args.channel,selected=selected,crossfit=decisions)
    (args.out/"decision.json").write_text(json.dumps(spec,indent=2))
    report=dict(**spec,results={})
    for phase in roots:
        output,errors=stage(phase,lambda sha:[decisions[folds[sha]] if phase=="train" and decisions else selected],True)
        rows=[v[0] for v in output.values()]
        report["results"][phase]=dict(**sums(rows),native_errors=errors,changes=len(rows))
    (args.out/"metrics.json").write_text(json.dumps(report,indent=2)+"\n")
    print(report,flush=True)
if __name__=="__main__":main()
