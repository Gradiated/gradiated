#!/usr/bin/env bash
# Fit an archive-initialized query model from a previously verified stage and reconstruct both evaluation horizons.
set -euo pipefail
code=research/experiments/2026-12-08-posthog-selection;root=.agents/runtime/tsel;data="$root/data";n="$data/night";py="$root/.venv/bin/python"
export OPENBLAS_NUM_THREADS=1
stage=${1:?stage with verified pairs};name=${2:?model label}
case "$name" in rebuilt-ci|extended-ci|quill-ci) ;; *) exit 2;; esac
fit="$name-encoder"
remote=(tools/gradctl/gradctl compute ssh --provider nebius tsel-exec-js6 --)
tar czf - -C "$code" verified_observation_pretrain.py train_verified_observations.sh | "${remote[@]}" 'cd ~/night/cli/code && tar xzf -'
tar czf - -C "$stage" pairs | "${remote[@]}" "mkdir -p ~/night/$fit && cd ~/night/$fit && tar xzf -"
"${remote[@]}" "cd ~/night && bash cli/code/train_verified_observations.sh $fit"
for scope in temporal full; do
    raw="$n/remote/dense/rank/nomic";d="$data"
    if [[ "$scope" = temporal ]];then raw="$n/temporal/night/raw/nomic";d="$n/temporal";fi
    "${remote[@]}" "cd ~/night && tar czf - $fit/$scope $fit/counts.json" | tar xzf - -C "$n/remote"
    "$py" "$code/dense_eval.py" "$d" "$name" "$n/remote/$fit/$scope" "$d/night/query-eval-$name" --epochs 2 7 --raw-root "$raw"
    "$py" "$code/portfolio.py" "$d" "$d/night/portfolio-$name" --encoder "$name"
done
