"""One command: point at a model and a dataset, get the whole-run visualiser.

Picks held-out runs from DATA/eval.jsonl (one per team; a windows build gives whole long runs with every
window in order, a spec build gives whole short traces), mocks every tool call with the model from the
real history it would see (sampled at --temperature, default 1.0), and writes a self-contained local HTML
viewer plus the raw replay JSON next to it.

--model accepts a training checkpoint (ckpt_... or checkpoint:ID), an exported LoRA (NAME@VERSION or
artifact:NAME@VERSION) or "base". The page embeds private trace content: it stays under .agents/runtime/
and must not be published or committed.

Usage:
  python visualise.py --model ckpt_98351c8254dfcae5efa090a7 --data .agents/runtime/learning-env/dataset-windows
  python visualise.py --model posthog-env-sim-qwen35-4b@2026-12-09-1 --data .agents/runtime/learning-env/dataset --runs 15
"""
from __future__ import annotations

import argparse
import json
import re
from pathlib import Path

import replay as R
import run_view as V
from train import DATASET, load


def weights_ref(model: str) -> str:
    if model == "base" or model.startswith(("checkpoint:", "artifact:")):
        return model
    if model.startswith("ckpt_"):
        return "checkpoint:" + model
    if "@" in model:
        return "artifact:" + model
    raise SystemExit(f"--model must be base, ckpt_..., NAME@VERSION, checkpoint:ID or artifact:NAME@VERSION, not {model!r}")


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("--model", required=True, help="ckpt_..., NAME@VERSION, checkpoint:ID, artifact:NAME@VERSION or base")
    ap.add_argument("--data", required=True, help="dataset build directory holding eval.jsonl")
    ap.add_argument("--runs", type=int, default=10, help="held-out runs to show (one per team)")
    ap.add_argument("--temperature", type=float, default=1.0, help="0 = greedy (loops on long outputs), 1 = sampled")
    ap.add_argument("--out", default=None, help="HTML path (default .agents/runtime/learning-env/viz/<model>.html)")
    ap.add_argument("--max-cost", type=float, default=15.0, help="spend ceiling for the sampling session (actual is lower)")
    args = ap.parse_args()

    w = weights_ref(args.model)
    evals = load(Path(args.data) / "eval.jsonl")
    windowed = any(c.get("window", 0) for c in evals)
    convs = R.pick_runs(evals, args.runs) if windowed else R.pick(evals, args.runs)
    name = w.split(":", 1)[-1]
    out = Path(args.out) if args.out else DATASET.parent / "viz" / f"{re.sub(r'[^A-Za-z0-9._-]+', '_', name)[:80]}.html"
    out.parent.mkdir(parents=True, exist_ok=True)
    print(f"model {w}: {len({c.get('source_run', c['task_run_id']) for c in convs})} "
          f"{'long runs, every window' if windowed else 'whole traces'} from {args.data}", flush=True)
    rp = R.replay(convs, {"model": w}, {"model": args.temperature}, args.max_cost)
    out.with_suffix(".json").write_text(json.dumps(rp))
    print(V.build(rp, out, "model", f"Simulator ({name})"))
    print(f"cost ${float(rp['usage'].get('cost_usd', 0)):.2f}\nopen: {out}")


if __name__ == "__main__":
    main()
