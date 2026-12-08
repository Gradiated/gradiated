"""Index earlier passing Jest execution profiles as test documents for semantic and sparse retrieval."""
import argparse
from collections import Counter
from concurrent.futures import ProcessPoolExecutor
import gzip
import hashlib
import json
import math
from pathlib import Path
import re
import sqlite3
import zlib

STOP={"frontend","products","src","module","test","tests","default","anonymous","object","exports","require","get","set",
      "constructor","function","interop","react","index","import","wrapper","undefined","prototype","node","posthog"}
WORDS=re.compile(r"[A-Za-z][A-Za-z_0-9$]*")


def tokens(s):
    out=[]
    for word in WORDS.findall(s):
        parts=re.sub(r"(?<=[a-z0-9])(?=[A-Z])|(?<=[A-Z])(?=[A-Z][a-z])"," ",word).replace("_"," ").replace("$"," ").lower().split()
        out.extend(x for x in dict.fromkeys([word.lower(),*parts]) if len(x)>=3 and x not in STOP)
    return out


def snapshot(job):
    name,folder,out=job
    dest=out/(name+".json.gz")
    if dest.exists():return
    file_list=sorted((folder/"suites").glob("*.json.gz"))
    documents={};df=Counter();funcdf=Counter()
    for p in file_list:
        with gzip.open(p,"rt") as fp:r=json.load(fp)
        if not r["passed"]:continue
        modules={}
        for path,called,declared,values in r["modules"]:
            names=list(dict.fromkeys(t for v in values for t in tokens(v) if not t.startswith(("interoprequire","object."))))
            if not called or not names:continue
            modules[path]=(called,declared,names)
        documents[r["suite"]]=modules
        df.update(modules.keys());funcdf.update({v for _,_,names in modules.values() for v in names})
    total=len(documents);rows=[]
    for suite,modules in documents.items():
        sw=set(tokens(suite))
        def weight(entry):
            path,(called,declared,names)=entry
            rare=math.log((1+total)/(1+df[path]))
            if rare<=.12:return 0.
            overlap=len(sw&set(tokens(path)))
            return rare*(1+.18*min(4,overlap))*(.65+.35*min(1,called/max(1,declared)))
        ordered=sorted(modules.items(),key=lambda z:(-weight(z),z[0]))
        parts=[];seen=set()
        for entry in ordered:
            if len(parts)>=16 or weight(entry)<=0:break
            path,(_,__,names)=entry
            rare=sorted((w for w in names if funcdf[w]<.6*total),key=lambda w:(funcdf[w],w))
            keep=[w for w in rare if w not in seen][:12]
            seen.update(keep)
            parts.append(path+" "+" ".join(keep))
        content="\n".join(parts)
        rows.append([suite,content])
    tmp=dest.with_suffix(".tmp")
    with gzip.open(tmp,"wt",compresslevel=2) as fp:json.dump(rows,fp)
    tmp.replace(dest);print(name,len(rows),"recorded profiles",flush=True)


def main():
    parser=argparse.ArgumentParser()
    for arg in ("snapshots","out"):parser.add_argument(arg,type=Path)
    a=parser.parse_args();out=a.out;out.mkdir(exist_ok=True,parents=True)
    records=out/"profiles";records.mkdir(exist_ok=True)
    folders=sorted((a.snapshots/"coverage").iterdir())
    with ProcessPoolExecutor(4) as pool:list(pool.map(snapshot,[(p.name,p,records) for p in folders]))
    maps={}
    with sqlite3.connect(out/"corpus.sqlite") as db:
        db.execute("CREATE TABLE IF NOT EXISTS tests(id INTEGER PRIMARY KEY,path TEXT NOT NULL,oid TEXT NOT NULL,source BLOB NOT NULL,UNIQUE(path,oid))")
        for p in folders:
            with gzip.open(records/(p.name+".json.gz"),"rt") as fp:rows=json.load(fp)
            table={}
            for suite,body in rows:
                if not body:continue
                raw=body.encode();oid=hashlib.sha256(raw).hexdigest()
                db.execute("INSERT OR IGNORE INTO tests(path,oid,source) VALUES(?,?,?)",(suite,oid,zlib.compress(raw,3)))
                table[suite]=db.execute("SELECT id FROM tests WHERE path=? AND oid=?",(suite,oid)).fetchone()[0]
            maps[p.name]=table;db.commit()
        size=db.execute("SELECT COUNT(*) FROM tests").fetchone()[0]
    (out/"ids.json").write_text(json.dumps(maps))
    (out/"profile-counts.json").write_text(json.dumps(dict(unique_documents=size,per_snapshot={k:len(v) for k,v in maps.items()}),indent=2))
    print("distinct executed program summaries",size,flush=True)


if __name__=="__main__":main()
