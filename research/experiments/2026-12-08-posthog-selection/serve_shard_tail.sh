#!/usr/bin/env bash
# Keep the existing four shared transport slots occupied, including after retrospective work drains.
set -euo pipefail
code=research/experiments/2026-12-08-posthog-selection
night=.agents/runtime/tsel/data/night
fresh="$night/fresh-v2"
queue="$fresh/shard-tail-inputs"
export TSEL_GATE_STATE="$night/astra-transport"
exec 8>"$fresh/shard-tail.lock"
flock -n 8 || exit 0
while (( $(date -u +%s) < $(date -u -d '2026-12-08 06:43:00Z' +%s) )); do
    python3 "$code/sharded_queue.py" "$night" "$queue"
    if ! compgen -G "$queue/*.json.gz" >/dev/null; then sleep 45; continue; fi
    # Keep intermediate files local to this worker. Publish each completed case atomically.
    timeout 2400 python3 -u "$code/run_astra.py" "$code/astra_sharded.py" "$queue" "$fresh/astra" "$fresh/astra-tail-out" --workers 4 || true
    for result in "$fresh/astra-tail-out"/*.json; do
        if [[ -s "$result" ]]; then ln "$result" "$fresh/astra-shard/${result##*/}" 2>/dev/null || true; fi
    done
    sleep 5
done
