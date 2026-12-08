#!/usr/bin/env bash
set -euo pipefail
code=research/experiments/2026-12-08-posthog-selection
root=.agents/runtime/tsel
data="$root/data"
night="$data/night"
kind=${1:?replay-only or initialized}
[[ "$kind" = replay-only || "$kind" = initialized ]]
end=$((SECONDS+8100))
while (( SECONDS < end )); do
    count=$(tools/gradctl/gradctl compute ssh --provider nebius tsel-exec-js6 -- "find ~/night/query-adapters/$kind -name completed.json 2>/dev/null | wc -l")
    if [[ "$count" = 4 ]]; then break; fi
    sleep 30
done
[[ "$count" = 4 ]]
tools/gradctl/gradctl compute ssh --provider nebius tsel-exec-js6 -- "cd ~/night; tar czf - query-adapters/$kind" | tar xzf - -C "$night/remote"
OPENBLAS_NUM_THREADS=1 "$root/.venv/bin/python" "$code/dense_eval.py" "$data" "nomic-$kind" "$night/remote/query-adapters/$kind" "$night/query-eval-$kind" --epochs 2 7 --raw-root "$night/remote/dense/rank/nomic"
