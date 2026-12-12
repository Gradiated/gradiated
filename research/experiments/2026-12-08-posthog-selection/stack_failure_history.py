"""Measure as-of CI-log reuse without using replay outcomes to rank candidate files."""
import argparse
import datetime as dt
import gzip
import hashlib
import json
import posixpath
from pathlib import Path
import re
import subprocess

from first_failure_rank import ranking



def read(path):
    return json.loads(path.read_bytes())


def api(endpoint, raw=False):
    result = subprocess.run(["gh", "api", "repos/PostHog/posthog/" + endpoint], capture_output=True, timeout=60)
    if result.returncode:
        return None
    return result.stdout if raw else json.loads(result.stdout)


def resolved(path, inventory):
    path = path.strip()
    if not path or path.startswith("/"):
        return None
    # Native annotations can use either repository paths or paths relative to frontend Jest.
    candidates = {posixpath.normpath(path), posixpath.normpath(posixpath.join("frontend", path))}
    direct = candidates.intersection(inventory)
    if direct:
        return next(iter(direct)) if len(direct) == 1 else None
    if ".." in path.split("/"):
        return None
    suffix = "/" + path.removeprefix("./")
    matches = [p for p in inventory if p.endswith(suffix)]
    return matches[0] if len(matches) == 1 else None


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("panel", type=Path)
    parser.add_argument("out", type=Path)
    args = parser.parse_args()
    f = args.panel
    cases = list(map(json.loads, (f / "states.jsonl").open()))
    inventories = {}
    for c in cases:
        with gzip.open(f / "inputs" / (c["sha"] + ".json.gz"), "rt") as fp:
            inventories[c["sha"]] = set(json.load(fp)["paths"])
    jobs = []
    for path in sorted((f / "metadata").glob("run-*.json")):
        run_id = int(path.stem.removeprefix("run-"))
        original = read(path)
        run = api("actions/runs/" + str(run_id))
        assert run["head_sha"] == original["sha"] and run["head_branch"] == original["branch"]
        pr, = original["prs"]
        found = api(f"actions/runs/{run_id}/attempts/{run['run_attempt']}/jobs?per_page=100")
        assert found["total_count"] == len(found["jobs"])
        for j in found["jobs"]:
            if not (j["head_sha"] == run["head_sha"] and j["conclusion"] == "failure" and j["name"].startswith("Jest test (")):
                continue
            jid = j["id"]
            body = api(f"actions/jobs/{jid}/logs", raw=True)
            annotations = api(f"check-runs/{jid}/annotations?per_page=100")
            if annotations is not None:
                assert len(annotations) < 100
            clean = re.sub(rb"\x1b\[[0-9;]*m", b"", body or b"")
            log_names = sorted({v.decode() for v in re.findall(rb"\bFAIL\s+(?:[^\n]*?\s)?([\w./-]+\.(?:test|spec)\.[jt]sx?)", clean)})
            named = sorted({v["path"] for v in (annotations or []) if v["annotation_level"] == "failure"
                            and re.search(r"\.(?:test|spec)\.[jt]sx?$", v["path"])})
            jobs.append(dict(run=run_id, attempt=run["run_attempt"], job=jid, sha=run["head_sha"], pr=pr["number"], created=run["created_at"],
                completed=j["completed_at"], head_branch=run["head_branch"], base_branch=pr["base"]["ref"],
                log_names=log_names, annotated_names=named, log_sha256=hashlib.sha256(body).hexdigest() if body is not None else None))
    assert len({j["run"] for j in jobs}) == 5
    predictions = {}
    for c in cases:
        s = c["sha"]
        target = next(j for j in jobs if j["run"] == int(c["sid"].split(":")[1]))
        assert target["created"] == c["created"]
        earlier = sorted((j for j in jobs if j["completed"] < target["created"] and j["run"] != target["run"]),
                         key=lambda j: j["completed"], reverse=True)
        branches = {target["head_branch"], target["base_branch"]}
        for _ in earlier:
            for j in earlier:
                link = {j["head_branch"], j["base_branch"]}
                if link & branches:
                    branches.update(link)
        eligible = [j for j in earlier if j["head_branch"] in branches]
        prior = []
        for j in eligible:
            names = sorted(set(j["log_names"]) | set(j["annotated_names"]))
            prior.extend(p for name in names if (p := resolved(name, inventories[s])) and p not in prior)
        focused = [r["path"] for r in read(f / "focused" / (s + ".json"))["ranking"]]
        rank = prior + [p for p in focused if p not in set(prior)]
        assert set(rank) == inventories[s] and len(rank) == len(set(rank))
        astra = ranking(f / "astra-shard-module" / (s + ".json"))
        astra_with_history = list(dict.fromkeys(prior + astra))
        assert set(astra_with_history) == inventories[s] and len(astra_with_history) == len(set(astra_with_history))
        predictions[s] = dict(prior_jobs=[j["job"] for j in eligible], prior_paths=prior, ranking=rank,
                              astra=astra, astra_with_history=astra_with_history)
    # Access replay labels only after determining every as-of shortlist.
    out = []
    for c in cases:
        s = c["sha"]
        entry = predictions[s]
        known = set(read(f / "opened" / (s + ".result.json"))["positive"])
        baseline = [r["path"] for r in read(f / "focused" / (s + ".json"))["ranking"]]
        limits = [max(1, int(len(baseline) * b)) for b in (.01, .05, .1)]
        out.append(dict(sha=s, pr=c["pr"], as_of=c["created"], prior_jobs=entry["prior_jobs"], prior_paths=entry["prior_paths"],
                   known=sorted(known), frozen_files=[len(known & set(baseline[:k])) for k in limits],
                   history_assisted_files=[len(known & set(entry["ranking"][:k])) for k in limits],
                   astra_files=[len(known & set(entry["astra"][:k])) for k in limits],
                   astra_history_files=[len(known & set(entry["astra_with_history"][:k])) for k in limits]))
    args.out.write_text(json.dumps(dict(generated=dt.datetime.now(dt.timezone.utc).isoformat(), jobs=jobs, changes=out,
        design="After-opening diagnostic on one connected stack. Only earlier completed failed Jest jobs with contemporaneous branch links contributed explicit test names. Absence of earlier jobs in this five-run frame does not establish that no other history existed."), indent=2) + "\n")


if __name__ == "__main__":
    main()
