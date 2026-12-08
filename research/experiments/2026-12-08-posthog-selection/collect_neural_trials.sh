#!/usr/bin/env bash
# Evaluate complete branch-cross-fitted runs and export their full-fit adapter.
set -euo pipefail
code=research/experiments/2026-12-08-posthog-selection
root=.agents/runtime/tsel
data="$root/data"
night="$data/night"
py="$root/.venv/bin/python"
export OPENBLAS_NUM_THREADS=1
kind=${1:?temporal or path-gen}
family=${2:?model initialization}
case "$kind/$family" in
    temporal/plain|temporal/warmed)
        dataset="$night/temporal"
        raw="$dataset/night/raw/nomic"
        extra=()
        epochs=(2 7)
        expected=219
        ;;
    path-gen/replay|path-gen/warmed)
        dataset="$data"
        raw="$night/remote/path-gen/stock"
        extra=(--path-generation)
        epochs=(2 6)
        expected=285
        ;;
    *) exit 2;;
esac
runner=(tools/gradctl/gradctl compute ssh --provider nebius tsel-exec-js6 --)
results="$kind/$family"
until_time=$((SECONDS+9600))
while (( SECONDS < until_time )); do
    count=$("${runner[@]}" "cd ~/night && find $results -path '*/epoch-${epochs[1]}/*/*.npz' | wc -l")
    if [[ "$count" = "$expected" && -d "$dataset/night/graph-bag/retro-scores" ]]; then break; fi
    sleep 45
done
[[ "$count" = "$expected" ]]
mkdir -p "$night/remote"
"${runner[@]}" "cd ~/night && tar czf - $results" | tar xzf - -C "$night/remote"
if [[ "$kind" = path-gen ]]; then
    (
        flock -x 9
        if [[ $(find "$raw" -name '*.npz' 2>/dev/null | wc -l || true) != 285 ]]; then
            "${runner[@]}" 'cd ~/night && tar czf - path-gen/stock' | tar xzf - -C "$night/remote"
        fi
    ) 9>"$night/path-gen-stock.lock"
    [[ $(find "$raw" -name '*.npz' | wc -l) = 285 ]]
fi
"$py" "$code/dense_eval.py" "$dataset" "$kind-$family" "$night/remote/$results" "$dataset/night/eval-$kind-$family" \
    --epochs "${epochs[@]}" --raw-root "$raw" "${extra[@]}"
