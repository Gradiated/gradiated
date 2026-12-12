"""Plan or summarize a hash-defined audit of ambiguous suite statuses on already opened CI heads."""
import argparse
from collections import Counter
import hashlib
import json
from pathlib import Path


def main():
    parser=argparse.ArgumentParser(description=__doc__);parser.add_argument("mode",choices=("plan","report"));parser.add_argument("night",type=Path)
    parser.add_argument("initial",type=Path);parser.add_argument("out",type=Path)
    a=parser.parse_args();n=a.night;root=n/"initial-status-audit";root.mkdir(exist_ok=True)
    rd=lambda p:json.loads(p.read_bytes())
    original=rd(a.initial/"primary.json")
    rows={r["sha"]:r for group in ("ci_full","ci_forward_reserve") for r in original[group]["per_change"]}
    assert len(rows)==18
    order=lambda val:hashlib.sha256(("audit-nonasserting-suites/"+str(val)).encode()).digest()
    prs=sorted({r["pr"] for r in rows.values()},key=order)[:4]
    chosen=[min([s for s,r in rows.items() if r["pr"]==pr],key=order) for pr in prs]
    frame={r["sha"]:r for group in rd(n/"finalist-lock/initial.json")["cohorts"].values() for r in group}
    if a.mode=="plan":
        a.out.write_text("".join(json.dumps(dict(sha=s,pr=rows[s]["pr"],branch=frame[s]["branch"],base_tip=frame[s]["base_tip"],src="initial_status_audit"))+"\n" for s in chosen))
        return
    results=[]
    for s in chosen:
        p=root/"results"/(s+".result.json")
        entry=dict(sha=s,pr=rows[s]["pr"],original_positive=rows[s]["gold"])
        if p.exists():
            val=rd(p)
            if val.get("error"):entry["error"]=val["error"]
            else:
                assert val["n"]==rows[s]["n"]==val["tested"] and val["full"] and len(val["inconclusive_detail"])==val["n_other"]
                entry.update(inventory=val["n"],audited_positive=val["positive"],same_known_positives=set(val["positive"])==set(rows[s]["gold"]),
                             inconclusive_counts=Counter(v["kind"] for v in val["inconclusive_detail"].values()),inconclusive_suites=val["inconclusive_detail"])
        results.append(entry)
    a.out.write_text(json.dumps(dict(registered=4,complete=sum("inventory" in r for r in results),changes=results),indent=2)+"\n")


if __name__=="__main__":main()
