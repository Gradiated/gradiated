#!/usr/bin/env bash
set -euo pipefail
code=research/experiments/2026-12-08-posthog-selection
root=.agents/runtime/tsel
data="$root/data";n="$data/night"
py="$root/.venv/bin/python"
export OPENBLAS_NUM_THREADS=1
split=${1:?full or temporal}
kind=${2:?replay or warmed}
case "$kind" in replay|warmed);; *) exit 2;; esac
case "$split" in
    full) dataset="$data";raw="$n/remote/dense/rank/nomic";total=285;;
    temporal) dataset="$n/temporal";raw="$dataset/night/raw/nomic";total=219;;
    *) exit 2;;
esac
remote=(tools/gradctl/gradctl compute ssh --provider nebius tsel-exec-js6 --)
jobs="joint/$split-$kind"
end=$((SECONDS+13000))
while (( SECONDS<end )); do
    count=$("${remote[@]}" "cd ~/night && find $jobs -name completed.json 2>/dev/null | wc -l")
    if [[ "$count" = 4 ]]; then break; fi
    sleep 45
done
[[ "$count" = 4 ]]
"${remote[@]}" "cd ~/night && tar czf - $jobs" | tar xzf - -C "$n/remote"
[[ $(find "$n/remote/$jobs" -path '*/epoch-6/*/*.npz' | wc -l) = "$total" ]]
"$py" "$code/dense_eval.py" "$dataset" "joint-$kind" "$n/remote/$jobs" "$dataset/night/eval-joint-$kind" --epochs 2 6 --raw-root "$raw"
