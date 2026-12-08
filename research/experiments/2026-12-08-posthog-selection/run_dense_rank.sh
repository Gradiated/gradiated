#!/usr/bin/env bash
set -euo pipefail
export OMP_NUM_THREADS=2
py="$HOME/allfiles/.venv/bin/python"
family="${1:?family}"
offset=0
if [[ "$family" = nomic ]]; then offset=4; fi
end=$((SECONDS+5400))
while (( SECONDS < end )); do
    n=$(find "dense/encoded/$family" -name 'timing-*.json' 2>/dev/null | wc -l) || true
    if [[ "$n" -ge 4 ]]; then break; fi
    sleep 12
done
[[ "$n" -ge 4 ]]
for mode in raw fit; do
    pids=()
    for part in 0 1 2 3; do
        ident="$part"
        if [[ "$mode" = fit && "$part" = 3 ]]; then ident=-1; fi
        CUDA_VISIBLE_DEVICES=$((offset+part)) "$py" dense_rank.py dense "$family" "$mode" "$ident" > "dense/rank-$family-$mode-$ident.log" 2>&1 &
        pids+=("$!")
    done
    status=0
    for pid in "${pids[@]}"; do wait "$pid" || status=1; done
    [[ "$status" = 0 ]]
done
