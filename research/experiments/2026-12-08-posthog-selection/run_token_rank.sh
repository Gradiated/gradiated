#!/usr/bin/env bash
set -euo pipefail
export OMP_NUM_THREADS=2
py=$HOME/allfiles/.venv/bin/python
end=$((SECONDS+5200))
while [[ $(find token-index/train token-index/dev token-index/retro -name '*.npz' 2>/dev/null | wc -l || true) -lt 285 ]]; do
    if (( SECONDS>end )); then exit 2; fi
    sleep 25
done
jobs=()
for split in full temporal; do
    offset=0;if [[ "$split" = temporal ]]; then offset=4; fi
    out="token-rank/$split";mkdir -p "$out"
    for i in 0 1 2 3; do
        part=$i;if [[ "$i" = 3 ]]; then part=-1; fi
        CUDA_VISIBLE_DEVICES=$((offset+i)) timeout 6100 "$py" token_rank.py dense token-index "joint/$split.json" "$out" --fold "$part" > "$out/fold-$part.log" 2>&1 &
        jobs+=("$!")
    done
done
for job in "${jobs[@]}"; do wait "$job"; done
