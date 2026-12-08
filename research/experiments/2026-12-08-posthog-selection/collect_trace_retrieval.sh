#!/usr/bin/env bash
set -euo pipefail
code=research/experiments/2026-12-08-posthog-selection
root=.agents/runtime/tsel;data="$root/data";n="$data/night";t="$n/trace-retrieval";py="$root/.venv/bin/python"
export OPENBLAS_NUM_THREADS=1
remote=(tools/gradctl/gradctl compute ssh --provider nebius tsel-exec-js6 --)
end=$((SECONDS+2400))
until [[ -s "$t/ids.json" ]]; do (( SECONDS<end )) || exit 1;sleep 10;done
tar czf - -C "$code" trace_dense_score.py | "${remote[@]}" 'cd ~/night/cli/code && tar xzf -'
tar czf - -C "$t" ids.json corpus.sqlite | "${remote[@]}" 'mkdir -p ~/night/trace-retrieval && cd ~/night/trace-retrieval && tar xzf - && ln -sfn ../dense/models models'
"${remote[@]}" 'cd ~/night && bash -s' <<'REMOTE'
set -eu
export PYTHONPATH="$HOME/night/cli/python:$HOME/night/dense/python" OMP_NUM_THREADS=2 OPENBLAS_NUM_THREADS=1
pids=()
for i in 0 1 2 3; do
    CUDA_VISIBLE_DEVICES=$i timeout 2600 ~/allfiles/.venv/bin/python cli/code/dense_encode.py trace-retrieval nomic "$i" --documents-only > "trace-retrieval/encode-$i.log" 2>&1 & pids+=("$!")
done
for id in "${pids[@]}"; do wait "$id"; done
REMOTE
while (( $(date -u +%s)<$(date -u -d '2026-12-08 06:43Z' +%s) )); do
    "$py" "$code/trace_retrieval_inputs.py" "$data" "$t"
    cat "$t/changes.json" | "${remote[@]}" 'cd ~/night/trace-retrieval && cat > changes.tmp && mv changes.tmp changes.json'
    "${remote[@]}" 'cd ~/night && bash -s' <<'REMOTE'
set -eu
export PYTHONPATH="$HOME/night/cli/python:$HOME/night/dense/python" OMP_NUM_THREADS=2 OPENBLAS_NUM_THREADS=1
pids=()
for i in 0 1 2; do
    CUDA_VISIBLE_DEVICES=$i timeout 2200 ~/allfiles/.venv/bin/python cli/code/trace_dense_score.py trace-retrieval dense --partition "$i" >> "trace-retrieval/predict-$i.log" 2>&1 & pids+=("$!")
done
for id in "${pids[@]}"; do wait "$id"; done
REMOTE
    "${remote[@]}" 'cd ~/night/trace-retrieval && tar czf - dense-scores' | tar xzf - -C "$t"
    sleep 240
done
