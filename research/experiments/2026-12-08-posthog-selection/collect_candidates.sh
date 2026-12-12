#!/usr/bin/env bash
# Collect completed experiments without reading recent replay outcomes.
set -euo pipefail
code=research/experiments/2026-12-08-posthog-selection
root=.agents/runtime/tsel
data="$root/data"
night="$data/night"
py="$root/.venv/bin/python"
host() { tools/gradctl/gradctl compute ssh --provider nebius tsel-exec-js6 -- "$1"; }
mkdir -p "$night/remote"
if [[ ! -s "$night/multiview/retrospective.json" ]] && [[ "$(host 'cd ~/night; find context-nov/scores -name "*.json" 2>/dev/null | wc -l')" = 66 ]]; then
    host 'cd ~/night; tar czf - context-nov/scores' | tar xzf - -C "$night/remote"
    "$py" "$code/multiview.py" "$data/resume/allfiles/cases.json" "$data/resume/qwen-ft/holdout" "$night/remote/context-nov/scores" "$night/portable/binary.txt" "$night/portable/cache" "$night/multiview/scores" --config "$night/multiview/selection.json"
    "$py" "$code/compare.py" "$data/resume/allfiles/cases.json" "$night/multiview/retrospective.json" "astra_code=$night/astra-code-nov" "two_view=$night/multiview/scores"
fi
for method in reranker coder; do
    if [[ ! -s "$night/remote/transfer/$method/selection.json" ]] && host "test -s ~/night/transfer/$method/selection.json"; then
        host "cd ~/night; tar czf - transfer/$method/selection.json transfer/$method/dev-1 transfer/$method/dev-2 transfer/$method/weak-adapter transfer/$method/replay-adapter" | tar xzf - -C "$night/remote"
    fi
done
if [[ ! -s "$night/stack/metrics.json" ]] && [[ "$(host 'cd ~/night; find crossfit/oof -name "*.json" 2>/dev/null | wc -l')" = 203 ]]; then
    host 'cd ~/night; tar czf - crossfit/oof crossfit/folds.json' | tar xzf - -C "$night/remote"
    "$py" "$code/stack.py" "$data" "$night/remote/crossfit/oof" "$night/stack"
fi
if [[ -d "$night/remote/crossfit/oof" && ! -s "$night/stack-history/metrics.json" ]]; then
    "$py" "$code/stack.py" "$data" "$night/remote/crossfit/oof" "$night/stack-history" --extra-cache "$night/retrieved-history"
fi
if [[ ! -s "$night/stack-rich/metrics.json" ]] && [[ "$(host 'cd ~/night; find crossfit/rich-oof -name "*.json" 2>/dev/null | wc -l')" = 203 ]]; then
    host 'cd ~/night; tar czf - crossfit/rich-oof' | tar xzf - -C "$night/remote"
    "$py" "$code/stack.py" "$data" "$night/remote/crossfit/oof" "$night/stack-rich" --extra-cache "$night/retrieved-history" --rich "$night/remote/crossfit/rich-oof" "$night/remote/context-dev/scores" "$night/remote/context-nov/scores"
fi
