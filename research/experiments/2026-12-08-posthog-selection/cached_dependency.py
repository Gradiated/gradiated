"""Call the frozen dependency extractor with an import parser cache keyed by immutable Git blobs."""
import argparse
import gzip
import json
from pathlib import Path
import sqlite3
import subprocess
import zlib

import numpy as np
from dependency import ENV, build


class Imports:
    def __init__(self,db):
        self.db=db
        self.db.execute("CREATE TABLE IF NOT EXISTS imports(oid BLOB PRIMARY KEY, edges BLOB NOT NULL)")
        self.known={row[0] for row in self.db.execute("SELECT oid FROM imports")}
        self.recent={}

    def __contains__(self,oid):
        return oid in self.known

    def __getitem__(self,oid):
        if oid not in self.recent:
            raw=self.db.execute("SELECT edges FROM imports WHERE oid=?",(oid,)).fetchone()[0]
            self.recent[oid]=json.loads(zlib.decompress(raw))
        return self.recent[oid]

    def __setitem__(self,oid,value):
        self.db.execute("INSERT INTO imports VALUES(?,?)",(oid,zlib.compress(json.dumps(value).encode(),1)))
        self.recent[oid]=value;self.known.add(oid)


def main():
    parser=argparse.ArgumentParser()
    for arg in ("repo","dataset","out","cache"):parser.add_argument(arg,type=Path)
    a=parser.parse_args();a.out.mkdir(exist_ok=True,parents=True)
    records=json.loads((a.dataset/"cases.json").read_text())
    with sqlite3.connect(a.cache) as db,subprocess.Popen(["git","-C",str(a.repo),"cat-file","--batch"],env=ENV,
                                                         stdin=subprocess.PIPE,stdout=subprocess.PIPE) as pipe:
        cache=Imports(db)
        for c in records:
            with gzip.open(a.dataset/"inputs"/(c["sha"]+".json.gz"),"rt") as fp: paths=json.load(fp)["paths"]
            x,_,_,_,_=build(a.repo,c,paths,cache,pipe,False)
            assert np.isfinite(x).all()
            np.savez_compressed(a.out/(c["sha"]+".npz"),paths=paths,x=x)
        pipe.stdin.close()


if __name__=="__main__":
    main()
