#!/usr/bin/env bash
# Apply one full-fit adapter to every blind PR with indexed test documents.
set -euo pipefail
code=research/experiments/2026-12-08-posthog-selection
root=.agents/runtime/tsel
night="$root/data/night"
kind=${1:?replay-only or initialized}
case "$kind" in replay-only|initialized|graph-negative|failure-focused|large-warm);; *) exit 2;; esac
end=$((SECONDS+8100))
until [[ -s "$night/query-eval-$kind/metrics.json" ]] || (( SECONDS > end )); do sleep 25; done
epoch=$(jq -er '.selected[0]' "$night/query-eval-$kind/decision.json")
[[ "$epoch" = 2 || "$epoch" = 7 ]]
args="dense weak-embed query-adapters/$kind predict --init query-adapters/$kind/fold--1/adapter-$epoch --part -1"
tools/gradctl/gradctl compute ssh --provider nebius tsel-exec-js6 -- "cd ~/night; export PYTHONPATH=\$HOME/night/dense/python; CUDA_VISIBLE_DEVICES=2 timeout 2400 \$HOME/allfiles/.venv/bin/python query_tune.py $args"
tools/gradctl/gradctl compute ssh --provider nebius tsel-exec-js6 -- "cd ~/night; tar czf - query-adapters/$kind/fold--1/epoch-$epoch/fresh" | tar xzf - -C "$night/remote"
OPENBLAS_NUM_THREADS=1 "$root/.venv/bin/python" "$code/score_dense.py" "$night/dense" "$night/query-eval-$kind/decision.json" "$night/remote/query-adapters/$kind" "$night/fresh-v2/graph-bag" "$night/fresh-v2/nomic-$kind"
