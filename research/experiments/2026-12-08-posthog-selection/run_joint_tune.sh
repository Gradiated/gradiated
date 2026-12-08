#!/usr/bin/env bash
set -euo pipefail
export OMP_NUM_THREADS=2 TOKENIZERS_PARALLELISM=false HF_HUB_OFFLINE=1 PYTHONPATH=$HOME/night/dense/python
py=$HOME/allfiles/.venv/bin/python
mkdir -p joint
"$py" joint_doc_tokens.py dense joint/tokens.sqlite > joint/tokens.log 2>&1
for split in full temporal; do
    jobs=()
    for kind in replay warmed; do
        offset=0;args=()
        if [[ "$kind" = warmed ]]; then offset=4;args=(--init query-adapters/pretrain/adapter-3); fi
        for i in 0 1 2 3; do
            part=$i;if [[ "$i" = 3 ]]; then part=-1; fi
            target="joint/$split-$kind/fold-$part";mkdir -p "$target"
            CUDA_VISIBLE_DEVICES=$((offset+i)) timeout 8400 "$py" joint_tune.py dense joint/tokens.sqlite "joint/$split.json" "$target" --part "$part" "${args[@]}" > "$target/run.log" 2>&1 &
            jobs+=("$!")
        done
    done
    for job in "${jobs[@]}"; do wait "$job"; done
done
