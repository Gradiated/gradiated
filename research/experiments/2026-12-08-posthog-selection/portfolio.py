"""Combine independent rankings with scarce slots for candidates backed by just one expert."""
import argparse
from collections import defaultdict
import json
from pathlib import Path
import zlib

import numpy as np
from scipy.special import logsumexp
from scipy.stats import rankdata


def proposals(dual=False):
    specs=[]
    for enc in (0.,.125,.25,.375,.5,.75,1.):
        for graph in ((0.,.125,.25,.375,.5,.75,1.) if dual else (0.,.125,.25)):
            if enc+graph>1: continue
            w=[1-enc-graph,enc,graph]
            if max(w)==1: specs.append(dict(kind="mean",w=w,p=0));continue
            for power in (0,1,3,8):
                specs.append(dict(kind="mean",w=w,p=power))
            specs.append(dict(kind="quota",w=w,p=0))
    return specs


def orders(values,sha,specs,*,full=False):
    n=len(values)
    tie=np.random.default_rng(zlib.crc32(sha.encode())).random(n)
    ids=np.arange(n)
    order=np.stack([np.lexsort((tie,-v)) for v in values.T])
    ranks=rankdata(-values,axis=0)
    k=max(1,int(.01*n))
    top=n if full else max(1,int(.10*n))
    # A test outside the leading tenth for every expert cannot improve the first tenth
    # for the interleaver; the mean-based methods still consider every candidate.
    z=np.log((n+.5*k)/(ranks+.5*k))
    result=[]
    for spec in specs:
        w=np.asarray(spec["w"])
        if spec["kind"]=="mean":
            active=w>0
            power=spec["p"]
            if power==0: score=z@w
            else: score=logsumexp(power*z[:,active],b=w[active],axis=1)/power
            result.append(ids[np.lexsort((tie,-score))[:top]])
        else:
            served=np.zeros(len(w));cursors=np.zeros(len(w),dtype=int); selected=set();ans=[]
            for j in range(top):
                # Distribute unique selections approximately according to the requested shares.
                source=int(np.argmax(np.where(w>0,(j+1)*w-served,-np.inf)))
                while int(order[source,cursors[source]]) in selected: cursors[source]+=1
                idx=int(order[source,cursors[source]]);cursors[source]+=1
                served[source]+=1;selected.add(idx);ans.append(idx)
            result.append(np.asarray(ans))
    return np.stack(result)


def nested(a,b,k):
    keep=np.zeros(max(int(a.max()),int(b.max()))+1,dtype=bool)
    prefix=a[:k];keep[prefix]=True
    out=np.concatenate((prefix,b[~keep[b]]))
    return out[:len(b)]


def main():
    parser=argparse.ArgumentParser()
    for arg in ("data","out"): parser.add_argument(arg,type=Path)
    parser.add_argument("--encoder",choices=("replay-only","initialized","joint-replay","joint-warmed","interpolated","token","graph-negative","failure-focused","large-warm","distill-30","distill-70","inverse-initialized","shard-warm","archive-shard-warm","intent-subject","intent-path-placebo","qwen-retrieval","codet5-retrieval","verified-ci","rebuilt-ci","extended-ci","quill-ci","archive-mix-1","archive-mix-3","passage-guided","passage-hard-negative","distill-qwen","distill-nomic","diff-edits","diff-sides"),required=True)
    parser.add_argument("--fresh",type=Path)
    parser.add_argument("--decision",type=Path)
    parser.add_argument("--dual",action="store_true",help="Use both query adapters with a shared test-document encoder")
    parser.add_argument("--fold-decisions",type=Path,help="Save the branch-held-out mixture rules for independent inference ablations")
    parser.add_argument("--full-output",action="store_true",help="Extend the same learned ordering to every file")
    args=parser.parse_args()
    args.out.mkdir(exist_ok=True,parents=True)
    data=args.data;n=data/"night"
    roots={"train":n/"mining","dev":data/"resume/qwen-ft/dev","retro":data/"resume/allfiles"}
    if args.fresh: roots={"fresh":args.fresh}
    if args.dual and args.encoder not in ("replay-only","initialized"): parser.error("Dual mode requires the two query-only adapters")
    source_name={"joint-replay":"eval-joint-replay","joint-warmed":"eval-joint-warmed","interpolated":"interpolated","token":"eval-token"}.get(args.encoder,"query-eval-"+args.encoder)
    specs=proposals(args.dual)
    other="replay-only" if args.encoder=="initialized" else "initialized"
    def secondary(phase):
        if not args.dual:return None
        return args.fresh/("nomic-"+other) if phase=="fresh" else n/("query-eval-"+other)/phase
    def folder(phase):
        if phase=="fresh": return [args.fresh/"mix-coverage-cpu",args.fresh/("nomic-"+args.encoder),args.fresh/"dependencies"]
        return [n/"mix-coverage-cpu"/phase,n/source_name/phase,n/"dependencies"]
    items={}
    from graph_heuristic import score
    for phase,root in roots.items():
        name="blind-cases.json" if phase=="fresh" else "cases.json"
        for c in json.loads((root/name).read_text()):
            sha=c["sha"];cpu,enc,graph=folder(phase)
            if args.fresh and ((args.out/"fresh"/(sha+".json")).exists() or not all((p/(sha+".json")).exists() for p in (cpu,enc))):
                continue
            other_dir=secondary(phase)
            if args.fresh and other_dir and not (other_dir/(sha+".json")).is_file(): continue
            first=json.loads((cpu/(sha+".json")).read_text()); second=json.loads((enc/(sha+".json")).read_text())
            with np.load(graph/(sha+".npz")) as f:
                paths=f["paths"]
                assert paths.tolist()==first["paths"]==second["paths"]
                diffusion=score(f["x"])["symbol_diffusion"]
            third=diffusion
            if other_dir:
                other_scores=json.loads((other_dir/(sha+".json")).read_text())
                assert other_scores["paths"]==first["paths"]
                third=other_scores["scores"]
            v=np.column_stack([first["scores"],second["scores"],third])
            orders_all=orders(v,sha,specs)
            targets=np.isin(paths,c.get("gold",[]))
            items[sha]=dict(phase=phase,day=c.get("day","")[:7],branch=c.get("branch"),paths=paths.tolist(),order=orders_all,target=targets,
                            k=[max(1,int(len(paths)*b)) for b in (.01,.05,.10)],values=v if args.full_output else None)
    def fit(sub):
        # First choose the best prefix. All possible continuation policies must respect it.
        q=np.zeros((len(specs),3),dtype=int)
        for i in sub:
            o=i["order"]; positives=i["target"]; k=i["k"][0]
            cnt=positives[o[:,:k]].sum(axis=1)
            q[:,0]+=cnt>0;q[:,1]+=cnt
            q[:,2]+=positives[o[:,:i["k"][1]]].sum(axis=1)>0
        prefix=max(range(len(specs)),key=lambda j:tuple(q[j]))
        body=np.zeros((len(specs),4),dtype=int)
        for i in sub:
            a=i["order"][prefix]; pos=i["target"]; k=i["k"]
            for j,b in enumerate(i["order"]):
                o=nested(a,b,k[0])
                count=[pos[o[:limit]].sum() for limit in k[1:]]
                body[j]+=(count[0]>0,count[0],count[1]>0,count[1])
        tail=max(range(len(specs)),key=lambda j:tuple(body[j]))
        return prefix,tail
    def measure(sub,selected,write=False):
        result=[]
        for sha,i in sub:
            p,t=selected(sha)
            rank=nested(i["order"][p],i["order"][t],i["k"][0])
            result.append([int(i["target"][rank[:k]].sum()) for k in i["k"]])
            if write:
                dest=args.out/i["phase"];dest.mkdir(exist_ok=True)
                tmp=dest/(sha+".tmp")
                r=dict(sha=sha,n=len(i["paths"]),seconds=0,latency_measured=False)
                if args.full_output:
                    a,b=orders(i["values"],sha,[specs[p],specs[t]],full=True)
                    full=nested(a,b,i["k"][0])
                    assert np.array_equal(full[:len(rank)],rank) and len(set(full))==len(i["paths"])
                    scores=np.empty(len(full),dtype=int);scores[full]=np.arange(len(full),0,-1)
                    r.update(paths=i["paths"],scores=scores.tolist())
                else:
                    r["paths"]=[i["paths"][j] for j in rank]
                tmp.write_text(json.dumps(r))
                tmp.replace(dest/(sha+".json"))
        a=np.asarray(result)
        return dict(changes=len(a),caught=(a>0).sum(axis=0).tolist(),files=a.sum(axis=0).tolist()) if len(a) else dict(changes=0)
    if args.fresh:
        locked=json.loads(args.decision.read_text())
        assert locked["encoder"]==args.encoder and locked.get("dual",False)==args.dual
        stable=specs.index(locked["prefix"]),specs.index(locked["continuation"])
        measure(list(items.items()),lambda _:stable,True)
        return
    train=[(s,i) for s,i in items.items() if i["phase"]=="train"]
    folds=json.loads((n/"choice/folds.json").read_text())
    ids={fold:fit([i for s,i in train if folds[s]!=fold]) for fold in range(3)}
    if args.fold_decisions:
        rules={str(f):dict(prefix=specs[p],continuation=specs[t]) for f,(p,t) in ids.items()}
        args.fold_decisions.write_text(json.dumps(rules,indent=2))
    fit_all=fit([i for _,i in train])
    rolling={}
    for month in sorted({i["day"] for _,i in train})[1:]:
        test=[(s,i) for s,i in train if i["day"]==month]
        branches={i["branch"] for _,i in test}
        earlier=[i for _,i in train if i["day"]<month and i["branch"] not in branches]
        selected=fit(earlier)
        rolling[month]=measure(test,lambda _:selected)
    decision=dict(encoder=args.encoder,grid=len(specs),prefix=specs[fit_all[0]],continuation=specs[fit_all[1]],rolling=rolling)
    if args.dual: decision["dual"]=True
    (args.out/"decision.json").write_text(json.dumps(decision,indent=2))
    report=dict(**decision,results={"train":measure(train,lambda s:ids[folds[s]],True)})
    for phase in ("dev","retro"):
        report["results"][phase]=measure([(s,i) for s,i in items.items() if i["phase"]==phase],lambda _:fit_all,True)
    (args.out/"metrics.json").write_text(json.dumps(report,indent=2)+"\n")
    print(report,flush=True)


if __name__=="__main__":
    main()
