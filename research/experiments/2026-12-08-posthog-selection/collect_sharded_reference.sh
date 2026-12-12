#!/usr/bin/env bash
# Apply already-fixed structural evidence separately to the all-file Astra control.
set -euo pipefail
code=research/experiments/2026-12-08-posthog-selection
root=.agents/runtime/tsel
data="$root/data";n="$data/night"
py="$root/.venv/bin/python"
export OPENBLAS_NUM_THREADS=1
end=$((SECONDS+12700))
for phase in dev retro; do
    case "$phase" in dev) input="$data/resume/qwen-ft/dev"; expected=16;; retro) input="$data/resume/allfiles";expected=66;; esac
    while (( SECONDS<end )); do
        source="$n/astra-shard-$phase"
        "$py" "$code/astra_graph.py" "$input/inputs" "$n/dependencies" "$source" "$n/astra-shard-graph-$phase" --fuse-only
        "$py" "$code/coverage_reference.py" "$input/inputs" "$n/dependencies" "$n/coverage-features" "$source" "$n/astra-shard-module-$phase"
        "$py" "$code/coverage_reference.py" "$input/inputs" "$n/dependencies" "$n/coverage-features" "$source" "$n/astra-shard-lines-$phase" --lines "$n/line-features"
        if [[ $(find "$n/astra-shard-lines-$phase" -name '*.json' | wc -l) = "$expected" ]]; then
            "$py" "$code/compare.py" "$input/cases.json" "$n/shard-references-$phase.json" \
                "astra_all_file=$source" "astra_all_file_graph=$n/astra-shard-graph-$phase" \
                "astra_all_file_module=$n/astra-shard-module-$phase" "astra_all_file_lines=$n/astra-shard-lines-$phase"
            break
        fi
        sleep 60
    done
done
