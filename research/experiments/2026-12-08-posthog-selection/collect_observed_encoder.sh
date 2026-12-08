#!/usr/bin/env bash
set -euo pipefail
code=research/experiments/2026-12-08-posthog-selection
root=.agents/runtime/tsel;data="$root/data";n="$data/night";py="$root/.venv/bin/python"
dest=observed-encoder;family=inverse-initialized
export OPENBLAS_NUM_THREADS=1
remote=(tools/gradctl/gradctl compute ssh --provider nebius tsel-exec-js6 --)
tar czf - -C "$code" observed_encoder_corpus.py weak_dense_corpus.py dense_corpus.py query_tune.py run_observed_encoder.sh | "${remote[@]}" 'cd ~/night/cli/code && tar xzf -'
tar czf - -C "$n/reverse-fixes/stages/second" pairs | "${remote[@]}" 'mkdir -p ~/night/observed-encoder && cd ~/night/observed-encoder && tar xzf -'
"${remote[@]}" 'cd ~/night && bash cli/code/run_observed_encoder.sh > observed-encoder/training.log 2>&1'
for scope in full temporal; do
    d="$data";raw="$n/remote/dense/rank/nomic"
    if [[ "$scope" = temporal ]]; then d="$n/temporal";raw="$d/night/raw/nomic";fi
    "${remote[@]}" "cd ~/night && tar czf - $dest/$scope" | tar xzf - -C "$n/remote"
    "$py" "$code/dense_eval.py" "$d" "$family" "$n/remote/$dest/$scope" "$d/night/query-eval-$family" --epochs 2 7 --raw-root "$raw"
    "$py" "$code/portfolio.py" "$d" "$d/night/portfolio-$family" --encoder "$family"
done
