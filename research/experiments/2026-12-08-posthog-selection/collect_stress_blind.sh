#!/usr/bin/env bash
# Keep the independent November stress test sealed, covering every enumerated inventory.
set -euo pipefail
code=research/experiments/2026-12-08-posthog-selection
root=.agents/runtime/tsel; n="$root/data/night"; s="$n/inverse-stress"
py="$root/.venv/bin/python"
export OPENBLAS_NUM_THREADS=1
remote=(tools/gradctl/gradctl compute ssh --provider nebius tsel-exec-js6 --)
while (( $(date -u +%s) < $(date -u -d '2026-12-08 06:43:00Z' +%s) )); do
    "${remote[@]}" 'cd ~/night && CUDA_VISIBLE_DEVICES=7 OPENBLAS_NUM_THREADS=1 OMP_NUM_THREADS=2 PYTHONPATH=$HOME/night/cli/python:$HOME/night/dense/python timeout 4200 ~/allfiles/.venv/bin/python -u cli/code/inverse_stress_predict.py ~/ph inverse-stress/qualified-states.jsonl inverse-stress cli/code cli/weights dense/models/nomic >> inverse-stress/predict.log 2>&1' || true
    "${remote[@]}" 'cd ~/night/inverse-stress && find inputs dependencies coverage changes portfolio-replay -type f \( -name "*.json.gz" -o -name "*.npz" -o -name "cases.json" -o -path "portfolio-replay/*.json" \) -print0 2>/dev/null | tar --null -T - -czf -' | tar xzf - -C "$s"
    if compgen -G "$s/inputs/*.json.gz" >/dev/null; then
        "$py" "$code/score_tree.py" "$s/inputs" "$s/dependencies" "$code/dependency_tree.txt" "$s/dependency_tree"
        for ref in astra-code; do
            "$py" "$code/coverage_reference.py" "$s/inputs" "$s/dependencies" "$s/coverage" "$s/$ref" "$s/coverage-astra"
            "$py" "$code/coverage_reference.py" "$s/inputs" "$s/dependencies" "$s/coverage" "$s/$ref" "$s/structural" --structural-only
        done
    fi
    sleep 45
done
