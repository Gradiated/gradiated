#!/usr/bin/env bash
set -euo pipefail
code=research/experiments/2026-12-08-posthog-selection;root=.agents/runtime/tsel;data="$root/data";n="$data/night";py="$root/.venv/bin/python"
export OPENBLAS_NUM_THREADS=1
remote=(tools/gradctl/gradctl compute ssh --provider nebius tsel-exec-js6 --)
base="$n/archived-rebuilt"; mkdir -p "$base"
for at in 05:25 06:12 06:39; do
    target=$(date -u -d "2026-12-08 ${at}Z" +%s)
    while (( $(date +%s)<target ));do sleep 30;done
    "${remote[@]}" 'cd ~/night/archived-shards && tar czf - assertion-results' | tar xzf - -C "$n/archived-shards"
    "${remote[@]}" 'cd ~/night/archived-rebuilt && tar czf - results' | tar xzf - -C "$base"
    stage="$base/${at/:/}"
    python3 "$code/merge_archive_recovery.py" "$n/archived-shards" "$base/results" "$stage/archive"
    "$py" "$code/archived_assertion_features.py" "$stage/archive" "$stage"
    if [[ "$at" != 06:39 && $(jq '.recovered_positive // 0' "$stage/archive/recovery.json") -gt 0 ]] && (( $(find "$stage/pairs" -name '*.npz' | wc -l)>=5 ));then
        if [[ ! -s "$base/encoder-stage" ]];then
            echo "$stage" > "$base/encoder-stage"
            bash "$code/fit_observed_archive.sh" "$stage" rebuilt-ci > "$base/encoder.log" 2>&1 &
        fi
    fi
    if [[ "$at" != 06:39 ]];then
        for h in temporal full;do
            d="$data";if [[ "$h" = temporal ]];then d="$n/temporal";fi
            timeout 1200 "$py" "$code/graph_bagging.py" "$d" "$stage/$h" --extra-source archived-ci --extra-pairs "$stage/pairs" --extra-weight .25 > "$stage/$h.log" 2>&1 &
        done
    fi
done
wait
