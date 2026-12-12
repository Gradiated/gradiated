#!/usr/bin/env bash
set -euo pipefail
code=research/experiments/2026-12-08-posthog-selection;root=.agents/runtime/tsel;data="$root/data";n="$data/night";py="$root/.venv/bin/python"
export OPENBLAS_NUM_THREADS=1
remote=(tools/gradctl/gradctl compute ssh --provider nebius tsel-exec-js6 --)
out="$n/archived-quill";mkdir -p "$out";end=$(date -u -d '2026-12-08 06:20Z' +%s)
while (( $(date +%s)<end ));do
    count=$("${remote[@]}" 'if test -d ~/night/archived-quill; then cd ~/night/archived-quill && find initial complement -name "*.json" 2>/dev/null | wc -l;else echo 0;fi')
    if [[ "$count" = 98 && -s "$n/archived-combined/verified/audit.json" ]];then break;fi
    sleep 60
done
"${remote[@]}" 'cd ~/night/archived-quill && tar czf - initial complement' | tar xzf - -C "$out"
mkdir -p "$out/results"
"$py" - "$out" <<'PY'
from pathlib import Path
import sys
o=Path(sys.argv[1])
for label in ("initial","complement"):
    for p in (o/label).glob("*.json"):(o/"results"/p.name).symlink_to(p.resolve())
PY
"$py" "$code/merge_archive_recovery.py" "$n/archived-combined/archive" "$out/results" "$out/merged"
"$py" "$code/archived_assertion_features.py" "$out/merged" "$out/verified"
if (( $(jq '.recovered_positive // 0' "$out/merged/recovery.json")==0 ));then exit 0;fi
for h in temporal full;do
    d="$data";if [[ "$h" = temporal ]];then d="$n/temporal";fi
    timeout 1100 "$py" "$code/graph_bagging.py" "$d" "$out/$h" --extra-source archived-ci --extra-pairs "$out/verified/pairs" --extra-weight .25 > "$out/$h.log" 2>&1 &
done
bash "$code/fit_observed_archive.sh" "$out/verified" quill-ci > "$out/encoder.log" 2>&1
wait
