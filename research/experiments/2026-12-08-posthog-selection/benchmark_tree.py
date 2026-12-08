"""Measure full PR ranking latency on a warm Git object store, with cache state explicit."""
import argparse
import gzip
import json
from pathlib import Path
import platform
import subprocess
import time

import lightgbm as lgb
import numpy as np
from dependency import build,ENV
from portable import features

p=argparse.ArgumentParser()
p.add_argument("repo",type=Path)
p.add_argument("cases",type=Path)
p.add_argument("model",type=Path)
p.add_argument("out",type=Path)
a=p.parse_args()
cases=sorted(json.loads(a.cases.read_text()),key=lambda r:(r["day"],r["sha"]))
subset=[cases[i] for i in np.linspace(0,len(cases)-1,12,dtype=int)]
model=lgb.Booster(model_file=str(a.model))
cache={}
rows=[]
with subprocess.Popen(["git","-C",str(a.repo),"cat-file","--batch"],env=ENV,stdin=subprocess.PIPE,stdout=subprocess.PIPE) as blobs:
    for c in subset:
        start=time.perf_counter()
        with gzip.open(a.cases.parent/"inputs"/(c["sha"]+".json.gz"),"rt") as fp: inp=json.load(fp)
        loaded=time.perf_counter()
        graph,n,edges,_,_=build(a.repo,c,inp["paths"],cache,blobs,False)
        graph_end=time.perf_counter()
        lexical=features(inp)
        lex_end=time.perf_counter()
        scores=model.predict(np.column_stack([lexical,graph]),num_threads=2)
        assert np.isfinite(scores).all()
        np.argsort(-scores,kind="stable")
        done=time.perf_counter()
        rows.append(dict(sha=c["sha"],n=len(scores),nodes=n,edges=edges,read_seconds=loaded-start,
                         graph_seconds=graph_end-loaded,lexical_seconds=lex_end-graph_end,
                         rank_seconds=done-lex_end,total_seconds=done-start,cached_blobs=len(cache)))
    blobs.stdin.close()
report=dict(environment=platform.machine(),cases=len(rows),tree_threads=2,
            scope="Prepared compact test excerpts and local Git objects on disk. Includes reading texts, rebuilding the revision graph, lexical features and sorting. Excludes remote fetch and creating compact excerpts.",
            cold_parser_first=rows[0]["total_seconds"],subsequent_p50_p95=np.percentile([r["total_seconds"] for r in rows[1:]],[50,95]).tolist(),per_change=rows)
a.out.write_text(json.dumps(report,indent=2))
print({k:v for k,v in report.items() if k!="per_change"},flush=True)
