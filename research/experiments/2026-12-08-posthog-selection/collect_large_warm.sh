#!/usr/bin/env bash
set -euo pipefail
code=research/experiments/2026-12-08-posthog-selection;root=.agents/runtime/tsel
data="$root/data";n="$data/night";py="$root/.venv/bin/python"
export OPENBLAS_NUM_THREADS=1
d="$n/weak-large"
remote=(tools/gradctl/gradctl compute ssh --provider nebius tsel-exec-js6 --)
# Keep the auxiliary corpus independent of both inverse-fix panels.
timeout 5400 "$py" "$code/weak_dense_corpus.py" "$root/posthog" "$n" "$d" --object-source "$root/ph-full" --all-before-june \
    --exclude-frame "$n/inverse-stress/states.jsonl" --exclude-frame "$n/reverse-fixes/states.jsonl"
tar czf - -C "$code" run_large_warm.sh -C "$PWD/$n" weak-large/docs.sqlite weak-large/corpus | "${remote[@]}" 'cd ~/night && tar xzf -'
"${remote[@]}" 'cd ~/night && bash run_large_warm.sh'
for scope in temporal full; do
    if [[ "$scope" == temporal ]]; then d="$n/temporal";raw="$d/night/raw/nomic";else d="$data";raw="$n/remote/dense/rank/nomic";fi
    "${remote[@]}" "cd ~/night && tar czf - weak-large/$scope" | tar xzf - -C "$n/remote"
    "$py" "$code/dense_eval.py" "$d" large-warm "$n/remote/weak-large/$scope" "$d/night/query-eval-large-warm" --epochs 2 7 --raw-root "$raw"
    "$py" "$code/portfolio.py" "$d" "$d/night/portfolio-large-warm" --encoder large-warm
done
