#!/usr/bin/env bash
# Incrementally index previously unseen public test blobs then apply the frozen projections.
set -euo pipefail
code=research/experiments/2026-12-08-posthog-selection
root=.agents/runtime/tsel
data="$root/data"
night="$data/night"
py="$root/.venv/bin/python"
export OPENBLAS_NUM_THREADS=1
exec 8>"$night/dense/fresh-collect.lock"
flock -n 8 || exit 0
"$py" "$code/dense_corpus.py" "$root/ph-full" "$data" "$night/dense" --fresh "$night/fresh-v2"
# Pin a SQLite snapshot before shipping; independent weak-label experiments use another database.
tar -C "$night" -czf - dense/corpus.sqlite dense/fresh | tools/gradctl/gradctl compute ssh --provider nebius tsel-exec-js6 -- 'cd ~/night; tar xzf -'
tools/gradctl/gradctl compute ssh --provider nebius tsel-exec-js6 -- 'set -e; cd ~/night; export PYTHONPATH=$HOME/night/dense/python; timeout 4200 bash run_dense_index.sh; set -e; CUDA_VISIBLE_DEVICES=0 $HOME/allfiles/.venv/bin/python dense_rank.py dense qwen predict -1 & first=$!; CUDA_VISIBLE_DEVICES=4 $HOME/allfiles/.venv/bin/python dense_rank.py dense nomic predict -1 & second=$!; wait "$first"; wait "$second"'
for family in qwen nomic; do
    tools/gradctl/gradctl compute ssh --provider nebius tsel-exec-js6 -- "cd ~/night; tar czf - dense/rank/$family/fold--1/epoch-{4,16}/fresh" | tar xzf - -C "$night/remote"
    "$py" "$code/score_dense.py" "$night/dense" "$night/dense-eval-$family/decision.json" "$night/remote/dense/rank/$family" "$night/fresh-v2/graph-bag" "$night/fresh-v2/dense-$family"
done
