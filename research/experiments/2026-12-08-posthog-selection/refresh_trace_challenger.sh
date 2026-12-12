#!/usr/bin/env bash
set -euo pipefail
code=research/experiments/2026-12-08-posthog-selection
root=.agents/runtime/tsel
night="$root/data/night"
export OPENBLAS_NUM_THREADS=1
while (( $(date +%s)<$(date -u -d '2026-12-08 06:55Z' +%s) )); do
    flags=()
    if [[ -d "$night/opened-followon" ]]; then flags+=(--out "$night/challenger-updated-$(date -u +%H%M)"); fi
    "$root/.venv/bin/python" "$code/trace_challenger_followon.py" "$root/data" "${flags[@]}"
    sleep 240
done
