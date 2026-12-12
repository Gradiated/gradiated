#!/usr/bin/env bash
# Run from the isolated campaign VM after transferring query_tune.py and dense_rank.py.
set -euo pipefail
export PYTHONPATH="$HOME/night/dense/python"
export OMP_NUM_THREADS=2 TOKENIZERS_PARALLELISM=false HF_HUB_OFFLINE=1
py="$HOME/allfiles/.venv/bin/python"
kind=${1:?replay-only, weak, or initialized}
case "$kind" in
    weak) exec env CUDA_VISIBLE_DEVICES=4 timeout 5400 "$py" query_tune.py dense weak-embed query-adapters/pretrain weak;;
    replay-only) offset=0; init=();;
    initialized) offset=4; init=(--init query-adapters/pretrain/adapter-3);;
    *) exit 2;;
esac
mkdir -p "query-adapters/$kind"
jobs=()
for i in 0 1 2 3; do
    part="$i"
    if [[ "$i" = 3 ]]; then part=-1; fi
    CUDA_VISIBLE_DEVICES=$((offset+i)) timeout 5400 "$py" query_tune.py dense weak-embed "query-adapters/$kind" replay --part "$part" "${init[@]}" > "query-adapters/$kind/fold-$part.log" 2>&1 &
    jobs+=("$!")
done
status=0
for id in "${jobs[@]}"; do wait "$id" || status=1; done
exit "$status"
