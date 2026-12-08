#!/usr/bin/env bash
set -euo pipefail
code=research/experiments/2026-12-08-posthog-selection;root=.agents/runtime/tsel;n="$root/data/night";out="$n/archived-complement"
mkdir -p "$out";OPENBLAS_NUM_THREADS=1 "$root/.venv/bin/python" "$code/archived_assertion_sample.py" "$n/archived-shards" "$out/assertions.jsonl" --remaining
remote=(tools/gradctl/gradctl compute ssh --provider nebius tsel-exec-js6 --)
tar czf - -C "$code" archived_assertion_replay.py -C "$PWD/$out" assertions.jsonl | "${remote[@]}" 'mkdir -p ~/night/archived-complement && cd ~/night/archived-complement && tar xzf -'
"${remote[@]}" 'cd ~/night && test "$(find archived-rebuilt/results -name "*.json" | wc -l)" = 64 && timeout 3900 python3 archived-complement/archived_assertion_replay.py /dev/shm/tsel-archive-objects.git archived-complement/assertions.jsonl archived-complement/assertion-results /dev/shm/tsel-archive-rebuilt-worktrees --workers 4 --build-hogvm > archived-complement/run.log 2>&1' || true
"${remote[@]}" 'cd ~/night/archived-complement && tar czf - assertion-results' | tar xzf - -C "$out"
