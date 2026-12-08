#!/usr/bin/env bash
set -euo pipefail
code=research/experiments/2026-12-08-posthog-selection
root=.agents/runtime/tsel
data="$root/data"
night="$data/night"
py="$root/.venv/bin/python"
export OPENBLAS_NUM_THREADS=1
variant=${1:-module}
case "$variant" in
    module) line=();;
    lines) line=(--lines "$night/line-features");;
    *) exit 2;;
esac
end=$((SECONDS+8100))
while (( SECONDS < end )); do
    n=$(find "$night/coverage-features" -name '*.npz' 2>/dev/null | wc -l) || true
    if [[ "$variant" = lines ]]; then n=$(find "$night/line-features" -name '*.npz' 2>/dev/null | wc -l) || true; fi
    if [[ "$n" -ge 285 ]]; then break; fi
    sleep 30
done
[[ "$n" -ge 285 ]]
for stage in dev retro; do
    if [[ "$stage" = retro ]]; then source="$data/resume/allfiles"; ref="$night/astra-code-nov"; else source="$data/resume/qwen-ft/dev"; ref="$night/astra-code-dev"; fi
    for use in astra structural; do
        mode=()
        if [[ "$use" = structural ]]; then mode=(--structural-only); fi
        "$py" "$code/coverage_reference.py" "$source/inputs" "$night/dependencies" "$night/coverage-features" "$ref" "$night/ref-$variant-$use-$stage" "${line[@]}" "${mode[@]}"
    done
    "$py" "$code/compare.py" "$source/cases.json" "$night/ref-$variant-$stage.json" "astra_graph=$night/astra-graph-fusion-$stage" "astra_coverage=$night/ref-$variant-astra-$stage" "structural_coverage=$night/ref-$variant-structural-$stage"
done
