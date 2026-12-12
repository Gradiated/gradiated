#!/usr/bin/env bash
set -euo pipefail
code=research/experiments/2026-12-08-posthog-selection
root=.agents/runtime/tsel
data="$root/data"
night="$data/night"
end=$((SECONDS+11100))
while (( SECONDS < end )); do
    n=$(tools/gradctl/gradctl compute ssh --provider nebius tsel-exec-js6 -- 'cd ~/night; find gte-windows -name "*.npz" | wc -l')
    if [[ "$n" = 82 ]]; then break; fi
    sleep 30
done
[[ "$n" = 82 ]]
tools/gradctl/gradctl compute ssh --provider nebius tsel-exec-js6 -- 'cd ~/night; tar czf - gte-windows' | tar xzf - -C "$night/remote"
OPENBLAS_NUM_THREADS=1 "$root/.venv/bin/python" "$code/gte_window_eval.py" "$data" "$night/remote/gte-windows" "$night/gte-window-eval"
