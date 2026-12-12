"""Summarize paired executions with their separate, previously measured selection overhead."""
import argparse
import json
from pathlib import Path


def main():
    parser=argparse.ArgumentParser(description=__doc__);parser.add_argument("data",type=Path);parser.add_argument("timings",type=Path);parser.add_argument("out",type=Path)
    parser.add_argument("--model-label",default="co-edit-initialized portfolio")
    a=parser.parse_args();rows=json.loads((a.timings/"frame.json").read_text())
    known={r["sha"]:r["gold"] for r in json.loads((a.data/"resume/allfiles/cases.json").read_text())}
    result=[]
    for row in rows:
        s=row["sha"];entry=dict(sha=s,inventory=row["inventory"],model_selection_seconds=row["model_seconds"],run_first=row["first"],
                                known_failing_files=known[s],selected={m:len(row[m]) for m in ("model","native")},arms={})
        for method in ("model","native"):
            p=a.timings/"results"/(s+"-"+method+".json")
            if not p.is_file():continue
            val=json.loads(p.read_bytes())
            assert val["sha"]==s and val["method"]==method and val["requested"]==len(row[method])
            if "error" in val:entry["arms"][method]=dict(error=val["error"],seconds=val["seconds"]);continue
            selected=set(row[method]);failed=set(val["failed"])
            assert val["passed"]+val["other"]+len(failed)==val["requested"] and failed<=selected
            entry["arms"][method]=dict(jest_seconds=val["seconds"],passed=val["passed"],inconclusive=val["other"],
                                       known_failures_selected=sorted(set(known[s])&selected),
                                       known_failures_observed=sorted(set(known[s])&failed),other_assertion_failures=sorted(failed-set(known[s])))
        if all("jest_seconds" in entry["arms"].get(m,{}) for m in ("model","native")):
            entry["native_to_model_jest_wall_ratio"]=entry["arms"]["native"]["jest_seconds"]/entry["arms"]["model"]["jest_seconds"]
        native_latency=a.timings/"native-latency"/(s+".json")
        if native_latency.is_file() and "native_to_model_jest_wall_ratio" in entry:
            measured=json.loads(native_latency.read_bytes())
            assert measured["sha"]==s and len(measured["seconds"])==2 and all(v>0 for v in measured["seconds"])
            entry["native_selection_seconds_prepared_worktree"]=measured["seconds"]
            entry["separately_measured_selection_plus_jest_seconds"]={
                "native":measured["seconds"][0]+entry["arms"]["native"]["jest_seconds"],
                "model":row["model_seconds"]+entry["arms"]["model"]["jest_seconds"]}
        result.append(entry)
    output=dict(registered_changes=len(rows),completed_pairs=sum("native_to_model_jest_wall_ratio" in r for r in result),
                runner="Four Jest workers on the same spot VM, an empty separate Jest cache per arm, concurrent research load. Wall clock starts with pnpm exec jest. Dependency installation, provider scheduling and CI shards are outside the timed interval.",
                selection=f"Measured separately using the {a.model_label} CLI on the same PRs. Historical native lists are from the repository's ready-PR policy.",
                changes=result)
    a.out.write_text(json.dumps(output,indent=2)+"\n")
    print(output["completed_pairs"],"of",len(rows),"paired executions",flush=True)


if __name__=="__main__":main()
