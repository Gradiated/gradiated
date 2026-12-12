"""Pack exact public inventories, observed outcomes and ranked selections for independent scoring."""
import argparse
import datetime as dt
import gzip
import json
from pathlib import Path
import zlib

import numpy as np
from freeze_campaign import digest,predict_dir


def write_jsonl(path, records):
    with path.open("wb") as stream,gzip.GzipFile(fileobj=stream,mode="wb",mtime=0) as writer:
        for record in records:
            writer.write(json.dumps(record,separators=(",",":"),sort_keys=True).encode()+b"\n")


def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("night",type=Path);parser.add_argument("out",type=Path)
    args=parser.parse_args();n=args.night;out=args.out;fresh=n/"fresh-v2"
    now=dt.datetime.now(dt.timezone.utc)
    if now<dt.datetime(2026,12,8,5,45,tzinfo=dt.timezone.utc):parser.error("Both real panels must be open")
    lock=json.loads((n/"finalist-lock/lock.json").read_text())
    assert not lock["preview"] and (n/"freeze-archive/verified.json").is_file()
    out.mkdir(exist_ok=True,parents=True)
    records={};assigned={}
    for mode in ("initial","followon"):
        p=n/"finalist-lock"/(mode+".json");assert digest(p)==lock["panels"][mode]
        cohorts=json.loads(p.read_text())["cohorts"]
        for cohort,rows in cohorts.items():
            for r in rows:
                s=r["sha"];records[s]=r;assigned.setdefault(s,[]).append(mode+"/"+cohort)
    blind={r["sha"]:r for r in json.loads((fresh/"blind-cases.json").read_text())}
    methods=list(dict.fromkeys([lock["primary_candidate"],lock["retrospective_challenger"],lock["reference"],
                                "dependency_tree","mix-coverage-cpu","astra-shard","ref-module-astra","astra-code"]))
    secondary=n/"challenger-lock/lock.json"
    if secondary.exists():
        trace_lock=json.loads(secondary.read_text())
        assert trace_lock["original_lock_sha256"]==digest(n/"finalist-lock/lock.json")
        methods.append("trace-challenger")
    edited_lock=n/"diff-edits-lock/lock.json"
    if edited_lock.exists():
        spec=json.loads(edited_lock.read_bytes())
        assert spec["model"]=="diff-edits" and digest(n/"query-eval-diff-edits/decision.json")==spec["files"]["query-eval-diff-edits/decision.json"]
        assert (n/"diff-edits-archive/verified.json").is_file()
        methods.append("portfolio-diff-edits")
    inventory={};meta=[]
    for sha,r in sorted(records.items()):
        row=dict(sha=sha,pr=r["pr"],branch=r["branch"],cohorts=assigned[sha])
        p=fresh/"inputs"/(sha+".json.gz")
        if p.is_file() and sha in blind:
            with gzip.open(p,"rt") as fp: paths=json.load(fp)["paths"]
            assert len(paths)==len(set(paths))==blind[sha]["n_universe_run"]
            inventory[sha]=paths
            row.update(merge_base=blind[sha]["merge_base"],changed_source=blind[sha]["src"],inventory_files=paths)
        meta.append(row)
    write_jsonl(out/"changes.jsonl.gz",meta)
    presence={}
    for method in methods:
        ranks=[]
        for sha,paths in sorted(inventory.items()):
            path=predict_dir(fresh,method)/(sha+".json")
            if not path.is_file():continue
            r=json.loads(path.read_text())
            ix={p:i for i,p in enumerate(paths)}
            if "scores" in r:
                assert r["paths"]==paths and np.isfinite(r["scores"]).all()
                tie=np.random.default_rng(zlib.crc32(sha.encode())).random(len(paths))
                order=np.lexsort((tie,-np.asarray(r["scores"]))).tolist()
            else:
                assert r["n"]==len(paths) and len(r["paths"])==len(set(r["paths"]))
                order=[ix[p] for p in r["paths"]]
            ranks.append(dict(sha=sha,ranking=order,source_sha256=digest(path)))
        write_jsonl(out/(method+".jsonl.gz"),ranks);presence[method]=len(ranks)
    rows=[]
    for mode in ("initial","followon"):
        for p in sorted((n/("opened-"+mode)).glob("*/*.result.json")):
            r=json.loads(p.read_text());assert r["sha"] in records
            keys=("sha","pr","branch","base","n","tested","full","n_other","failed","stable","positive","base_status","src")
            row={k:r[k] for k in keys if k in r}
            if r.get("error"):row["replay_error"]=True
            rows.append(dict(row,phase=mode,attempt_group=p.parent.name,source_sha256=digest(p)))
    write_jsonl(out/"replay-outcomes.jsonl.gz",rows)
    summary=dict(as_of=now.isoformat(),registered_changes=len(records),scorable_inventories=len(inventory),
                 replay_attempts=len(rows),predictions=presence,edited_challenger_lock_sha256=digest(edited_lock) if edited_lock.exists() else None,secondary_lock_sha256=digest(secondary) if secondary.exists() else None,lock_sha256=digest(n/"finalist-lock/lock.json"),
                 format="Each ranking is an ordered list of zero-based indexes into the corresponding change's inventory_files. Ordered partial lists cover at least 10% of the inventory. Missing rows indicate unavailable predictions.")
    (out/"format.json").write_text(json.dumps(summary,indent=2))
    print(summary,flush=True)


if __name__=="__main__":main()
