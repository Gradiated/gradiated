#!/usr/bin/env bash
# Score the blind cohorts using the chosen Qwen slate checkpoint.
set -euo pipefail
code=research/experiments/2026-12-08-posthog-selection
root=.agents/runtime/tsel
py="$root/.venv/bin/python"
night="$root/data/night"
fresh="$night/fresh-v2"
export OPENBLAS_NUM_THREADS=1
exec 8>"$fresh/choice.lock"
flock -n 8 || exit 0
"$py" "$code/choice_inputs.py" "$fresh" "$fresh/graph-bag" "$fresh/dependencies" "$fresh/lexical" "$fresh/choice-inputs" --cases blind-cases.json
family=$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["chosen"])' "$night/choice-fusion/decision.json")
[[ "$family" = reranker || "$family" = coder ]]
tar czf - -C "$fresh" choice-inputs | tools/gradctl/gradctl compute ssh --provider nebius tsel-exec-js6 -- 'set -e; cd ~/night; mkdir -p choice; tar xzf - -C choice'
tools/gradctl/gradctl compute ssh --provider nebius tsel-exec-js6 -- "set -e; cd ~/night; export HF_HUB_OFFLINE=1 CUDA_VISIBLE_DEVICES=7 TOKENIZERS_PARALLELISM=false; base=Qwen/Qwen3-Reranker-0.6B; if [[ $family = coder ]]; then base=transfer/coder-base; fi; timeout 1800 ~/allfiles/.venv/bin/python choice_model.py choice/oof choice/models/$family/-1 --folds choice/folds.json --fold -1 --base \"\$base\" --separate-eval choice/choice-inputs > choice/blind.log 2>&1"
mkdir -p "$fresh/choice-partial"
tools/gradctl/gradctl compute ssh --provider nebius tsel-exec-js6 -- "cd ~/night/choice/models/$family/-1/choice-inputs; tar czf - ." | tar xzf - -C "$fresh/choice-partial"
"$py" "$code/score_choice.py" "$fresh/graph-bag" "$fresh/choice-partial" "$night/choice-fusion/decision.json" "$fresh/choice-qwen"
