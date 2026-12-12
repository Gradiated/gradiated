#!/usr/bin/env bash
set -euo pipefail
code=research/experiments/2026-12-08-posthog-selection
root=.agents/runtime/tsel
night="$root/data/night"
family="${1:?pass qwen or nomic}"
[[ "$family" = qwen || "$family" = nomic ]]
end=$((SECONDS+10800))
while (( SECONDS < end )); do
    n=$(tools/gradctl/gradctl compute ssh --provider nebius tsel-exec-js6 -- "cd ~/night; find dense/rank/$family -path '*/epoch-16/*/*.npz' 2>/dev/null | wc -l")
    if [[ "$n" = 285 ]]; then break; fi
    sleep 30
done
[[ "$n" = 285 ]]
tools/gradctl/gradctl compute ssh --provider nebius tsel-exec-js6 -- "cd ~/night; tar czf - dense/rank/$family dense/models/$family/snapshot.json dense/encoded/$family/timing-*.json" | tar xzf - -C "$night/remote"
OPENBLAS_NUM_THREADS=1 "$root/.venv/bin/python" "$code/dense_eval.py" "$root/data" "$family" "$night/remote/dense/rank/$family" "$night/dense-eval-$family"
