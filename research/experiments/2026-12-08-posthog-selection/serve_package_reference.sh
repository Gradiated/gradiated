#!/usr/bin/env bash
set -euo pipefail
root=.agents/runtime/tsel; n="$root/data/night"; f="$n/package-panel"; py="$root/.venv/bin/python"; code=research/experiments/2026-12-08-posthog-selection
export TSEL_GATE_STATE="$n/astra-transport" OPENBLAS_NUM_THREADS=1
end=$(date -u -d '2026-12-08 06:50Z' +%s)
while (( $(date +%s)<end )); do
    if [[ -d "$f/inputs" ]]; then
        timeout 650 python3 -u "$code/run_astra.py" "$code/astra_baseline.py" "$f/inputs" "$f/astra-path" --workers 1 || true
        timeout 650 python3 -u "$code/run_astra.py" "$code/astra_baseline.py" "$f/inputs" "$f/astra-code" --refine-from "$f/astra-path" --workers 1 || true
        "$py" "$code/coverage_reference.py" "$f/inputs" "$f/dependencies" "$f/coverage-features" "$f/astra-code" "$f/astra-module"
        "$py" "$code/package_fallback.py" apply "$f/blind-cases.json" "$f/package-impact" "$f/astra-module" "$f/package-astra" "$code/package_fallback_lock.json"
    fi
    sleep 60
done
