#!/usr/bin/env bash
set -euo pipefail
code=research/experiments/2026-12-08-posthog-selection
root=.agents/runtime/tsel; data="$root/data"; n="$data/night"; f="$n/package-panel"; py="$root/.venv/bin/python"
export OPENBLAS_NUM_THREADS=1
remote=(tools/gradctl/gradctl compute ssh --provider nebius tsel-exec-js6 --)
mkdir -p "$f/raw" "$f/focused"
end=$(date -u -d '2026-12-08 06:47Z' +%s)
while (( $(date +%s)<end )); do
    if [[ ! -s "$f/frame.json" ]]; then sleep 30;continue;fi
    "${remote[@]}" 'cd ~/night/package-panel && for d in replays extra; do if test -d "$d"; then find "$d" -maxdepth 1 -name "*.inventory.json" -print0; fi; done | tar --null -T - -czf -' | tar xzf - -C "$f/raw"
    shopt -s nullglob
    states=("$f/states.jsonl")
    if [[ -s "$f/ci-supplement.jsonl" ]]; then states+=("$f/ci-supplement.jsonl"); fi
    if ! find "$f/raw" -name '*.inventory.json' -print -quit | rg -q .; then sleep 35;continue;fi
    python3 "$code/prepare_blind.py" "$root/ph-full" "$f/raw" "$f" --states "${states[@]}"
    "$py" "$code/dependency.py" "$root/ph-full" "$f" "$f/dependencies" --cases blind-cases.json
    "$py" "$code/coverage_features.py" "$root/ph-full" "$f" "$n/coverage-final/coverage" "$f/coverage-features" --cases blind-cases.json --snapshots "$n/coverage-final/snapshots.json"
    PYTHONPATH="$n/package-python" "$py" "$code/package_impact.py" "$root/ph-full" "$f/blind-cases.json" "$f/inputs" "$f/package-impact"
    python3 - "$f" <<'PY'
import gzip,json,sys
from pathlib import Path
f=Path(sys.argv[1]);plan=[]
for c in json.loads((f/"blind-cases.json").read_text()):
    with gzip.open(f/"inputs"/(c["sha"]+".json.gz"),"rt") as fp: paths=json.load(fp)["paths"]
    plan.append(dict(sha=c["sha"],merge_base=c["merge_base"],day=c["day"],branch=c["branch"],paths=paths))
with gzip.open(f/"cli-plan.json.gz","wt") as fp: json.dump(plan,fp)
PY
    python3 "$code/prepare_cli_objects.py" "$root/ph-full" "$f/cli-plan.json.gz"
    cat "$f/cli-plan.json.gz" | "${remote[@]}" 'cd ~/night/package-panel && cat > cli-plan.json.gz'
    "${remote[@]}" 'cd ~/night && CUDA_VISIBLE_DEVICES=4 PYTHONPATH=$HOME/night/cli/python:$HOME/night/dense/python OMP_NUM_THREADS=2 OPENBLAS_NUM_THREADS=1 HF_HUB_OFFLINE=1 TOKENIZERS_PARALLELISM=false timeout 2400 ~/allfiles/.venv/bin/python cli/code/benchmark_cli.py package-panel/cli-plan.json.gz ~/ph cli/weights dense/models/nomic package-panel/focused --cache cli/benchmark/cache --model portfolio-focused >> package-panel/cli.log 2>&1'
    "${remote[@]}" 'cd ~/night/package-panel/focused && find . -maxdepth 1 -name "????????????????????????????????????????.json" -print0 | tar --null -T - -czf -' | tar xzf - -C "$f/focused"
    "$py" "$code/package_fallback.py" apply "$f/blind-cases.json" "$f/package-impact" "$f/focused" "$f/package-model" "$code/package_fallback_lock.json"
    sleep 75
done
