#!/usr/bin/env bash
# Run in the research checkout with the authorized SSH and Astra gateway environment.
set -euo pipefail
code=research/experiments/2026-12-08-posthog-selection
root=.agents/runtime/tsel
data="$root/data/night/fresh-blind"
mkdir -p "$data/raw"
tools/gradctl/gradctl compute ssh --provider nebius tsel-exec-js6 -- 'cd ~/night; find fresh-replay fresh-retry sampled-replay -name "*.inventory.json" -print0 | tar --null -T - -czf -' | tar xzf - -C "$data/raw"
python3 "$code/prepare_blind.py" "$root/ph-full" "$data/raw" "$data"
if [[ -d "$data/inputs" ]]; then
    python3 "$code/astra_baseline.py" "$data/inputs" "$data/astra" --workers 4
    python3 "$code/astra_baseline.py" "$data/inputs" "$data/astra-code" --refine-from "$data/astra" --workers 4
    tar cf - -C "$data" inputs | tools/gradctl/gradctl compute ssh --provider nebius tsel-exec-js6 -- 'cd ~/night; mkdir -p blind-inputs; tar xf - -C blind-inputs'
fi
