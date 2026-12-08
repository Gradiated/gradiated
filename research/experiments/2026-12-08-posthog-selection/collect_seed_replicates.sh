#!/usr/bin/env bash
set -euo pipefail
code=research/experiments/2026-12-08-posthog-selection
night=.agents/runtime/tsel/data/night
if [[ ${1:-} == remote ]]; then
    cd "$HOME/night"
    export PYTHONPATH="$HOME/night/cli/code:$HOME/night/cli/python:$HOME/night/dense/python" OMP_NUM_THREADS=2 OPENBLAS_NUM_THREADS=1 HF_HUB_OFFLINE=1 TOKENIZERS_PARALLELISM=false
    mkdir -p seed-replicates
    # Keep the qualified trainer unchanged. Generate two copies with only its two seeds replaced.
    python3 - <<'PY'
from pathlib import Path
import hashlib
src = Path("cli/code/query_tune.py").read_bytes()
assert hashlib.sha256(src).hexdigest() == "2b6f67bca760883044a3efcfdc3cf22c08b1edae920ca15170bcfd512f25f3e5"
for init, order in ((463, 4127), (701, 5189)):
    code = src.decode()
    for before, after in (("torch.manual_seed(249)", f"torch.manual_seed({init})"),
                          ("rng=random.Random(3107)", f"rng=random.Random({order})")):
        assert code.count(before) == 1
        code = code.replace(before, after)
    Path(f"seed-replicates/train-{init}.py").write_text(code)
PY
    jobs=()
    gpu=0
    for scope in temporal full; do
        corpus=dense
        if [[ $scope == temporal ]]; then corpus=temporal/dense; fi
        for seed in 463 701; do
            CUDA_VISIBLE_DEVICES=$gpu timeout 900 "$HOME/allfiles/.venv/bin/python" "seed-replicates/train-$seed.py" "$corpus" weak-embed "seed-replicates/$scope/$seed" replay --part -1 --structural-negatives "hard-queries/$scope.json.gz" --failure-focused --diff-view edits > "seed-replicates/$scope-$seed.log" 2>&1 &
            jobs+=("$!")
            gpu=$((gpu+1))
        done
    done
    status=0
    for job in "${jobs[@]}"; do wait "$job" || status=1; done
    exit "$status"
fi
remote=(tools/gradctl/gradctl compute ssh --provider nebius tsel-exec-js6 --)
tar czf - -C "$code" collect_seed_replicates.sh | "${remote[@]}" 'cd ~/night/cli/code && tar xzf -'
"${remote[@]}" 'bash ~/night/cli/code/collect_seed_replicates.sh remote'
"${remote[@]}" 'cd ~/night && tar czf - seed-replicates' | tar xzf - -C "$night/remote"
