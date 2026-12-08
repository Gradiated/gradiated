"""Write blind sparse profile matches and a minimal index of change-to-ancestor assignments."""
import argparse
import gzip
import json
from pathlib import Path
import zlib

import numpy as np
from sklearn.feature_extraction.text import TfidfVectorizer
from coverage_reference import reciprocal
from graph_heuristic import score
from trace_retrieval_corpus import tokens


def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("data",type=Path);parser.add_argument("out",type=Path)
    a=parser.parse_args();n=a.data/"night";f=n/"fresh-v2";t=a.out
    cache={};dest=t/"sparse";dest.mkdir(exist_ok=True,parents=True)
    by={}
    for phase,root,kind,graph,coverage in (("train",n/"mining","cases",n/"dependencies",n/"coverage-features"),
            ("dev",a.data/"resume/qwen-ft/dev","cases",n/"dependencies",n/"coverage-features"),
            ("retro",a.data/"resume/allfiles","cases",n/"dependencies",n/"coverage-features"),
            ("fresh",f,"blind-cases",f/"dependencies",f/"coverage-features")):
        for c in json.loads((root/(kind+".json")).read_text()):
            sha=c["sha"];input_path=root/"inputs"/(sha+".json.gz")
            if not all(p.is_file() for p in (input_path,graph/(sha+".npz"),coverage/(sha+".npz"))):continue
            with np.load(coverage/(sha+".npz")) as fp:
                snap=str(fp["snapshot"]);paths=fp["paths"].tolist();cov=fp["x"]
            by[sha]=dict(phase=phase,snapshot=snap)
            target=dest/(sha+".npz")
            if target.is_file():continue
            with gzip.open(input_path,"rt") as fp:inp=json.load(fp)
            assert inp["paths"]==paths
            with np.load(graph/(sha+".npz")) as fp:
                assert fp["paths"].tolist()==paths
                raw=score(fp["x"])["symbol_diffusion"]
            tie=np.random.default_rng(zlib.crc32(sha.encode())).random(len(paths))
            k=max(1,int(.01*len(paths)))
            structural=reciprocal(raw,tie,k)+reciprocal(cov[:,12]+cov[:,5],tie,k,True)
            values=np.zeros((len(paths),2),dtype=np.float32)
            if snap and snap!="None":
                if snap not in cache:
                    with gzip.open(t/"profiles"/(snap+".json.gz"),"rt") as fp: profiles=json.load(fp)
                    suites=[p for p,body in profiles if body];docs=[body for p,body in profiles if body]
                    tf=TfidfVectorizer(analyzer=tokens,sublinear_tf=True,min_df=1,dtype=np.float32)
                    cache[snap]=({p:i for i,p in enumerate(suites)},tf,tf.fit_transform(docs))
                index,tf,matrix=cache[snap]
                body=inp["query"];source=" ".join(c["src"])
                queries=tf.transform([source,body]);pair=(matrix@queries.T).toarray()
                ids=[i for i,p in enumerate(paths) if p in index]
                values[ids]=pair[[index[paths[i]] for i in ids]]
            tmp=target.with_suffix(".tmp.npz")
            np.savez_compressed(tmp,paths=paths,sparse=values,structural=structural);tmp.replace(target)
    path=t/"changes.json";tmp=path.with_suffix(".tmp");tmp.write_text(json.dumps(by));tmp.replace(path)
    print("available blind trace queries",len(by),flush=True)


if __name__=="__main__":main()
