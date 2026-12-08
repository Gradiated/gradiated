#!/usr/bin/env bash
set -euo pipefail
code=research/experiments/2026-12-08-posthog-selection
root=.agents/runtime/tsel
night="$root/data/night"
end=$((SECONDS+5400))
while (( SECONDS < end )); do
    n=$(tools/gradctl/gradctl compute ssh --provider nebius tsel-exec-js6 -- 'cd ~/night; find slate/models -path "*/scores-45/*.npy" 2>/dev/null | wc -l')
    if [[ "$n" = 855 ]]; then break; fi
    sleep 45
done
[[ "$n" = 855 ]]
tools/gradctl/gradctl compute ssh --provider nebius tsel-exec-js6 -- 'cd ~/night; tar czf - slate/models' | tar xzf - -C "$night/remote"
OPENBLAS_NUM_THREADS=1 "$root/.venv/bin/python" "$code/slate_eval.py" "$root/data" "$night/remote/slate/models" "$night/slate-eval"
