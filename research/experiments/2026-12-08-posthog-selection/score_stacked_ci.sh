#!/usr/bin/env bash
# Score the separately registered stacked PR heads from inventories and pre-CI inputs only.
set -euo pipefail
code=research/experiments/2026-12-08-posthog-selection;root=.agents/runtime/tsel;n="$root/data/night";f="$n/stacked-ci";py="$root/.venv/bin/python"
export OPENBLAS_NUM_THREADS=1 TSEL_GATE_STATE="$n/astra-transport"
remote=(tools/gradctl/gradctl compute ssh --provider nebius tsel-exec-js6 --)
mkdir -p "$f/raw" "$f/focused"
count=$(jq -er .registered "$f/frame.json")
((count > 0)) || exit 0
end=$(date -u -d '2026-12-08 06:18Z' +%s)
while (( $(date +%s)<end )); do
    "${remote[@]}" 'if test -d ~/night/stacked-ci/replays; then cd ~/night/stacked-ci/replays; find . -maxdepth 1 -name "*.inventory.json" -print0 | tar --null -T - -czf -;else tar czf - --files-from /dev/null;fi' | tar xzf - -C "$f/raw"
    if [[ $(find "$f/raw" -name '*.inventory.json' | wc -l) = "$count" ]];then break;fi
    sleep 25
done
if ! find "$f/raw" -name '*.inventory.json' -print -quit | rg -q .;then exit 1;fi
python3 "$code/prepare_blind.py" "$root/ph-full" "$f/raw" "$f" --states "$f/states.jsonl"
"$py" "$code/dependency.py" "$root/ph-full" "$f" "$f/dependencies" --cases blind-cases.json
"$py" "$code/coverage_features.py" "$root/ph-full" "$f" "$n/coverage-final/coverage" "$f/coverage-features" --cases blind-cases.json --snapshots "$n/coverage-final/snapshots.json"
reference() {
    timeout 700 python3 "$code/run_astra.py" "$code/astra_baseline.py" "$f/inputs" "$f/astra-path" --workers 2
    timeout 700 python3 "$code/run_astra.py" "$code/astra_baseline.py" "$f/inputs" "$f/astra-code" --refine-from "$f/astra-path" --workers 2
    "$py" "$code/coverage_reference.py" "$f/inputs" "$f/dependencies" "$f/coverage-features" "$f/astra-code" "$f/astra-module"
    timeout 1600 python3 "$code/run_astra.py" "$code/astra_sharded.py" "$f/inputs" "$f/astra-path" "$f/astra-shard" --workers 3
    "$py" "$code/coverage_reference.py" "$f/inputs" "$f/dependencies" "$f/coverage-features" "$f/astra-shard" "$f/astra-shard-module"
}
reference > "$f/reference.log" 2>&1 & ref=$!
python3 - "$f" <<'PY'
import gzip,json,sys
from pathlib import Path
f=Path(sys.argv[1]);plan=[]
for c in json.loads((f/"blind-cases.json").read_bytes()):
    with gzip.open(f/"inputs"/(c["sha"]+".json.gz"),"rt") as fp:paths=json.load(fp)["paths"]
    plan.append(dict(sha=c["sha"],merge_base=c["merge_base"],day=c["day"],branch=c["branch"],paths=paths))
with gzip.open(f/"cli-plan.json.gz","wt") as fp:json.dump(plan,fp)
PY
python3 "$code/prepare_cli_objects.py" "$root/ph-full" "$f/cli-plan.json.gz"
cat "$f/cli-plan.json.gz" | "${remote[@]}" 'cd ~/night/stacked-ci && cat > cli-plan.json.gz'
"${remote[@]}" 'cd ~/night && CUDA_VISIBLE_DEVICES=3 PYTHONPATH=$HOME/night/cli/python:$HOME/night/dense/python OMP_NUM_THREADS=2 OPENBLAS_NUM_THREADS=1 HF_HUB_OFFLINE=1 TOKENIZERS_PARALLELISM=false timeout 1500 ~/allfiles/.venv/bin/python cli/code/benchmark_cli.py stacked-ci/cli-plan.json.gz ~/ph cli/weights dense/models/nomic stacked-ci/focused --cache cli/benchmark/cache --model portfolio-focused >> stacked-ci/cli.log 2>&1'
"${remote[@]}" 'cd ~/night/stacked-ci/focused && find . -maxdepth 1 -name "????????????????????????????????????????.json" -print0 | tar --null -T - -czf -' | tar xzf - -C "$f/focused"
wait "$ref"
