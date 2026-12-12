#!/usr/bin/env bash
# Provider backoff must not delay collecting blind inputs and local model predictions.
set -euo pipefail
code=research/experiments/2026-12-08-posthog-selection
root=.agents/runtime/tsel
night="$root/data/night"
fresh="$night/fresh-v2"
export TSEL_GATE_STATE="$night/astra-transport"
exec 8>"$fresh/reference.lock"
flock -n 8 || exit 0
while (( $(date -u +%s) < $(date -u -d '2026-12-08 06:43:00Z' +%s) )); do
    timeout 2400 python3 "$code/run_astra.py" "$code/astra_baseline.py" "$fresh/inputs" "$fresh/astra" --workers 2 || true
    timeout 2400 python3 "$code/run_astra.py" "$code/astra_baseline.py" "$fresh/inputs" "$fresh/astra-code" --refine-from "$fresh/astra" --workers 2 || true
    sleep 45
done
