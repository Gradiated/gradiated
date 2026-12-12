"""Single-pass streaming SFT for option B with the Grad Trainer API: every run is trained once, no epochs.

Archive shards are read in a seeded random order. Each run becomes windows with carry-over
(build_dataset.windows; a short run is one window), mixed in a shuffle buffer, rendered on the trainer
(tr.render) and packed into ~128k-token optimizer steps until --budget-tokens is spent. The held-out set
is a fixed windows build (dataset-windows/eval.jsonl) and its teams never enter the stream. Cosine LR with
5% warmup is planned over the budget; evals run every --eval-frac of it. Every --save-every steps the
trainer state and stream position are saved, so --resume continues after a lost trainer without
repeating data (windows read but not yet trained at that point are skipped).

Usage: python train_stream.py --run-dir DIR [--budget-tokens 6e8] [--resume] [--dry-run]
"""
from __future__ import annotations

import argparse
import collections
import glob
import json
import math
import os
import random
import time
from pathlib import Path

from grad import Grad, adapters, losses, optim

import build_dataset as bd
import train as T

EVAL_DS = T.DATASET.parent / "dataset-windows"
SEED = "posthog-env-sim-stream-v1"
EST_TO_TOKENS = 0.903  # rendered / estimated tokens, measured on run 1


class RunStream:
    """Windows of archive runs, each run once, in a seeded random shard order, through a shuffle buffer."""

    def __init__(self, exclude_teams: set[str], start: int = 0, buffer: int = 1500):
        days = sorted(d for d in os.listdir(bd.ARCHIVE) if os.path.exists(f"{bd.ARCHIVE}/{d}/manifest.json"))
        self.shards = sorted(p for d in days for p in glob.glob(f"{bd.ARCHIVE}/{d}/replay-*.jsonl.zst"))
        random.Random(SEED).shuffle(self.shards)
        self.pos, self.exclude, self.size = start, exclude_teams, buffer
        self.buf: list[dict] = []
        self.seen: set[str] = set()
        self.rng = random.Random(f"{SEED}-{start}")
        self.runs = 0

    def _fill(self) -> None:
        while len(self.buf) < self.size and self.pos < len(self.shards):
            for c in bd.process_shard(self.shards[self.pos]):
                if c["team"] in self.exclude or c["task_run_id"] in self.seen:
                    continue
                if any(bd.THINK_TAG.search(m["content"]) for m in c["messages"]):
                    continue
                self.seen.add(c["task_run_id"])  # a run crossing midnight appears twice: the first copy wins
                ws = bd.windows(c)
                self.runs += bool(ws)
                self.buf.extend(ws)
            self.pos += 1

    def take(self, n: int) -> list[dict]:
        self._fill()
        out = []
        for _ in range(min(n, len(self.buf))):
            i = self.rng.randrange(len(self.buf))
            self.buf[i], self.buf[-1] = self.buf[-1], self.buf[i]
            out.append(self.buf.pop())
        return out


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--run-dir", required=True)
    ap.add_argument("--eval-dataset", default=str(EVAL_DS), help="fixed held-out windows (eval.jsonl)")
    ap.add_argument("--budget-tokens", type=float, default=6e8, help="training tokens to stream (~23 h at 7.2k tokens/s)")
    ap.add_argument("--eval-frac", type=float, default=0.05, help="full held-out eval every this fraction of the budget")
    ap.add_argument("--save-every", type=int, default=100, help="optimizer steps between resumable saves")
    ap.add_argument("--export-name", default="posthog-env-sim-stream-qwen35-4b")
    ap.add_argument("--resume", action="store_true", help="continue from run-dir/stream_state.json if it exists")
    ap.add_argument("--dry-run", action="store_true", help="render the eval set and 64 stream windows, report, close")
    ap.add_argument("--attach", default=None, help="continue this run's parked/ready trainer instead of a new one")
    args = ap.parse_args()

    run = Path(args.run_dir)
    run.mkdir(parents=True, exist_ok=True)
    state_f = run / "stream_state.json"
    state = json.loads(state_f.read_text()) if (args.resume or args.attach) and state_f.exists() else None
    if args.attach and not state:  # died before the first resumable save: rebuild from this run's metrics
        rows = [json.loads(l) for l in open(run / "metrics.jsonl")]
        last = [r for r in rows if "train/loss" in r][-1]
        ev = [r for r in rows if "eval/nll" in r]
        b = min(ev, key=lambda r: r["eval/nll"])
        state = {"checkpoint": None, "step": last["step"], "shard_pos": last["train/shards_read"], "best": {"nll": b["eval/nll"], "step": b["step"], "checkpoint": None},
                 "trained_tokens": last["train/trained_tokens"], "windows_seen": last["train/windows_seen"], "runs_read": last["train/runs_read"], "cost_usd": 0.0}
    logf, metrics_f = open(run / "train.log", "a"), open(run / "metrics.jsonl", "a")

    def log(msg: str) -> None:
        line = f"[{time.strftime('%H:%M:%S', time.gmtime())}] {msg}"
        print(line, flush=True)
        logf.write(line + "\n")
        logf.flush()

    evals = T.load(Path(args.eval_dataset) / "eval.jsonl")
    total_steps = math.ceil(args.budget_tokens / T.STEP_TOKENS)
    every = max(1, round(total_steps * args.eval_frac))
    eval_est = sum(min(c["est_tokens"], T.SEQ_EST) for c in evals)
    planned = (args.budget_tokens + (total_steps // every + 1) * eval_est + 2 * (T.GEN_N + 12) * 20_000) * T.PRICE_PER_TOKEN
    cap = round(T.HEADROOM * planned, 2)
    spent_before = state["cost_usd"] if state else 0.0
    log(f"budget {args.budget_tokens:,.0f} tokens = {total_steps} steps, eval every {every} steps; planned ${planned:.2f}, cap ${cap}"
        + (f"; resuming at step {state['step']}, shard {state['shard_pos']}, ${spent_before:.2f} spent" if state else ""))

    client = Grad(api_key=os.environ.get("GRADIATED_API_KEY") or os.environ["AI_GATEWAY_GRADIATED_API_KEY"], timeout=60)
    common = dict(idle_timeout_s=900, total_steps=total_steps, name="posthog-env-sim-stream")
    if args.attach:
        tr = client.trainers.get(args.attach)
        state["step"] = int(tr.raw.get("step") or state["step"])  # the trainer may have applied queued steps after the client died
    elif state:
        tr = client.trainers.resume(state["checkpoint"], max_cost_usd=max(5.0, round(cap - spent_before, 2)), **common)
    else:
        tr = client.trainers.create(T.MODEL, max_cost_usd=cap, adapter=adapters.LoRA(32, alpha=64),
                                    idempotency_key=f"{SEED}-{run.name}-{int(time.time())}", **common)  # unique per attempt
    log(f"trainer {tr.id} {tr.raw.get('console_url', '')}")

    def emit(m: dict, step: int) -> None:
        clean = {k: v for k, v in m.items() if isinstance(v, (int, float)) and math.isfinite(v)}
        tr.log_metrics(clean, step=step)
        metrics_f.write(json.dumps({"step": step, "t": time.time(), **m}) + "\n")
        metrics_f.flush()

    try:
        if tr.status != "parked":  # a parked trainer wakes on its first op (the render below)
            tr.wait_ready(timeout_s=3600)
        rstats = collections.Counter(T.render_all(tr, evals, log))
        evals = [c for c in evals if "drop" not in c and c["n_trained"] > 0]
        top_tools = [t for t, _ in collections.Counter(l for c in evals for a, b, l, k in c["spans"] if k).most_common(12)]
        gen_items = T.pick_generation_items(evals)
        stream = RunStream({c["team"] for c in evals}, start=state["shard_pos"] if state else 0)
        if args.dry_run:
            sample = stream.take(64)
            st = T.render_all(tr, sample, log)
            n = [c["n_tokens"] for c in sample if "n_tokens" in c]
            log(f"DRY RUN: {len(sample)} stream windows from {stream.runs} runs ({stream.pos} shards); rendered tokens/window "
                f"mean {sum(n) / max(1, len(n)):,.0f} max {max(n, default=0):,}; est->rendered "
                f"{sum(n) / max(1, sum(c['est_tokens'] for c in sample if 'n_tokens' in c)):.3f}; "
                f"cut at max_seq_len {st.get('seq_truncated_convs', 0)}, dropped {st.get('dropped_mismatch', 0) + st.get('dropped_render', 0)}, "
                f"carried turns {st.get('carried_turns', 0)}")
            return

        step = state["step"] if state else 0
        best = state["best"] if state else None
        trained_cum = state["trained_tokens"] if state else 0
        windows_seen = state["windows_seen"] if state else 0
        runs_before = state["runs_read"] if state else 0
        results = {"trainer": tr.id, "total_steps": total_steps, "evals": [], "gen": {}, "closed_loop": {}}
        if not state:  # zero-shot baseline
            m0 = T.evaluate(tr, evals, top_tools)
            emit(m0, 0)
            results["evals"].append({"step": 0, **m0})
            g0, rows0 = T.generation_eval(tr, gen_items, "step0")
            emit(g0, 0)
            results["gen"]["step0"], results["closed_loop"]["step0"] = g0, T.closed_loop(tr, evals, "step0")
            (run / "generations_step0.json").write_text(json.dumps(rows0, indent=2))
            log(f"step 0 eval/nll {m0['eval/nll']:.4f} ppl {m0['eval/ppl']:.3f}; gen {g0}")
            best = {"nll": m0["eval/nll"], "step": 0, "checkpoint": None}

        def save(kind: str) -> str:
            ck = tr.save_state(name=f"stream-{kind}-s{step}", ttl_s=None if kind == "best" else 7 * 86400,
                               metadata={"step": step, "shard_pos": stream.pos, "kind": kind}).result().checkpoint
            if kind == "resume":
                state_f.write_text(json.dumps({"checkpoint": ck.id, "step": step, "shard_pos": stream.pos, "best": best,
                                               "trained_tokens": trained_cum, "windows_seen": windows_seen,
                                               "runs_read": runs_before + stream.runs,
                                               "cost_usd": spent_before + float(tr.usage().get("cost_usd", 0.0))}, indent=2))
            return ck.id

        pending: list[dict] = []
        t_last = time.time()
        while step < total_steps:
            while sum(c["n_tokens"] for c in pending) < T.STEP_TOKENS:
                chunk = stream.take(2 * T.RENDER_BATCH)
                if not chunk:
                    break
                rstats.update(T.render_all(tr, chunk, lambda _m: None))
                pending += [c for c in chunk if "drop" not in c and c["n_trained"] > 0]
            if not pending:
                log("archive exhausted")
                break
            batch, n = [], 0
            while pending and (not batch or n + pending[0]["n_tokens"] <= T.STEP_TOKENS):
                c = pending.pop(0)
                batch.append(c)
                n += c["n_tokens"]
            step_trained = sum(c["n_trained"] for c in batch)
            scale = 1.0 / step_trained
            fbs = [tr.forward_backward([T.datum(c) for c in mb], loss=losses.CrossEntropy(scale=scale)) for mb in T.pack(batch, T.MICRO_TOKENS)]
            lr = T.lr_at(step, total_steps)
            os_ = tr.optim_step(optim.AdamW(lr=lr, weight_decay=0.01, grad_clip=1.0)).result()
            loss_sum, wsum = sum(f.result().loss_sum for f in fbs), sum(f.result().weight_sum for f in fbs)
            step += 1
            trained_cum += step_trained
            windows_seen += len(batch)
            now = time.time()
            tps, t_last = n / max(1e-6, now - t_last), now
            loss = loss_sum / wsum
            emit({"train/loss": loss, "train/ppl": math.exp(loss), "train/grad_norm": os_.grad_norm or 0.0, "train/lr": lr,
                  "train/progress": step / total_steps, "train/step_tokens": n, "train/step_trained_tokens": step_trained,
                  "train/trained_tokens": trained_cum, "train/windows_seen": windows_seen,
                  "train/runs_read": runs_before + stream.runs, "train/shards_read": stream.pos,
                  "train/traces": len(batch), "train/tok_per_sec": tps}, step)
            if step % 10 == 0:
                log(f"step {step}/{total_steps} loss {loss:.4f} gn {os_.grad_norm or 0:.3f} lr {lr:.2e} {len(batch)} windows "
                    f"{tps:.0f} tok/s, runs read {runs_before + stream.runs:,}, shards {stream.pos}")
            if step % every == 0 or step == total_steps:
                me = T.evaluate(tr, evals, top_tools)
                emit(me, step)
                results["evals"].append({"step": step, **me})
                log(f"step {step} eval/nll {me['eval/nll']:.4f} ppl {me['eval/ppl']:.3f} early {me.get('eval_pos/early_nll', float('nan')):.4f} "
                    f"late {me.get('eval_pos/late_nll', float('nan')):.4f}; seq-cut so far {rstats.get('seq_truncated_convs', 0)}")
                if me["eval/nll"] < best["nll"]:
                    best = {"nll": me["eval/nll"], "step": step, "checkpoint": save("best")}
                    log(f"  new best -> {best['checkpoint']}")
                t_last = time.time()
            if step % args.save_every == 0:
                save("resume")
            (run / "results.json").write_text(json.dumps({**results, "best": best, "render": dict(rstats)}, indent=2, default=str))

        gF, rowsF = T.generation_eval(tr, gen_items, "final")
        emit(gF, step)
        results["gen"]["final"], results["closed_loop"]["final"] = gF, T.closed_loop(tr, evals, "final")
        (run / "generations_final.json").write_text(json.dumps(rowsF, indent=2))
        art = tr.export(args.export_name).result().artifact
        save("resume")
        results.update(best=best, render=dict(rstats), artifact=getattr(art, "ref", None) or getattr(art, "id", None) or str(art),
                       usage=dict(tr.usage()), runs_read=runs_before + stream.runs, windows_seen=windows_seen, steps=step)
        (run / "results.json").write_text(json.dumps(results, indent=2, default=str))
        log(f"done: exported {results['artifact']}, best step {best['step']} nll {best['nll']:.4f}, usage {results['usage']}")
    finally:
        tr.close()
        log(f"closed trainer {tr.id}")


if __name__ == "__main__":
    main()
