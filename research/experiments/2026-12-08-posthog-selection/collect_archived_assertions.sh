#!/usr/bin/env bash
set -euo pipefail
code=research/experiments/2026-12-08-posthog-selection
root=.agents/runtime/tsel
data="$root/data"; night="$data/night"; archive="$night/archived-shards"
py="$root/.venv/bin/python"
export OPENBLAS_NUM_THREADS=1
remote=(tools/gradctl/gradctl compute ssh --provider nebius tsel-exec-js6 --)
for at in 04:35 05:15 06:25; do
    deadline=$(date -u -d "2026-12-08 ${at}Z" +%s)
    while (( $(date +%s)<deadline )); do sleep 30; done
    "${remote[@]}" 'cd ~/night/archived-shards && tar czf - assertion-results' | tar xzf - -C "$archive"
    stage="$night/archived-observations/stages/${at/:/}"
    if [[ ! -s "$stage/audit.json" ]]; then "$py" "$code/archived_assertion_features.py" "$archive" "$stage"; fi
    if ! compgen -G "$stage/pairs/*.npz" >/dev/null; then continue; fi
    for target in temporal full; do
        if [[ "$target" == temporal ]]; then d="$night/temporal"; else d="$data"; fi
        if [[ ! -s "$stage/$target/metrics.json" ]]; then
            timeout 1500 "$py" "$code/graph_bagging.py" "$d" "$stage/$target" --extra-source archived-ci --extra-pairs "$stage/pairs" --extra-weight .25 > "$stage/$target.log" 2>&1 &
        fi
    done
    wait
done
