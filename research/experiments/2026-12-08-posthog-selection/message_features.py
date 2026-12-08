"""Measure full-source sparse retrieval and the incremental value of as-of commit messages."""
import argparse
from collections import Counter
import gzip
import json
from pathlib import Path
import re
import sqlite3
import zlib

import numpy as np
from scipy.sparse import csr_matrix
from dependency import git
from portable import CAMEL, STOP, TOKEN

LABEL=re.compile(r"""\b(?:describe|test|it)(?:\.(?:each|only|skip|concurrent|todo))?\s*\(\s*(['"`])([^\n]{1,250}?)\1""")
IMPORT=re.compile(r"(?m)^\s*(?:import\b[^;\n]*|.*?\b(?:jest\.mock|jest\.requireActual|require)\s*\([^\n]{1,300})")
TRAILER=re.compile(r"(?im)^(?:co-authored-by|signed-off-by|reviewed-by):.*$")
WEB=re.compile(r"https?://\S+")
FIELDS=("path","title","import","body")
IGNORED=STOP|set("fix fixes feat chore refactor merge posthog github branch pull request update added make removed use run suite automated commit review com tests testing failing file issue changes change new add bug with for when from can was were try then have more this that only which should want will into does not wont can has been take sure your some also how all these".split())


def counts(raw):
    result=Counter()
    for word in TOKEN.findall(raw):
        parts={word.lower(),*(part.lower() for part in CAMEL.split(word))}
        result.update(p for p in parts if len(p)>=3 and p not in IGNORED)
    return result


def vocabulary(corpus,dbpath):
    db=sqlite3.connect(dbpath)
    db.execute("CREATE TABLE IF NOT EXISTS docs(id INTEGER PRIMARY KEY,identity TEXT,features BLOB)")
    src=sqlite3.connect(corpus/"corpus.sqlite")
    for ident,path,oid,blob in src.execute("SELECT id,path,oid,source FROM tests ORDER BY id"):
        fingerprint=path+" "+oid
        existing=db.execute("SELECT identity FROM docs WHERE id=?",(ident,)).fetchone()
        if existing:
            assert existing[0]==fingerprint
            continue
        body=zlib.decompress(blob).decode(errors="replace")
        fields=[path," ".join(m[2] for m in LABEL.finditer(body))," ".join(IMPORT.findall(body)),body]
        parsed=[counts(s) for s in fields]
        db.execute("INSERT INTO docs VALUES(?,?,?)",(ident,fingerprint,zlib.compress(json.dumps(parsed).encode(),2)))
    db.commit();src.close()
    return db


def sparse_indexes(db):
    n=db.execute("select max(id) from docs").fetchone()[0]+1
    words={}
    data=[[] for _ in FIELDS]; cols=[[] for _ in FIELDS]; ptr=[[0] for _ in FIELDS]
    sizes=[np.zeros(n,np.float32) for _ in FIELDS]
    last=0
    for ident,raw in db.execute("select id, features from docs order by id"):
        for j,terms in enumerate(json.loads(zlib.decompress(raw))):
            while len(ptr[j])<=ident: ptr[j].append(ptr[j][-1])
            for w,freq in terms.items():
                col=words.setdefault(w,len(words))
                cols[j].append(col);data[j].append(freq)
                sizes[j][ident]+=freq
            ptr[j].append(len(cols[j]))
        last=ident
    assert last+1==n
    indexes=[csr_matrix((np.asarray(v,np.float32),np.asarray(ids,np.int32),np.asarray(p,np.int32)),shape=(n,len(words)))
             for v,ids,p in zip(data,cols,ptr,strict=True)]
    return indexes,sizes,words


def queries(repo,c,item):
    raw=git(repo,"log","--first-parent","--no-merges","--max-count=30","--format=%s%n%b%x00",
            c["merge_base"]+".."+c["sha"]).decode(errors="replace")
    chunks=[TRAILER.sub("",WEB.sub("",s)).strip() for s in raw.split("\0") if s.strip()]
    message="\n".join(s[:1800] for s in chunks)
    path=" ".join(item["changed_paths"])
    added=[];removed=[]
    for _,hunk in item["diff"]:
        for line in hunk.splitlines():
            if line.startswith("+"): added.append(line[1:])
            if line.startswith("-"): removed.append(line[1:])
    return [counts(x) for x in (path,"\n".join(added),"\n".join(removed),message)],len(chunks)


def extract(repo,case,item,banks,lengths,words):
    keys=np.asarray(item["document_ids"])
    query,nmsg=queries(repo,case,item)
    stats=[]
    # IDF and length normalization are contemporaneous: only suites at this head contribute.
    for terms in query:
        field_scores=[]
        ids=np.asarray([words[t] for t in terms if t in words],dtype=int)
        qcounts=np.asarray([min(4,terms[t]) for t in terms if t in words])
        for bank,lens in zip(banks,lengths,strict=True):
            if not len(ids):
                field_scores.append(np.zeros((len(keys),3),np.float32))
                continue
            hits=bank[keys][:,ids].tocoo()
            frequency=np.bincount(hits.col,minlength=len(ids))
            idf=np.log1p((len(keys)-frequency+.5)/(frequency+.5))
            norm=1.2*(.35+.65*lens[keys]/max(1,lens[keys].mean()))
            bm=idf[hits.col]*2.2*hits.data/(hits.data+norm[hits.row])*np.log1p(qcounts[hits.col])
            score=np.bincount(hits.row,weights=bm,minlength=len(keys))
            maximum=np.zeros(len(keys));np.maximum.at(maximum,hits.row,idf[hits.col])
            overlap=np.bincount(hits.row,minlength=len(keys))/max(1,len(ids))
            field_scores.append(np.column_stack((score,maximum,overlap)).astype(np.float32))
        stats.extend(field_scores)
    source=np.column_stack(stats[:12])
    all_features=np.column_stack([*stats,np.full(len(keys),np.log1p(nmsg))]).astype(np.float32)
    return source,all_features


def main():
    parser=argparse.ArgumentParser()
    for arg in ("repo","corpus","cases","stage","cache","out"):
        parser.add_argument(arg,type=Path if arg!="stage" else str)
    args=parser.parse_args()
    args.out.mkdir(exist_ok=True,parents=True)
    for name in ("source","messages"): (args.out/name).mkdir(exist_ok=True)
    db=vocabulary(args.corpus,args.cache)
    banks,lens,words=sparse_indexes(db)
    db.close()
    for c in json.loads(args.cases.read_text()):
        sha=c["sha"]
        target=args.out/"messages"/(sha+".npz")
        if target.exists(): continue
        f=args.corpus/args.stage/(sha+".json.gz")
        if not f.exists(): continue
        with gzip.open(f,"rt") as fp: item=json.load(fp)
        assert item["sha"]==sha and item["changed_paths"]==c["src"]
        source,full=extract(args.repo,c,item,banks,lens,words)
        for name,values in (("source",source),("messages",full)):
            assert np.isfinite(values).all()
            dest=args.out/name/(sha+".npz")
            tmp=dest.with_suffix(".tmp.npz")
            np.savez_compressed(tmp,paths=item["paths"],x=values);tmp.replace(dest)
    print("stage",args.stage,"feature files",len(list((args.out/"messages").glob("*.npz"))),flush=True)


if __name__=="__main__":
    main()
