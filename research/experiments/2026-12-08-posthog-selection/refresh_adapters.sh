#!/usr/bin/env bash
# Stage fitted full-horizon query adapters, then make reproducible independent blind predictions.
set -euo pipefail
code=research/experiments/2026-12-08-posthog-selection;root=.agents/runtime/tsel
data="$root/data";n="$data/night";f="$n/fresh-v2";py="$root/.venv/bin/python"
export OPENBLAS_NUM_THREADS=1
kind=${1:?kind required}
case "$kind" in graph-negative|failure-focused) source="hard-queries/full-$kind";;
    large-warm) source=weak-large/full;; *) exit 2;; esac
r=(tools/gradctl/gradctl compute ssh --provider nebius tsel-exec-js6 --)
until [[ -s "$n/portfolio-$kind/metrics.json" ]]; do sleep 15; done
epoch=$(jq -er '.selected[0]' "$n/query-eval-$kind/decision.json")
[[ "$epoch" = 2 || "$epoch" = 7 ]]
# A real directory keeps archive paths identical for training, reproduction and inference.
dest="remote/query-adapters/$kind/fold--1/adapter-$epoch"
mkdir -p "$n/$dest"
cp "$n/remote/$source/fold--1/adapter-$epoch"/adapter_{config.json,model.safetensors} "$n/$dest/"
"${r[@]}" "cd ~/night && mkdir -p query-adapters/$kind/fold--1 && cp -a $source/fold--1/adapter-$epoch query-adapters/$kind/fold--1/"
tar czf - -C "$code" select_tests.py portfolio.py | "${r[@]}" 'cd ~/night/cli/code && tar xzf -'
tar czf - -C "$n" "$dest" "query-eval-$kind/decision.json" "portfolio-$kind/decision.json" | "${r[@]}" 'cd ~/night/cli/weights && tar xzf -'
while (( $(date -u +%s) < $(date -u -d '2026-12-08 06:43:00Z' +%s) )); do
    count=$(find "$n/dense/fresh" -name '*.json.gz' | wc -l)
    ready=$(find "$f/nomic-$kind" -name '*.json' 2>/dev/null | wc -l || true)
    if (( count>ready )); then
        ( flock -s 9; bash "$code/collect_query_fresh.sh" "$kind" ) 9>"$n/dense-refresh.lock"
    fi
    "$py" "$code/portfolio.py" "$data" "$f/portfolio-$kind" --encoder "$kind" --fresh "$f" --decision "$n/portfolio-$kind/decision.json"
    sleep 80
done
