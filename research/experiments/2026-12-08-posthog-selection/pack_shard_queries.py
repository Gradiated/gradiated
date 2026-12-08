"""Append an exact CI shard frame and complete public test files to the weak-supervision index."""
import argparse
import json
from pathlib import Path
import sqlite3
import subprocess

from dense_corpus import pack
from dependency import ENV


def main():
    parser=argparse.ArgumentParser()
    for arg in ("repo","frame","out"):parser.add_argument(arg,type=Path)
    a=parser.parse_args();a.out.mkdir(exist_ok=True,parents=True)
    records=json.loads((a.frame/"cases.json").read_text())
    shards=json.loads((a.frame/"shards.json").read_text())
    prior=a.out/"labels.json"
    labels=json.loads(prior.read_text()) if prior.exists() else {}
    with sqlite3.connect(a.out/"corpus.sqlite") as db:
        db.execute("CREATE TABLE IF NOT EXISTS tests(id INTEGER PRIMARY KEY,path TEXT NOT NULL,oid TEXT NOT NULL,source BLOB NOT NULL,UNIQUE(path,oid))")
        with subprocess.Popen(["git","-C",str(a.repo),"cat-file","--batch"],env=ENV,stdin=subprocess.PIPE,stdout=subprocess.PIPE) as pipe:
            pack(a.repo,a.frame,"cases.json",a.out/"corpus",db,pipe)
            pipe.stdin.close()
    for c in records:
        sha=c["sha"];item=dict(shards[sha],pr=c["pr"],branch=c["branch"],day=c["day"])
        if sha in labels:assert labels[sha]==item
        labels[sha]=item
    assert len(labels)==len({r["pr"] for r in labels.values()})
    prior.write_text(json.dumps(labels))


if __name__=="__main__":main()
