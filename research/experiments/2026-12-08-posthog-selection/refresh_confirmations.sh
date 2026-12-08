#!/usr/bin/env bash
# Keep the frozen paired evaluation current as replay workers and unchanged baseline calls finish.
set -euo pipefail
code=research/experiments/2026-12-08-posthog-selection;root=.agents/runtime/tsel
n="$root/data/night";py="$root/.venv/bin/python";export OPENBLAS_NUM_THREADS=1
end=$(date -u -d '2026-12-08 06:55Z' +%s)
follow=$(date -u -d '2026-12-08 05:45Z' +%s)
until [[ -s "$n/initial-at-freeze/as-of.json" ]]; do
    (( $(date +%s)<end )) || exit 1
    sleep 30
done
while (( $(date +%s)<end )); do
    stamp=$(date -u +%H%M)
    "$py" "$code/unseal_panel.py" "$n" "$n/finalist-lock" initial "$n/initial-updated-$stamp"
    if (( $(date +%s)>=follow )); then
        "$py" "$code/unseal_panel.py" "$n" "$n/finalist-lock" followon "$n/followon-updated-$stamp"
        "$py" "$code/stress_report.py" "$n" "$n/stress-updated-$stamp.json"
    fi
    sleep 360
done
