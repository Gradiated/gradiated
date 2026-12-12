"""Find new known failed Jest runs by immutable workflow ID and attempt rather than a commit rollup."""
import argparse
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
import hashlib
import json
from pathlib import Path
import re
import subprocess
import threading
from urllib.parse import urlencode

from weak_dense_corpus import historical_prs


def order(value):
    return hashlib.sha256(("direct-ci-20261208/"+str(value)).encode()).digest()


def main():
    parser=argparse.ArgumentParser(description=__doc__);parser.add_argument("data",type=Path);parser.add_argument("out",type=Path)
    parser.add_argument("--overnight", action="store_true", help="Screen every newly failed PR workflow in the fixed campaign-night window")
    parser.add_argument("--stacked", action="store_true", help="Separate sensitivity sample of non-default target branches")
    parser.add_argument("--morning-extension", action="store_true", help="Screen the separately registered 05:30:01 to 06:20:00 UTC default-target extension")
    parser.add_argument("--remaining-branches", action="store_true", help="Screen the rest of the original 1,234 historical branch frame")
    a=parser.parse_args()
    if a.overnight and a.remaining_branches:
        parser.error("The original historical frame and overnight frame are separate")
    if a.morning_extension and (not a.overnight or a.stacked):
        parser.error("--morning-extension requires --overnight with default-target PRs")
    window = (["2026-12-08T05:30:01Z", "2026-12-08T06:20:00Z"] if a.morning_extension else
              ["2026-12-07T20:00:00Z", "2026-12-08T05:30:00Z"])
    if a.stacked and not a.overnight:parser.error("--stacked requires the overnight time window")
    d=a.data;n=d/"night";out=a.out;cache=out/"metadata";cache.mkdir(parents=True,exist_ok=True)
    rd=lambda p:json.loads(p.read_bytes())
    protected=historical_prs(n);aliases={v["branch"] for v in rd(n/"branch-audit.json")["details"].values()}
    protected.update(map(int,rd(n/"branch-audit.json")["details"]))
    aliases.update(r["branch"] for r in rd(d/"resume/expanded/cohort.json"))
    for name in ("inverse-stress/states.jsonl","reverse-fixes/states.jsonl","training-expansion/states.jsonl","archived-shards/states.jsonl","package-panel/states.jsonl","package-panel/ci-supplement.jsonl"):
        if (n/name).is_file():
            for r in map(json.loads,(n/name).open()):
                protected.add(int(r["pr"]))
                if r.get("branch"):aliases.add(r["branch"])
    for name in ("weak/cases.json","weak-shards/cases.json","weak-large/cases.json"):
        if not (n/name).is_file():continue
        for r in rd(n/name):
            if r.get("pr"):protected.add(int(r["pr"]))
            if r.get("branch"):aliases.add(r["branch"])
    seen={r["sha"] for r in map(json.loads,(d/"js_states.jsonl").open())}
    if a.morning_extension:
        for record in map(json.loads,(n/"stacked-ci/states.jsonl").open()):
            protected.add(record["pr"])
            aliases.update((record["branch"], record["base_branch"]))
            seen.add(record["sha"])
    if a.overnight:
        raw = []
        for page in range(1, 11):
            query = urlencode(dict(event="pull_request", status="failure", created="..".join(window), per_page=100, page=page))
            response = subprocess.run(["gh", "api", "repos/PostHog/posthog/actions/workflows/2111770/runs?" + query,
                "--jq", "{total:.total_count,runs:[.workflow_runs[]|{run:.id,sha:.head_sha,attempt:.run_attempt,branch:.head_branch,created:.created_at}]}"],
                capture_output=True, check=True, timeout=60)
            data = json.loads(response.stdout)
            raw.extend(data["runs"])
            if len(data["runs"]) < 100:
                break
        assert len(raw) == len({r["run"] for r in raw}) == data["total"]
    else:
        raw=[r for r in map(json.loads,(d/"failed_frontend_runs.jsonl").open()) if r["day"]>="2026-10-01"]
    rows={}
    for r in sorted(raw,key=lambda v:order(v["sha"])):
        if r["sha"] not in seen and r["branch"] not in aliases and r["branch"] not in {"master","main"}:
            rows.setdefault((r["run"],r["sha"]) if a.overnight else r["branch"],r)
    sample=list(rows.values()) if a.overnight else list(rows.values())[:400]
    extra_exclusions = set()
    if a.remaining_branches:
        assert len(rows) == 1234
        sample = list(rows.values())[400:]
        extra_exclusions = {r["pr"] for r in map(json.loads,(n/"stacked-ci/states.jsonl").open())}
    call_count = 0
    count_lock = threading.Lock()
    def api(key,endpoint,expr):
        nonlocal call_count
        p=cache/(key+".json")
        if p.exists():return rd(p)
        with count_lock:
            if a.remaining_branches and call_count >= 950:
                return None
            call_count += 1
        resp=subprocess.run(["gh","api","repos/PostHog/posthog/"+endpoint,"--jq",expr],capture_output=True,timeout=60)
        if resp.returncode:return None
        val=json.loads(resp.stdout);p.write_text(json.dumps(val));return val
    def inspect(r):
        ID=str(r["run"]);s=r["sha"];prefix="actions/runs/"+ID
        jobs=api("jobs-"+ID,prefix+"/attempts/"+str(r["attempt"])+"/jobs?per_page=100",
                 "{total:.total_count,jobs:[.jobs[]|{name,conclusion,head_sha}]}")
        if jobs is None:return "unavailable_jobs",None
        if not jobs["jobs"]:return "empty_jobs",None
        if jobs["total"]!=len(jobs["jobs"]):return "incomplete_jobs",None
        names=[j["name"] for j in jobs["jobs"] if j["head_sha"]==s and j["conclusion"]=="failure" and re.match(r"Jest test\s*\(",j["name"],re.I)]
        if not names:return "no_failed_jest",None
        run=api("run-"+ID,prefix,"{sha:.head_sha,branch:.head_branch,repo:.head_repository.full_name,prs:.pull_requests}")
        if not run or (run["sha"],run["branch"],run["repo"])!=(s,r["branch"],"PostHog/posthog"):return "run_identity",None
        ps=run["prs"]
        if not ps:
            refs=api("assoc-"+s,"commits/"+s+"/pulls","[.[]|{number,head,base}]") or []
            ps=[v for v in refs if v["head"]["ref"]==r["branch"]]
        if len(ps)!=1:return "ambiguous_pr",None
        pr=ps[0];pid=int(pr["number"])
        if pid in protected or pid in extra_exclusions:return "protected_pr",None
        info=api("pr-"+str(pid),"pulls/"+str(pid),"{ref:.head.ref,repo:.head.repo.full_name,base:.base.ref}")
        if not info or info["repo"]!="PostHog/posthog" or (info["base"]=="master") == a.stacked or info["ref"] in aliases or info["ref"]!=r["branch"]:
            return "pr_identity",None
        if a.stacked and (pr["base"]["ref"] != info["base"] or info["base"] in aliases):return "stack_base_identity",None
        base=pr["base"]["sha"]
        if not re.fullmatch("[0-9a-f]{40}",base):return "missing_base",None
        return "verified",dict(sha=s,sid="ci:"+ID,pr=pid,branch=r["branch"],created=r["created"],base_tip=base,src="stacked_ci" if a.stacked else "late_direct_ci",failed_jobs=names,**({"base_branch":info["base"]} if a.stacked else {}))
    with ThreadPoolExecutor(5) as pool:results=list(pool.map(inspect,sample))
    unique={};stats=Counter()
    for why,r in results:
        stats[why]+=1
        if r is not None:unique.setdefault(r["pr"],r)
    selected=list(unique.values())[:3 if a.remaining_branches else 8 if a.overnight else 16];manifest=out/"states.jsonl"
    manifest.write_text("".join(json.dumps(s)+"\n" for s in selected))
    report=dict(workflows=len(raw),untouched_branches=len({r["branch"] for r in rows.values()}),screened=len(sample),screening=stats,verified_distinct_prs=len(unique),
                registered=len(selected),protected_prs=len(protected),protected_aliases=len(aliases),frame_sha256=hashlib.sha256(manifest.read_bytes()).hexdigest())
    if a.remaining_branches:
        report["sample_offset"] = 400
        report["public_api_requests"] = call_count
        report["extra_excluded_prs"] = sorted(extra_exclusions)
    if a.overnight:report["created_window_utc"]=window
    (out/"frame.json").write_text(json.dumps(report,indent=2)+"\n");print(report,flush=True)


if __name__=="__main__":main()
