#!/usr/bin/env bash
set -euo pipefail
code=research/experiments/2026-12-08-posthog-selection
root=.agents/runtime/tsel
data="$root/data"
night="$data/night"
py="$root/.venv/bin/python"
variant=${1:?may or all}
case "$variant" in may) names=(may31);; all) names=(may31 jun30 jul31 aug31);; *) exit 2;; esac
out="$night/mutation-transfer-$variant"
mkdir -p "$out"
end=$((SECONDS+10800))
for name in "${names[@]}"; do
    while (( SECONDS < end )); do
        if tools/gradctl/gradctl compute ssh --provider nebius tsel-exec-js6 -- "cd ~/night; grep -q '^completed' mutation-$name.log"; then break; fi
        sleep 45
    done
    # Positive and non-detection labels here come only from pre-September synthetic training.
    tools/gradctl/gradctl compute ssh --provider nebius tsel-exec-js6 -- "cd ~/night; tar czf - mutations/$name/*.json" | tar xzf - -C "$out"
done
until [[ -s "$night/line-final/capture.json" ]]; do
    if (( SECONDS > end )); then exit 2; fi
    sleep 30
done
args=("$root/ph-full" "$night/line-final/line-coverage" "$night/line-final/snapshots.json")
export OPENBLAS_NUM_THREADS=1
"$py" "$code/mutation_transfer.py" "${args[@]}" fit "$out/mutations" "$out/model.json" "${names[@]}"
for src in "$night/mining" "$data/resume/qwen-ft/dev" "$data/resume/allfiles"; do
    timeout 5400 "$py" "$code/mutation_transfer.py" "${args[@]}" features "$src" "$out/model.json" "$out/features"
done
timeout 5400 "$py" "$code/graph_bagging.py" "$data" "$night/bag-mutation-$variant" --advanced "$out/features"
