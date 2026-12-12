#!/usr/bin/env bash
set -euo pipefail
code=research/experiments/2026-12-08-posthog-selection
root=.agents/runtime/tsel
data="$root/data"
night="$data/night"
end=$((SECONDS+13000))
while (( SECONDS < end )); do
    complete=$(tools/gradctl/gradctl compute ssh --provider nebius tsel-exec-js6 -- 'cd ~/night; for name in may31 jun30 jul31 aug31 sep30 oct31 nov30; do n=$(python3 -c "import json,sys; print(len(json.load(open(sys.argv[1]))[\"paths\"]))" "coverage/$name/inventory.json"); records=$(find "test-costs/$name" -name "[01]-*.json" 2>/dev/null | wc -l); if (( records == 2*((n+99)/100) )); then echo ok; fi; done' | awk '$1=="ok"{n++} END{print n+0}')
    if [[ "$complete" = 7 ]]; then break; fi
    sleep 45
done
mkdir -p "$night/costs-all"
tools/gradctl/gradctl compute ssh --provider nebius tsel-exec-js6 -- 'cd ~/night; tar czf - test-costs/*/[01]-*.json' | tar xzf - -C "$night/costs-all"
OPENBLAS_NUM_THREADS=1 timeout 4500 "$root/.venv/bin/python" "$code/worker_budget.py" "$root/ph-full" "$data" "$night/costs-all/test-costs" "$night/worker-budget"
