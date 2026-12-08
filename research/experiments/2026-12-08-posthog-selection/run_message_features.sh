#!/usr/bin/env bash
set -euo pipefail
code=research/experiments/2026-12-08-posthog-selection
root=.agents/runtime/tsel
data="$root/data"
night="$data/night"
py="$root/.venv/bin/python"
export OPENBLAS_NUM_THREADS=1 OMP_NUM_THREADS=2
for stage in train dev retro; do
    case "$stage" in
      train) src="$night/mining";;
      dev) src="$data/resume/qwen-ft/dev";;
      retro) src="$data/resume/allfiles";;
    esac
    "$py" "$code/message_features.py" "$root/ph-full" "$night/dense" "$src/cases.json" "$stage" "$night/message-cache.sqlite" "$night/message-features"
done
for name in source messages; do
    "$py" "$code/graph_bagging.py" "$data" "$night/bag-$name" --advanced "$night/message-features/$name"
done
