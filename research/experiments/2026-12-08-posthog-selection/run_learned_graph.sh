#!/usr/bin/env bash
set -euo pipefail
export OMP_NUM_THREADS=2
py="$HOME/allfiles/.venv/bin/python"
for split in full temporal; do
    jobs=()
    for form in fixed learned; do
        offset=0
        if [[ "$form" = learned ]]; then offset=4; fi
        for i in 0 1 2 3; do
            part=$i
            if [[ "$i" = 3 ]]; then part=-1; fi
            out="trainable-graph/$split/$form/$part"
            mkdir -p "$out"
            CUDA_VISIBLE_DEVICES=$((offset+i)) timeout 6500 "$py" learned_graph.py trainable-graphs "trainable-graph/$split.json" "$out" --form "$form" --fold "$part" > "$out/run.log" 2>&1 &
            jobs+=("$!")
        done
    done
    for job in "${jobs[@]}"; do wait "$job"; done
done
