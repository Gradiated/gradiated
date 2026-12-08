#!/usr/bin/env bash
set -euo pipefail
code=research/experiments/2026-12-08-posthog-selection
root=.agents/runtime/tsel; data="$root/data"; n="$data/night"; py="$root/.venv/bin/python"
export OPENBLAS_NUM_THREADS=1
remote=(tools/gradctl/gradctl compute ssh --provider nebius tsel-exec-js6 --)
"$py" "$code/intent_query_corpus.py" "$root/ph-full" "$data" "$n/intent-query"
tar czf - -C "$code" run_intent_query.sh | "${remote[@]}" 'cd ~/night/cli/code && tar xzf -'
tar czf - -C "$n" intent-query | "${remote[@]}" 'cd ~/night && tar xzf -'
"${remote[@]}" 'bash ~/night/cli/code/run_intent_query.sh'
for tag in subject path-placebo; do
    for scope in temporal full; do
        d="$data"; raw="$n/remote/dense/rank/nomic"
        if [[ "$scope" == temporal ]]; then d="$n/temporal"; raw="$d/night/raw/nomic"; fi
        folder="intent-fits/$tag/$scope"; family="intent-$tag"
        "${remote[@]}" "cd ~/night && tar czf - $folder" | tar xzf - -C "$n/remote"
        "$py" "$code/dense_eval.py" "$d" "$family" "$n/remote/$folder" "$d/night/query-eval-$family" --epochs 2 7 --raw-root "$raw"
        "$py" "$code/portfolio.py" "$d" "$d/night/portfolio-$family" --encoder "$family"
    done
done
