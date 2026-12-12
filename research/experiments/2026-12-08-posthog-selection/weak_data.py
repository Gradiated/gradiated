"""Form a pre-October JS weak-supervision corpus from contemporaneously edited tests."""
import argparse
from collections import defaultdict
import datetime as dt
import gzip
import json
from pathlib import Path
import re

parser=argparse.ArgumentParser()
parser.add_argument("data",type=Path)
parser.add_argument("out",type=Path)
args=parser.parse_args()
data=args.data
silver=data/"resume/allfiles/train"
args.out.mkdir(exist_ok=True,parents=True)
inputs=args.out/"inputs"
inputs.mkdir(exist_ok=True)
events=json.loads((data/"resume/expanded/cohort.json").read_text())
forbidden={s for r in events if r["day"]>="2026-10-01" for s in (r["sha"],r["merge_base"])}
protected_branches={r["branch"] for r in events if r["day"]>="2026-10-01"}
protected_prs=set()
for file in (data/"night/run-metadata").glob("*.json"):
    row=json.loads(file.read_text())
    if not isinstance(row,dict) or row.get("branch") not in protected_branches: continue
    prs=row["prs"]
    associated=file.parent/("associated-"+row["sha"]+".json")
    if associated.exists(): prs=prs+json.loads(associated.read_text())
    protected_prs.update(p["number"] for p in prs)
commits={r["sha"]:r for r in map(json.loads,(data/"commits.jsonl").open())}
meta=json.loads((data/"f5_meta.json").read_text())
docs={r["doc"]:r["text"] for r in map(json.loads,(silver/"docs.jsonl").open())}
queries={r["qid"]:r["text"] for r in map(json.loads,(silver/"queries.jsonl").open())}
cutoff=dt.datetime(2026,10,1,tzinfo=dt.timezone.utc).timestamp()
rows=defaultdict(list)
for r in map(json.loads,(silver/"pairs.jsonl").open()):
    if r["kind"]=="silver" and r["split"]=="train" and re.search(r"\.(?:test|spec)\.[jt]sx?$",r["path"]):
        rows[r["qid"]].append(r)
cases=[]
paircount=0
for qid,parts in sorted(rows.items()):
    m=meta[int(qid.split(":")[1])]
    sha=m["sha"]
    c=commits[sha]
    if m["ts"]>=cutoff or sha in forbidden or c.get("pr") in protected_prs: continue
    unique={p["path"]:p for p in parts if p["doc"] in docs}
    paths=sorted(unique)
    positives=[p for p in paths if unique[p]["y"]]
    if not positives or len(paths)-len(positives)<2 or not queries[qid]: continue
    texts=["Test file: "+p+"\n"+docs[unique[p]["doc"]].partition("\n")[2] for p in paths]
    with gzip.open(inputs/(sha+".json.gz"),"wt") as out:
        json.dump(dict(sha=sha,query=queries[qid],paths=paths,docs=texts,missing=0),out)
    cases.append(dict(sha=sha,gold=positives,merge_base=c["parent"],pr=c.get("pr"),timestamp=m["ts"]))
    paircount+=len(paths)
assert len(cases)==len({r["sha"] for r in cases})
(args.out/"cases.json").write_text(json.dumps(cases))
print("weak changes",len(cases),"pairs",paircount,"positives",sum(len(c["gold"]) for c in cases))
