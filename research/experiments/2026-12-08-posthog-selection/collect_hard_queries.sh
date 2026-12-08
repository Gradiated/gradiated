#!/usr/bin/env bash
set -euo pipefail
code=research/experiments/2026-12-08-posthog-selection;root=.agents/runtime/tsel
data="$root/data";n="$data/night";py="$root/.venv/bin/python"
export OPENBLAS_NUM_THREADS=1
r=(tools/gradctl/gradctl compute ssh --provider nebius tsel-exec-js6 --)
mkdir -p "$n/hard-queries"
for scope in temporal full; do
    d="$data";if [[ "$scope" = temporal ]]; then d="$n/temporal"; fi
    "$py" "$code/structural_negatives.py" "$d" "$n/hard-queries/$scope.json.gz"
done
tar czf - -C "$code" run_hard_queries.sh query_tune.py -C "$PWD/$n" hard-queries | "${r[@]}" 'cd ~/night && tar xzf -'
for kind in graph-negative failure-focused; do
    "${r[@]}" "cd ~/night && bash run_hard_queries.sh $kind"
    for scope in temporal full; do
        dir="hard-queries/$scope-$kind"
        if [[ "$scope" == temporal ]]; then d="$n/temporal";raw="$d/night/raw/nomic";else d="$data";raw="$n/remote/dense/rank/nomic";fi
        "${r[@]}" "cd ~/night && tar czf - $dir" | tar xzf - -C "$n/remote"
        "$py" "$code/dense_eval.py" "$d" "$kind" "$n/remote/$dir" "$d/night/query-eval-$kind" --epochs 2 7 --raw-root "$raw"
        "$py" "$code/portfolio.py" "$d" "$d/night/portfolio-$kind" --encoder "$kind"
    done
done
