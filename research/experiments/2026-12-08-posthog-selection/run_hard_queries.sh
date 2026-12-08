#!/usr/bin/env bash
# Launch eight independent full or temporal replay adapter fits on the existing spot machine.
set -euo pipefail
export PYTHONPATH="$HOME/night/dense/python"
export OMP_NUM_THREADS=2 TOKENIZERS_PARALLELISM=false HF_HUB_OFFLINE=1
py="$HOME/allfiles/.venv/bin/python"
variant=${1:?graph-negative or failure-focused}
neg_dir=hard-queries
case "$variant" in diff-edits|diff-sides) flags=(--failure-focused --diff-view "${variant#diff-}");; distill-qwen|distill-nomic) flags=(--distill-weight .3); neg_dir="teacher-${variant#distill-}";; passage-guided) flags=(--failure-focused --passage-sampling guided);; passage-hard-negative) flags=(--failure-focused --passage-sampling hard-negative);; distill-30) flags=(--distill-weight .3); neg_dir=teacher-queries;; distill-70) flags=(--distill-weight .7); neg_dir=teacher-queries;; graph-negative) flags=();; failure-focused) flags=(--failure-focused);; *) exit 2;; esac
jobs=()
for scope in full temporal; do
    if [[ "$scope" == full ]]; then corpus=dense; offset=0; else corpus=temporal/dense; offset=4; fi
    dir="hard-queries/$scope-$variant";mkdir -p "$dir"
    for i in 0 1 2 3; do
        part="$i";if [[ "$i" = 3 ]]; then part=-1; fi
        if [[ -s "$dir/fold-$part/completed.json" ]]; then continue; fi
        CUDA_VISIBLE_DEVICES=$((offset+i)) timeout 2700 "$py" query_tune.py "$corpus" weak-embed "$dir" replay \
            --part "$part" --structural-negatives "$neg_dir/$scope.json.gz" "${flags[@]}" > "$dir/fold-$part.log" 2>&1 &
        jobs+=("$!")
    done
done
status=0
for id in "${jobs[@]}"; do wait "$id" || status=1; done
exit "$status"
