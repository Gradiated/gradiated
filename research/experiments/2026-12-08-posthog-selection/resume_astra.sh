#!/usr/bin/env bash
# Continue outstanding all-code controls at the same frozen settings.
set -euo pipefail
code=research/experiments/2026-12-08-posthog-selection
data=.agents/runtime/tsel/data
night="$data/night"
export TSEL_GATE_STATE="$night/astra-transport"
kind="${1:?pass retro or fresh}"
if [[ "$kind" = retro ]]; then
    inputs="$data/resume/allfiles/inputs"; source="$night/astra-nov"; out="$night/astra-shard-retro"
elif [[ "$kind" = fresh ]]; then
    inputs="$night/fresh-v2/inputs"; source="$night/fresh-v2/astra"; out="$night/fresh-v2/astra-shard"
else
    exit 2
fi
exec 8>"$out/runner.lock"
flock -n 8 || exit 0
while (( $(date -u +%s) < $(date -u -d '2026-12-08 06:43:00Z' +%s) )); do
    timeout 11000 python3 -u "$code/run_astra.py" "$code/astra_sharded.py" "$inputs" "$source" "$out" --workers 2 || true
    if [[ "$kind" = retro && $(find "$out" -maxdepth 1 -name '*.json' | wc -l) = 66 ]]; then break; fi
    sleep 45
done
