#!/usr/bin/env bash
# Freeze the verified models and both scenario lists before collecting any matching outcomes.
set -euo pipefail
code=research/experiments/2026-12-08-posthog-selection;root=.agents/runtime/tsel
data="$root/data";n="$data/night";py="$root/.venv/bin/python"
export OPENBLAS_NUM_THREADS=1
while (( $(date -u +%s) < $(date -u -d '2026-12-08 04:00:00Z' +%s) )); do sleep 15; done
if [[ ! -s "$n/finalist-lock/lock.json" ]]; then
    python3 "$code/freeze_campaign.py" "$n" "$n/finalist-lock"
fi
if [[ ! -s "$n/freeze-archive/verified.json" ]]; then
    PYTHONPATH=tools/gradctl/src python3 "$code/backup_retrieval.py" "$n" "$n/freeze-archive" \
      --prefix posthog-test-selection/2026-12-08-overnight/freeze --include 'finalist-lock/*.json' \
      --include 'inverse-stress/eligible-prs.json' --include 'inverse-stress/qualified-states.jsonl'
fi
cp "$n/finalist-lock/lock.json" "$code/finalist_lock.json"
python3 - "$n" "$code" <<'PY'
import gzip,hashlib,json,pathlib,sys
n,r=map(pathlib.Path,sys.argv[1:])
out={}
for name in ("initial","followon"):
    src=n/"finalist-lock"/(name+".json")
    groups=json.loads(src.read_text())["cohorts"]
    out[name]={k:[{"pr":s["pr"],"sha":s["sha"]} for s in rows] for k,rows in groups.items()}
p=r/"prospective_cohorts.json.gz"
p.write_bytes(gzip.compress(json.dumps(out,sort_keys=True,separators=(",",":")).encode(),mtime=0))
PY
"$py" "$code/unseal_panel.py" "$n" "$n/finalist-lock" initial "$n/initial-at-freeze"
