#!/usr/bin/env bash
set -euo pipefail
code=research/experiments/2026-12-08-posthog-selection
root=.agents/runtime/tsel
data="$root/data";n="$data/night"
method=${1:?method}
case "$method" in joint-replay|joint-warmed|token) score="eval-$method";; interpolated) score="$method";; *)exit 2;; esac
export OPENBLAS_NUM_THREADS=1
end=$((SECONDS+6300))
for d in "$data" "$n/temporal"; do
    until [[ -s "$d/night/$score/metrics.json" ]]; do
        if (( SECONDS>end )); then exit 2; fi
        sleep 30
    done
    timeout 2400 "$root/.venv/bin/python" "$code/portfolio.py" "$d" "$d/night/portfolio-$method" --encoder "$method"
done
