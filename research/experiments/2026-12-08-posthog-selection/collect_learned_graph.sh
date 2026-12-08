#!/usr/bin/env bash
set -euo pipefail
code=research/experiments/2026-12-08-posthog-selection
root=.agents/runtime/tsel
data="$root/data";n="$data/night"
py="$root/.venv/bin/python"
export OPENBLAS_NUM_THREADS=1
mkdir -p "$n/trainable-graph"
until_time=$((SECONDS+4000))
until [[ $(find "$n/trainable-graphs" -name '*.npz' | wc -l) = 285 ]]; do
    if (( SECONDS > until_time )); then exit 2; fi
    sleep 25
done
cp "$n/temporal/gpu-input.json" "$n/trainable-graph/temporal.json"
"$py" - "$data" <<'PY'
import json,pathlib,sys
d=pathlib.Path(sys.argv[1]);n=d/"night"
rows={p:json.loads(f.read_text()) for p,f in {"train":n/"mining/cases.json","dev":d/"resume/qwen-ft/dev/cases.json","retro":d/"resume/allfiles/cases.json"}.items()}
spec=dict(folds=json.loads((n/"choice/folds.json").read_text()),shas={k:[r["sha"] for r in v] for k,v in rows.items()},training_gold={r["sha"]:r["gold"] for r in rows["train"]})
(n/"trainable-graph/full.json").write_text(json.dumps(spec))
PY
remote=(tools/gradctl/gradctl compute ssh --provider nebius tsel-exec-js6 --)
tar czf - -C "$code" learned_graph.py run_learned_graph.sh | "${remote[@]}" 'cd ~/night && tar xzf -'
tar czf - -C "$n" trainable-graphs trainable-graph/full.json trainable-graph/temporal.json | "${remote[@]}" 'cd ~/night && tar xzf -'
"${remote[@]}" 'cd ~/night && timeout 8500 bash run_learned_graph.sh'
"${remote[@]}" 'cd ~/night && tar czf - trainable-graph' | tar xzf - -C "$n/remote"
for split in full temporal; do
    dataset="$data";if [[ "$split" = temporal ]]; then dataset="$n/temporal"; fi
    "$py" "$code/slate_eval.py" "$dataset" "$n/remote/trainable-graph/$split" "$dataset/night/graph-network" --forms fixed learned --epochs 3 10 24
done
