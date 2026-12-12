"""Form a pre-June, parent-snapshot co-edit task for learning diff-to-test retrieval."""
import argparse
from collections import Counter
import gzip
import hashlib
import json
from pathlib import Path
import random
import re
import sqlite3
import subprocess
import zlib

from dense_corpus import blobs
from dependency import CODE, ENV, git

TEST=re.compile(r"\.(?:test|spec)\.[jt]sx?$")
WORDS=re.compile(r"[A-Za-z0-9]+")
STOP={"frontend","src","products","test","spec","tsx","jsx","ts","js","index","tests"}


def tokens(path):
    separated=re.sub(r"([a-z])([A-Z])",r"\1 \2",path)
    return set(WORDS.findall(separated.lower()))-STOP


def historical_prs(night,include_fresh=True):
    audit=json.loads((night/"branch-audit.json").read_text())
    ids={int(i) for i in audit["details"]} if include_fresh else set()
    branches={r["branch"] for r in json.loads((night.parent/"resume/expanded/cohort.json").read_text())}
    ids.update(int(b[2:]) for b in branches if re.fullmatch("pr[0-9]+",b))
    for f in (night/"run-metadata").glob("*.json"):
        row=json.loads(f.read_text())
        if not isinstance(row,dict) or row.get("branch") not in branches:
            continue
        mentions=list(row["prs"])
        assoc=f.parent/("associated-"+row["sha"]+".json")
        if assoc.exists():
            mentions+=json.loads(assoc.read_text())
        ids.update(p["number"] for p in mentions)
    return ids


def available(repo, oids):
    if not oids:
        return set()
    out=subprocess.check_output(["git","-C",str(repo),"cat-file","--batch-check=%(objectname) %(objecttype)"],
                                input="".join(o+"\n" for o in sorted(oids)).encode(),env=ENV)
    return {r.split()[0].decode() for r in out.splitlines() if r.endswith(b" blob")}


def prepare(repo,rows,out):
    prepared=[]
    need=set()
    counts=Counter()
    for r in rows:
        sha=r["sha"]
        base=git(repo,"rev-parse",sha+"^1").decode().strip()
        paths=[p for p in r["src"] if CODE.search(p) and not TEST.search(p) and not p.endswith(".d.ts")]
        before,after={},{}
        for entry in git(repo,"ls-tree","-rz",base).split(b"\0"):
            if not entry:
                continue
            head,name=entry.split(b"\t",1)
            p=name.decode(errors="surrogateescape")
            if p in paths or (p.startswith(("frontend/","products/")) and TEST.search(p) and "/playwright/" not in p):
                before[p]=head.split()[-1].decode()
        if paths:
            after=blobs(repo,sha,set(paths))
        code=[p for p in paths if p in after]
        positive=sorted(set(r["tests"]) & before.keys())
        if not positive or not code:
            counts["absent_target_or_source"]+=1
            continue
        negative=[p for p in before if TEST.search(p) and p not in r["tests"]]
        if len(negative)<24:
            counts["short_pool"]+=1
            continue
        rng=random.Random(int(sha[:12],16))
        rng.shuffle(negative)
        words=set().union(*(tokens(p) for p in code))
        dirs={str(Path(p).parent) for p in code}
        negative.sort(key=lambda p:(str(Path(p).parent) in dirs,len(tokens(p)&words)) ,reverse=True)
        chosen=positive+negative[:12]+rng.sample(negative[12:],8)
        entry=dict(sha=sha,base=base,pr=r["pr"],src=code,positive=positive,documents={p:before[p] for p in chosen})
        prepared.append(entry)
        need.update(entry["documents"].values())
        need.update(before[p] for p in code if p in before)
        need.update(after[p] for p in code)
        if len(prepared)%100==0: print("planned",len(prepared),flush=True)
    (out/"planned.json").write_text(json.dumps(prepared))
    (out/"needed.json").write_text(json.dumps(sorted(need)))
    print("prepared",len(prepared),"requested source objects",len(need),dict(counts),flush=True)


def main():
    parser=argparse.ArgumentParser()
    for name in ("repo","night","out"):
        parser.add_argument(name,type=Path)
    parser.add_argument("--all-before-june",action="store_true",help="Include every eligible pre-June PR")
    parser.add_argument("--exclude-frame",type=Path,action="append",default=[],help="Additional protected PR manifests")
    parser.add_argument("--object-source",type=Path,help="Existing local clone with the public historical blobs")
    args=parser.parse_args()
    if args.object_source:
        object_dir=git(args.object_source, "rev-parse","--path-format=absolute","--git-path","objects").decode().strip()
        ENV["GIT_ALTERNATE_OBJECT_DIRECTORIES"]=object_dir
    args.out.mkdir(exist_ok=True,parents=True)
    corpus=args.out/"corpus"
    corpus.mkdir(exist_ok=True)
    if not (args.out/"needed.json").exists():
        blocked=historical_prs(args.night)
        for frame in args.exclude_frame:
            blocked.update(r["pr"] for r in map(json.loads,frame.open()))
        with gzip.open(args.night/"coedit-history.jsonl.gz","rt") as fp:
            raw=[r for r in map(json.loads,fp) if 1735689600<=r["ts"]<1780272000 and r["pr"] and r["pr"] not in blocked]
        unique={}
        for r in sorted(raw,key=lambda v:hashlib.sha256(("nomic-weak-2026/"+v["sha"]).encode()).digest()):
            unique.setdefault(r["pr"],r)
        selected=list(unique.values()) if args.all_before_june else list(unique.values())[:1536]
        assert len({r["pr"] for r in selected})==len(selected)
        prepare(args.repo,selected,args.out)
    planned=json.loads((args.out/"planned.json").read_text())
    needed=set(json.loads((args.out/"needed.json").read_text()))
    missing=sorted(needed-available(args.repo,needed))
    print("missing blobs",len(missing),"of",len(needed),flush=True)
    for i in range(0,len(missing),384):
        # The repository is public. Accumulate missing objects into bounded packs before git diff.
        subprocess.run(["git","-C",str(args.repo),"fetch","--quiet","--no-write-fetch-head","--no-tags",
                        "--no-auto-maintenance","origin","--stdin"],input="".join(o+"\n" for o in missing[i:i+384]).encode(),
                       check=True,timeout=180,env=ENV)
    assert available(args.repo,needed)==needed
    db=sqlite3.connect(args.out/"docs.sqlite")
    db.execute("CREATE TABLE IF NOT EXISTS tests(id INTEGER PRIMARY KEY,path TEXT,oid TEXT,source BLOB, UNIQUE(path,oid))")
    with subprocess.Popen(["git","-C",str(args.repo),"cat-file","--batch"],env=ENV,stdin=subprocess.PIPE,stdout=subprocess.PIPE) as batch:
        for r in planned:
            sha=r["sha"]
            dest=corpus/(sha+".json.gz")
            if dest.exists():
                continue
            ids=[]
            for path,oid in r["documents"].items():
                row=db.execute("SELECT id FROM tests WHERE path=? AND oid=?",(path,oid)).fetchone()
                if not row:
                    batch.stdin.write(oid.encode()+b"\n"); batch.stdin.flush()
                    head=batch.stdout.readline().split()
                    assert len(head)==3 and head[1]==b"blob"
                    content=batch.stdout.read(int(head[2])); assert batch.stdout.read(1)==b"\n"
                    row=(db.execute("INSERT INTO tests(path,oid,source) VALUES(?,?,?)",(path,oid,zlib.compress(content,3))).lastrowid,)
                ids.append(row[0])
            patch=git(args.repo,"diff","--no-ext-diff","--no-renames","--no-color","-U1",r["base"],sha,"--",*r["src"]).decode(errors="replace")
            sections=[]
            for section in re.split(r"(?m)^diff --git ",patch):
                match=re.search(r"(?m)^\+\+\+ b/(.+)$",section)
                body=re.split(r"(?m)^@@ ",section,maxsplit=1)
                if match and len(body)>1:
                    sections.append([match[1],"@@ "+body[1].rstrip()])
            assert all(p in r["src"] and not TEST.search(p) for p,_ in sections)
            compact="Changed files: "+", ".join(r["src"])+"\n"+"\n".join("## "+p+"\n"+d[:1400] for p,d in sections)
            record=dict(sha=sha,pr=r["pr"],changed_paths=r["src"],diff=sections,compact=compact[:6000],paths=list(r["documents"]),
                        document_ids=ids,positive=r["positive"])
            db.commit()
            temp=dest.with_suffix(".tmp")
            with gzip.open(temp,"wt",compresslevel=2) as fp: json.dump(record,fp)
            temp.replace(dest)
        batch.stdin.close()
    print("weak examples",len(list(corpus.glob("*.json.gz"))),"unique test documents",db.execute("SELECT COUNT(*) FROM tests").fetchone()[0],flush=True)
    db.close()


if __name__=="__main__":
    main()
