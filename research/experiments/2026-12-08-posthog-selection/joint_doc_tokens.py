"""Cache every document's token windows with the same boundaries as the frozen index."""
import argparse
import sqlite3
import zlib
from pathlib import Path
import numpy as np
from transformers import AutoTokenizer


def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("data",type=Path);parser.add_argument("out",type=Path)
    args=parser.parse_args()
    tok=AutoTokenizer.from_pretrained(args.data/"models/nomic",local_files_only=True)
    inputs=sqlite3.connect(args.data/"corpus.sqlite")
    out=sqlite3.connect(args.out)
    out.execute("CREATE TABLE IF NOT EXISTS docs(id INTEGER PRIMARY KEY, path TEXT, oid TEXT, offsets BLOB, tokens BLOB)")
    previous={int(r[0]):(r[1],r[2]) for r in out.execute("SELECT id,path,oid FROM docs")}
    for key,path,oid,raw in inputs.execute("SELECT id,path,oid,source FROM tests ORDER BY id"):
        if key in previous:
            if previous[key]!=(path,oid): raise ValueError(f"File version mismatch for key {key}")
            continue
        lead=tok.encode("Jest test: "+path+"\n",add_special_tokens=False,verbose=False)[:80]
        body=tok.encode(zlib.decompress(raw).decode("utf8","replace"),add_special_tokens=False,verbose=False)
        width=448-len(lead)-tok.num_special_tokens_to_add(pair=False)
        offsets=[0];tokens=[]
        for i in range(0,max(1,len(body)),width-48):
            tokens.extend(tok.build_inputs_with_special_tokens(lead+body[i:i+width]))
            offsets.append(len(tokens))
            if i+width>=len(body): break
        assert min(tokens)>=0 and max(tokens)<65536
        out.execute("INSERT INTO docs VALUES(?,?,?,?,?)",(key,path,oid,np.asarray(offsets,np.int32).tobytes(),
                    zlib.compress(np.asarray(tokens,np.uint16).tobytes(),2)))
        if key%1500==0:
            out.commit();print("indexed through",key,flush=True)
    out.commit();print("documents",out.execute("SELECT COUNT(*) FROM docs").fetchone()[0],flush=True)
    inputs.close();out.close()


if __name__=="__main__":
    main()
