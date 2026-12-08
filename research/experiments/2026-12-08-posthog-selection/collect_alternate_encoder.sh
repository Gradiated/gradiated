#!/usr/bin/env bash
set -euo pipefail
code=research/experiments/2026-12-08-posthog-selection;root=.agents/runtime/tsel;data="$root/data";n="$data/night";py="$root/.venv/bin/python"
export OPENBLAS_NUM_THREADS=1
remote=(tools/gradctl/gradctl compute ssh --provider nebius tsel-exec-js6 --)
tar czf - -C "$code" dense_encode.py dense_rank.py query_tune.py alternate_embedding_data.py download_codet5.py run_alternate_encoder.sh |
    "${remote[@]}" 'cd ~/night/cli/code && tar xzf -'
for family in qwen codet5; do
    fit="alternate-encoders/$family"
    if ! "${remote[@]}" "cd ~/night && bash cli/code/run_alternate_encoder.sh $family"; then echo "$family training incomplete"; continue; fi
    for scope in temporal full; do
        d="$data"; if [[ "$scope" = temporal ]]; then d="$n/temporal";fi
        raw="$n/remote/$fit/$scope-raw"
        mkdir -p "$raw" "$n/remote/$fit"
        "${remote[@]}" "cd ~/night && tar czf - $fit/$scope" | tar xzf - -C "$n/remote"
        "${remote[@]}" "cd ~/night/$fit/$scope-data/rank/$family && tar hczf - raw" | tar xzf - -C "$raw"
        "$py" "$code/dense_eval.py" "$d" "$family-retrieval" "$n/remote/$fit/$scope" "$d/night/query-eval-$family-retrieval" --epochs 2 7 --raw-root "$raw"
        "$py" "$code/portfolio.py" "$d" "$d/night/portfolio-$family-retrieval" --encoder "$family-retrieval"
    done
    "${remote[@]}" "cd ~/night/dense/models/$family && cat snapshot.json" > "$n/remote/$fit/snapshot.json"
done
