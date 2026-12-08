#!/usr/bin/env bash
# Apply the retrospective Astra protocol using one hosted model's own rankings throughout.
set -euo pipefail
code=$(cd "$(dirname "$0")" && pwd)
model=${1:?pass gpt-6-luna or gpt-6.1-terra}
case "$model" in gpt-6-luna|gpt-6.1-terra) ;; *) echo "Unsupported reference model: $model" >&2; exit 2 ;; esac
data=${2:-.agents/runtime/tsel/data}
python=${PYTHON:-.agents/runtime/tsel/.venv/bin/python}
night="$data/night"
out="$night/zero-shot-cheap/$model"
inputs="$data/resume/allfiles/inputs"
export TSEL_GATE_STATE="$out/transport" OPENBLAS_NUM_THREADS=1
: "${TSEL_GATEWAY:?set the authorized gateway base URL}"
: "${INTERNAL_AI_GATEWAY_API_KEY:?gateway credential required}"
run_stage() {
    local target=$1
    shift
    for attempt in 1 2 3; do
        "$python" "$code/run_astra.py" "$@" --model "$model" --workers "${TSEL_GATE_SLOTS:-4}"
        if [[ $(find "$target" -maxdepth 1 -name '*.json' | wc -l) -eq 66 ]]; then
            return
        fi
    done
    echo "$target has incomplete predictions" >&2
    return 1
}
run_stage "$out/paths" "$code/astra_baseline.py" "$inputs" "$out/paths"
"$python" "$code/coverage_reference.py" "$inputs" "$night/dependencies" \
    "$night/coverage-features" "$out/paths" "$out/paths-fusion"
run_stage "$out/sharded" "$code/astra_sharded.py" "$inputs" "$out/paths" "$out/sharded"
"$python" "$code/coverage_reference.py" "$inputs" "$night/dependencies" \
    "$night/coverage-features" "$out/sharded" "$out/fusion"
[[ $(find "$out/fusion" -maxdepth 1 -name '*.json' | wc -l) -eq 66 ]]
