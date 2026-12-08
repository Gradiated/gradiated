#!/usr/bin/env bash
set -euo pipefail
code=research/experiments/2026-12-08-posthog-selection;root=.agents/runtime/tsel;data="$root/data";n="$data/night"
end=$((SECONDS+2400))
until [[ -s "$n/remote/query-cap/temporal/dev/$(jq -r '.[0].sha' "$n/temporal/resume/qwen-ft/dev/cases.json").npz" && -s "$n/cap-fit-meta/full-folds.json" && -s "$n/cap-fit-meta/temporal-folds.json" ]]; do
    (( SECONDS<end )) || exit 1;sleep 20
done
# The tar stream can make the first file visible before the remainder.
while (( $(find "$n/remote/query-cap" -name '*.npz' | wc -l)<472 ));do
    (( SECONDS<end )) || exit 1;sleep 10
done
OPENBLAS_NUM_THREADS=1 "$root/.venv/bin/python" "$code/query_cap_report.py" "$data" "$n/query-cap-results.json"
cap=$(jq -er '.full.selected_cap' "$n/query-cap-results.json")
if [[ "$cap" = all ]];then exit 0;fi
remote=(tools/gradctl/gradctl compute ssh --provider nebius tsel-exec-js6 --)
tar czf - -C "$code" cpu_query_benchmark.py | "${remote[@]}" 'cd ~/night/cli/code && tar xzf -'
"${remote[@]}" "cd ~/night && mkdir -p query-cap/timing && CUDA_VISIBLE_DEVICES='' PYTHONPATH=\$HOME/night/cli/python:\$HOME/night/dense/python OPENBLAS_NUM_THREADS=1 OMP_NUM_THREADS=4 TOKENIZERS_PARALLELISM=false HF_HUB_OFFLINE=1 timeout 1800 ~/allfiles/.venv/bin/python cli/code/cpu_query_benchmark.py dense cli/weights/remote/query-adapters/failure-focused/fold--1/adapter-7 query-cap/timing --precision fp32 --core-offset 76 --query-cap $cap --repeats-only > query-cap/timing.log 2>&1"
"${remote[@]}" 'cd ~/night && tar czf - query-cap/timing/timings.json' | tar xzf - -C "$n/remote"
