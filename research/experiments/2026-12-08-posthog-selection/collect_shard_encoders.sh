#!/usr/bin/env bash
set -euo pipefail
code=research/experiments/2026-12-08-posthog-selection
root=.agents/runtime/tsel;data="$root/data";n="$data/night";py="$root/.venv/bin/python"
export OPENBLAS_NUM_THREADS=1
remote=(tools/gradctl/gradctl compute ssh --provider nebius tsel-exec-js6 --)
end=$((SECONDS+1300))
until [[ -s "$n/shard-encoder-input/labels.json" ]]; do (( SECONDS<end )) || exit 1;sleep 10;done
tar czf - -C "$code" shard_query_pretrain.py pack_shard_queries.py run_shard_encoder.sh query_tune.py | "${remote[@]}" 'cd ~/night/cli/code && tar xzf -'
tar czf - -C "$n" shard-encoder-input | "${remote[@]}" 'cd ~/night && tar xzf -'
tar czf - -C "$n/weak-shards" dependencies | "${remote[@]}" 'cd ~/night/shard-encoder-input && tar xzf -'
for family in shard-warm archive-shard-warm; do
    if [[ "$family" = archive-shard-warm ]]; then
        end=$((SECONDS+5100))
        until [[ -s "$n/archived-shards/reconstruction.json" && -d "$n/archived-shards/dependencies" ]]; do (( SECONDS<end )) || exit 1;sleep 30;done
    fi
    "${remote[@]}" "cd ~/night && bash cli/code/run_shard_encoder.sh $family"
    for scope in temporal full; do
        dir="shard-encoder/$family/$scope"
        if [[ "$scope" = temporal ]]; then d="$n/temporal";raw="$d/night/raw/nomic";else d="$data";raw="$n/remote/dense/rank/nomic";fi
        "${remote[@]}" "cd ~/night && tar czf - $dir" | tar xzf - -C "$n/remote"
        "$py" "$code/dense_eval.py" "$d" "$family" "$n/remote/$dir" "$d/night/query-eval-$family" --epochs 2 7 --raw-root "$raw"
        "$py" "$code/portfolio.py" "$d" "$d/night/portfolio-$family" --encoder "$family"
    done
done
