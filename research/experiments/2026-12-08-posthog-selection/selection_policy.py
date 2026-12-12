"""Fuse independent rankings and allocate a test budget across test directories."""
from collections import Counter
import heapq
import math
from pathlib import PurePosixPath
import zlib

import numpy as np
from scipy.stats import rankdata

POLICIES=[
    ("neural",0.,0.,0.),("tree",1.,0.,0.),
    ("percentile",.125,0.,0.),("percentile",.25,0.,0.),
    ("rrf",.33,12.,0.),("rrf",.5,12.,0.),("rrf",.5,40.,0.),
    ("interleave",.33,0.,0.),("interleave",.5,0.,0.),
    ("rrf",.33,12.,.35),("rrf",.5,12.,.7),("neural",0.,0.,.5),
]

def ranking(paths,neural,tree,sha,policy):
    kind,w,constant,penalty=policy
    n=len(paths)
    cutoff=max(1,int(.1*n))
    tie=np.random.default_rng(zlib.crc32(sha.encode())).random(n)
    qrank=rankdata(-np.asarray(neural))
    trank=rankdata(-np.asarray(tree))
    if kind=="interleave":
        left=np.lexsort((tie,qrank))
        right=np.lexsort((tie,trank))
        i=j=0
        used=set()
        answer=[]
        for t in range(1,cutoff+1):
            if round(t*w)>round((t-1)*w):
                while right[j] in used: j+=1
                pick=right[j]; j+=1
            else:
                while left[i] in used: i+=1
                pick=left[i]; i+=1
            used.add(pick)
            answer.append(pick)
        return np.array(answer)
    if kind=="neural": cost=qrank
    elif kind=="tree": cost=trank
    elif kind=="percentile": cost=(1-w)*qrank+w*trank
    elif kind=="rrf": cost=-((1-w)/(constant+qrank)+w/(constant+trank))
    else: raise ValueError(kind)
    order=np.lexsort((tie,cost))
    if not penalty: return order[:cutoff]
    # The next suite in a directory becomes less urgent as that directory gets test slots.
    # A heap gives the same answer as recomputing the per-directory penalty after each choice.
    buckets={}
    for pos,i in enumerate(order):
        d=paths[i].rpartition("/")[0]
        buckets.setdefault(d,[]).append((pos,i))
    heap=[(float(v[0][0]+1),v[0][0],d,0) for d,v in buckets.items()]
    heapq.heapify(heap)
    result=[]
    for _ in range(cutoff):
        _,_,d,j=heapq.heappop(heap)
        v=buckets[d]
        result.append(v[j][1])
        if j+1<len(v):
            rank=v[j+1][0]
            adjusted=(rank+1)*(1+penalty*math.log2(2+j))
            heapq.heappush(heap,(adjusted,rank,d,j+1))
    return np.array(result)

def counts(case,paths,order):
    truth=np.isin(np.asarray(paths)[order],case["gold"])
    cut=np.maximum(1,(len(paths)*np.array([.01,.05,.1])).astype(int))
    return np.cumsum(truth)[cut-1]
