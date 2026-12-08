#!/usr/bin/env bash
# Freeze completed historical coverage snapshots before deriving PR features.
set -euo pipefail
code=research/experiments/2026-12-08-posthog-selection
root=.agents/runtime/tsel
data="$root/data"
night="$data/night"
py="$root/.venv/bin/python"
mkdir -p "$night/coverage-final"
max_wait=$((SECONDS+8100))
snapshots=()
while (( SECONDS < max_wait )); do
    names=$(tools/gradctl/gradctl compute ssh --provider nebius tsel-exec-js6 -- 'cd ~/night; for name in may31 jun30 jul31 aug31 sep30 oct31 nov30; do if grep -q "^completed coverage files" "coverage-$name.log"; then echo "$name"; fi; done')
    mapfile -t snapshots < <(echo "$names" | sed '/^$/d')
    if [[ "${#snapshots[@]}" -eq 7 ]]; then break; fi
    sleep 45
done
[[ "${#snapshots[@]}" -gt 0 ]]
for name in "${snapshots[@]}"; do
    [[ "$name" =~ ^(may31|jun30|jul31|aug31|sep30|oct31|nov30)$ ]]
    tools/gradctl/gradctl compute ssh --provider nebius tsel-exec-js6 -- "cd ~/night; tar czf - coverage/$name/{inventory.json,smoke-ok,suites}" | tar xzf - -C "$night/coverage-final"
done
python3 - "$code" "$night/coverage-final" "${snapshots[@]}" <<'PY'
import gzip, hashlib, json, pathlib, sys
code, out = map(pathlib.Path,sys.argv[1:3])
all_shas=json.loads((code/"coverage_snapshots.json").read_text())
use={name:all_shas[name] for name in sys.argv[3:]}
(out/"snapshots.json").write_text(json.dumps(use,indent=2))
summaries={}
for name,sha in use.items():
    folder=out/"coverage"/name
    inventory=json.loads((folder/"inventory.json").read_text())
    assert inventory["sha"]==sha
    digest=hashlib.sha256()
    passed=0
    count=0
    for f in sorted((folder/"suites").glob("*.json.gz")):
        with gzip.open(f,"rb") as fp: raw=fp.read()
        digest.update(hashlib.sha256(raw).digest())
        r=json.loads(raw)
        passed+=bool(r["passed"] and r["modules"])
        count+=1
    summaries[name]=dict(sha=sha,inventory=len(inventory["paths"]),recorded=count,passing_with_modules=passed,uncompressed_records_sha256=digest.hexdigest())
(out/"capture.json").write_text(json.dumps(summaries,indent=2))
print(json.dumps(summaries),flush=True)
PY
export OPENBLAS_NUM_THREADS=1
for source in "$night/mining" "$data/resume/qwen-ft/dev" "$data/resume/allfiles"; do
    timeout 2400 "$py" "$code/coverage_features.py" "$root/ph-full" "$source" "$night/coverage-final/coverage" "$night/coverage-features" --snapshots "$night/coverage-final/snapshots.json"
done
timeout 5400 "$py" "$code/graph_bagging.py" "$data" "$night/bag-coverage" --advanced "$night/coverage-features"
