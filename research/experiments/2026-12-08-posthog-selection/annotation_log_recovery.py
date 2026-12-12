"""Audit whether persisted Jest logs supply names when check annotations are sparse."""
import argparse
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
import hashlib
import json
from pathlib import Path
import re
import subprocess


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("sample", type=Path)
    parser.add_argument("out", type=Path)
    args = parser.parse_args()
    sample = json.loads(args.sample.read_bytes())
    registered = [(r, j) for r in sample["rows"] for j in r["failed_jobs"]]
    assert len(registered) <= 40 and len({j["id"] for _, j in registered}) == len(registered)
    def check(pair):
        r, job = pair
        q = subprocess.run(["gh", "api", f"repos/PostHog/posthog/actions/jobs/{job['id']}/logs"], capture_output=True, timeout=60)
        names = set()
        if not q.returncode:
            clean = re.sub(rb"\x1b\[[0-9;]*m", b"", q.stdout)
            names = {v.decode() for v in re.findall(rb"\bFAIL\s+(?:[^\n]*?\s)?([\w./-]+\.(?:test|spec)\.[jt]sx?)", clean)}
        return dict(run=r["run"], month=r["month"], job=job["id"], available=not q.returncode,
                    bytes=len(q.stdout) if not q.returncode else None, log_sha256=hashlib.sha256(q.stdout).hexdigest() if not q.returncode else None,
                    log_paths=sorted(names), annotation_paths=job["test_paths"])
    with ThreadPoolExecutor(4) as pool:
        rows = list(pool.map(check, registered))
    figures = Counter(sampled_workflows=sample["sampled"], workflows_with_failed_jest=len({r["run"] for r in rows}),
                      jobs=len(rows), accessible_logs=sum(r["available"] for r in rows))
    for label, keys in (("named_by_annotation", ("annotation_paths",)), ("named_by_log", ("log_paths",)), ("named_by_either", ("log_paths", "annotation_paths"))):
        figures[label] = len({r["run"] for r in rows if any(r[k] for k in keys)})
    args.out.write_text(json.dumps(dict(totals=figures, jobs=rows,
        scope="Explicit reported paths only. These observations require revision/path resolution and base controls before becoming change-induced failure labels."), indent=2) + "\n")


if __name__ == "__main__":
    main()
