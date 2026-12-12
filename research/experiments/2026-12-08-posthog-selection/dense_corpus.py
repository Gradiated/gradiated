"""Pack full Jest files once per public revision and all eligible source diff content per change."""
import argparse
from collections import Counter
import gzip
import json
from pathlib import Path
import re
import sqlite3
import subprocess
import zlib

from dependency import CODE, ENV, git


def blobs(repo,sha,wanted):
    result={}
    for entry in git(repo,"ls-tree","-rz",sha).split(b"\0"):
        if not entry:
            continue
        header,raw=entry.split(b"\t",1)
        path=raw.decode("utf8","surrogateescape")
        if path in wanted:
            result[path]=header.split()[-1].decode()
    return result


def pack(repo,dataset,cases_name,out,db,pipe):
    out.mkdir(exist_ok=True,parents=True)
    stats=Counter()
    for c in sorted(json.loads((dataset/cases_name).read_text()),key=lambda r:r["sha"]):
        sha=c["sha"]
        dest=out/(sha+".json.gz")
        if dest.exists():
            continue
        with gzip.open(dataset/"inputs"/dest.name,"rt") as fp:
            compact=json.load(fp)
        paths=compact["paths"]
        base=blobs(repo,c["merge_base"],set(paths))
        missing=set(paths)-base.keys()
        if missing:
            base.update(blobs(repo,sha,missing))
        assert set(paths)==base.keys()
        keys=[]
        for path in paths:
            oid=base[path]
            row=db.execute("SELECT id FROM tests WHERE path=? AND oid=?",(path,oid)).fetchone()
            if row is None:
                pipe.stdin.write(oid.encode()+b"\n")
                pipe.stdin.flush()
                head=pipe.stdout.readline().split()
                assert len(head)==3 and head[1]==b"blob"
                raw=pipe.stdout.read(int(head[2]))
                assert pipe.stdout.read(1)==b"\n"
                rowid=db.execute("INSERT INTO tests(path,oid,source) VALUES(?,?,?)",(path,oid,zlib.compress(raw,3))).lastrowid
                stats["new_test_versions"]+=1
                stats["new_source_bytes"]+=len(raw)
            else:
                rowid=row[0]
            keys.append(rowid)
        code=[p for p in c["src"] if CODE.search(p) or p.rsplit("/",1)[-1]=="package.json"]
        diff=git(repo,"diff","--no-color","--no-ext-diff","--no-renames","-U1",c["merge_base"],sha,"--",*code).decode(errors="replace") if code else ""
        sections=[]
        for part in re.split(r"(?m)^diff --git ",diff):
            match=re.search(r"(?m)^\+\+\+ b/(.+)$",part)
            if not match:
                continue
            body=re.split(r"(?m)^@@ ",part,maxsplit=1)
            if len(body)>1:
                sections.append([match[1],"@@ "+body[1].rstrip()])
        record=dict(sha=sha,paths=paths,document_ids=keys,diff=sections,changed_paths=c["src"],compact=compact["query"])
        db.commit()
        temp=dest.with_suffix(".tmp")
        with gzip.open(temp,"wt",compresslevel=2) as fp:
            json.dump(record,fp)
        temp.replace(dest)
        stats["changes"]+=1
        stats["candidate_pairs"]+=len(paths)
    print(out.name,dict(stats),flush=True)


def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("repo",type=Path)
    parser.add_argument("data",type=Path)
    parser.add_argument("out",type=Path)
    parser.add_argument("--fresh",type=Path)
    args=parser.parse_args()
    args.out.mkdir(exist_ok=True,parents=True)
    db=sqlite3.connect(args.out/"corpus.sqlite")
    db.execute("CREATE TABLE IF NOT EXISTS tests(id INTEGER PRIMARY KEY, path TEXT NOT NULL, oid TEXT NOT NULL, source BLOB NOT NULL, UNIQUE(path,oid))")
    phases=[(args.data/"night/mining","cases.json","train"),(args.data/"resume/qwen-ft/dev","cases.json","dev"),
            (args.data/"resume/allfiles","cases.json","retro")] if not args.fresh else [(args.fresh,"blind-cases.json","fresh")]
    with subprocess.Popen(["git","-C",str(args.repo),"cat-file","--batch"],env=ENV,stdin=subprocess.PIPE,stdout=subprocess.PIPE) as pipe:
        for folder,cases,stage in phases:
            pack(args.repo,folder,cases,args.out/stage,db,pipe)
        pipe.stdin.close()
    print("unique document versions",db.execute("SELECT COUNT(*) FROM tests").fetchone()[0],flush=True)
    db.close()


if __name__=="__main__":
    main()
