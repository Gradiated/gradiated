"""SFT a neural environment simulator for PostHog Signals research runs with the Grad Trainer API.

Knobs match the sister multi-turn tool-use experiment: qwen/qwen3.5-4b, LoRA r32/a64, 2 epochs,
cosine lr 3e-4 with 5% warmup, AdamW(wd 0.01, clip 1.0), ~128k-token optimizer steps built from
<=28k-token micro-batches with CrossEntropy(scale=1/step_trained_tokens) for exact accumulation.

Input: build_dataset.py output (.agents/runtime/learning-env/dataset). Output: a run directory
under .agents/runtime/learning-env/ with stats.json, metrics.jsonl, generations.json and
results.json. Metrics also go to the trainer page via tr.log_metrics.

Usage: GRADIATED_API_KEY=... python train.py [--dataset DIR] [--dry-run]
"""
from __future__ import annotations

import argparse
import collections
import hashlib
import json
import math
import os
import random
import re
import sys
import time
from pathlib import Path

from grad import Grad, adapters, losses, optim
from grad.trainers import Datum

ROOT = Path(__file__).resolve().parents[3]
DATASET = ROOT / ".agents/runtime/learning-env/dataset"
SEED = "posthog-env-sim-20261209-v1"
MODEL = "qwen/qwen3.5-4b"
LR, WARMUP_FRAC, EPOCHS = 3e-4, 0.05, 2
STEP_TOKENS, MICRO_TOKENS = 128_000, 28_000
EVAL_EVERY_EPOCH = 0.2
PRICE_PER_TOKEN = 0.30 / 1e6
HEADROOM = 1.30
GEN_N, GEN_MAX_TOKENS, GEN_MAX_GT_CHARS = 24, 384, 1100
SEQ_EST = 36_000  # tr.render cuts a sequence at 32,768 tokens, about 36k estimated
RENDER_BATCH = 16

CATEGORY = {
    "task_summary_update": "state_ack", "ToolSearch": "state_ack", "finish": "state_ack",
    "TaskStop": "state_ack", "posthog.scout-scratchpad-remember": "state_ack",
    "bash.search": "lookup", "bash.read": "lookup", "bash.git": "lookup", "bash.gh": "lookup",
}


def category(label: str) -> str:
    if label in CATEGORY:
        return CATEGORY[label]
    if label.startswith("posthog."):
        return "lookup"
    return "open_ended"


def h(*parts) -> int:
    return int(hashlib.sha256("|".join([SEED, *map(str, parts)]).encode()).hexdigest()[:16], 16)


def load(path: Path) -> list[dict]:
    with open(path) as f:
        return [json.loads(line) for line in f]


def islands(weights) -> list[tuple[int, int]]:
    out, start = [], None
    for i, w in enumerate(weights):
        if w > 0 and start is None:
            start = i
        elif w <= 0 and start is not None:
            out.append((start, i))
            start = None
    if start is not None:
        out.append((start, len(weights)))
    return out


def render_all(tr, convs: list[dict], log) -> dict:
    """tr.render each chat; map loss islands to assistant turns; zero masked turns.
    Adds conv['tokens'], conv['weights'], conv['spans'] = [(start, end, label, kept)]."""
    stats = collections.Counter()
    futs = []
    for i in range(0, len(convs), RENDER_BATCH):
        chunk = convs[i : i + RENDER_BATCH]
        futs.append((chunk, tr.render([{"messages": c["messages"], "train_on": "all_assistant", "thinking": "off"} for c in chunk])))
    for chunk, fut in futs:
        try:
            rendered = fut.result().data
        except Exception as exc:  # one bad chat fails the batch: render one by one, drop failures
            log(f"render batch failed ({exc}); retrying {len(chunk)} chats one by one")
            rendered = []
            for conv in chunk:
                try:
                    rendered.append(tr.render([{"messages": conv["messages"], "train_on": "all_assistant", "thinking": "off"}]).result().data[0])
                except Exception as one:
                    rendered.append(None)
                    log(f"  dropped {conv['task_run_id']}: {one}")
        for conv, rd in zip(chunk, rendered):
            if rd is None:
                conv["drop"] = "render failed"
                stats["dropped_render"] += 1
                continue
            toks = [int(t) for t in rd.tokens]
            w = [float(x) for x in rd.weights]
            isl = islands(w)
            turns = conv["turns"]
            conv["truncated"] = bool(rd.truncated)
            if (not rd.truncated and len(isl) != len(turns)) or len(isl) > len(turns):
                conv["drop"] = f"island mismatch {len(isl)} vs {len(turns)} turns"
                stats["dropped_mismatch"] += 1
                continue
            weights = [0.0] * len(toks)
            spans = []
            for k, (a, b) in enumerate(isl):
                t = turns[k]
                cut = rd.truncated and k == len(isl) - 1 and b == len(toks)  # only a response running into the cut
                kept = not t["mask"] and not cut
                stats["turns_rendered"] += 1
                stats["supervisable_tokens"] += b - a
                if t["mask"]:  # truncated by the harness, or carried context in a later window
                    kind = "carried" if t.get("reason") == "carried" else "masked_truncated"
                    stats[f"{kind}_turns"] += 1
                    stats[f"{kind}_tokens"] += b - a
                elif cut:
                    stats["masked_seqcut_turns"] += 1
                    stats["masked_seqcut_tokens"] += b - a
                if kept:
                    for j in range(a, b):
                        weights[j] = 1.0
                spans.append((a, b, t["label"], kept))
            stats["turns_lost_to_seqcut"] += len(turns) - len(isl)
            stats["seq_truncated_convs"] += int(rd.truncated)
            conv["tokens"], conv["weights"], conv["spans"] = toks, weights, spans
            conv["n_tokens"], conv["n_trained"] = len(toks), int(sum(weights))
    log(f"rendered {len(convs)} chats: {dict(stats)}")
    return dict(stats)


def split_stats(name: str, convs: list[dict]) -> dict:
    tool_tokens, tool_turns = collections.Counter(), collections.Counter()
    for c in convs:
        for a, b, label, kept in c["spans"]:
            if kept:
                tool_tokens[label] += b - a
                tool_turns[label] += 1
    total = sum(c["n_tokens"] for c in convs)
    trained = sum(c["n_trained"] for c in convs)
    return {
        "split": name,
        "convs": len(convs),
        "unique_users_teams": len({c["team"] for c in convs}),
        "total_tokens": total,
        "supervised_tokens": trained,
        "supervised_frac": trained / max(1, total),
        "tokens_per_conv_mean": total / max(1, len(convs)),
        "trained_turns": sum(tool_turns.values()),
        "top15_tools_by_supervised_tokens": [
            {"tool": t, "tokens": n, "turns": tool_turns[t], "category": category(t)} for t, n in tool_tokens.most_common(15)
        ],
    }


def pack(items: list[dict], limit: int) -> list[list[dict]]:
    """Greedy in-order packing by token count; an item larger than limit gets its own pack."""
    packs, cur, n = [], [], 0
    for c in items:
        if cur and n + c["n_tokens"] > limit:
            packs.append(cur)
            cur, n = [], 0
        cur.append(c)
        n += c["n_tokens"]
    if cur:
        packs.append(cur)
    return packs


def plan_steps(train: list[dict]) -> list[dict]:
    steps = []
    for epoch in range(EPOCHS):
        order = train[:]
        random.Random(f"{SEED}-epoch{epoch}").shuffle(order)
        packs = pack(order, STEP_TOKENS)
        for k, p in enumerate(packs):
            steps.append({"epoch": epoch, "epoch_pos": (k + 1) / len(packs), "convs": p})
    return steps


def lr_at(step_idx: int, total: int) -> float:
    warm = max(1, math.ceil(WARMUP_FRAC * total))
    if step_idx < warm:
        return LR * (step_idx + 1) / warm
    progress = (step_idx - warm) / max(1, total - warm)
    return LR * 0.5 * (1.0 + math.cos(math.pi * progress))


def datum(c: dict) -> Datum:
    return Datum(tokens=c["tokens"], weights=c["weights"])


def evaluate(tr, eval_convs: list[dict], top_tools: list[str]) -> dict:
    """Held-out NLL over every kept assistant token, overall, per tool label and per category."""
    futs = [(p, tr.forward([datum(c) for c in p])) for p in pack(eval_convs, MICRO_TOKENS)]
    nll, cnt = collections.Counter(), collections.Counter()
    for p, fut in futs:
        res = fut.result()
        for c, lp in zip(p, res.logprobs):
            lp = [float(x) for x in lp]
            for a, b, label, kept in c["spans"]:
                if not kept:
                    continue
                s = -sum(lp[a:b])
                pos = "pos:late" if c.get("window", 0) else "pos:early"  # late = a later window, history partly carried
                for key in ("all", f"tool:{label}", f"cat:{category(label)}", pos):
                    nll[key] += s
                    cnt[key] += b - a
    out = {"eval/nll": nll["all"] / cnt["all"], "eval/tokens": cnt["all"]}
    out["eval/ppl"] = math.exp(out["eval/nll"])
    for label in top_tools:
        k = f"tool:{label}"
        if cnt[k]:
            out[f"eval_tool/{label}_nll"] = nll[k] / cnt[k]
            out[f"eval_tool/{label}_ppl"] = math.exp(nll[k] / cnt[k])
    for cat in ("state_ack", "lookup", "open_ended"):
        k = f"cat:{cat}"
        if cnt[k]:
            out[f"eval_cat/{cat}_nll"] = nll[k] / cnt[k]
            out[f"eval_cat/{cat}_ppl"] = math.exp(nll[k] / cnt[k])
    for pos in ("early", "late"):
        if cnt[f"pos:{pos}"]:
            out[f"eval_pos/{pos}_nll"] = nll[f"pos:{pos}"] / cnt[f"pos:{pos}"]
    return out


def as_json(text: str):
    try:
        v = json.loads(text.strip())
    except (ValueError, TypeError):
        return None
    return v if isinstance(v, (dict, list)) else None


def top_keys(v) -> set[str]:
    if isinstance(v, dict):
        return set(v)
    if isinstance(v, list):
        return {k for x in v if isinstance(x, dict) for k in x}
    return set()


def pick_generation_items(eval_convs: list[dict]) -> list[dict]:
    """~24 diverse held-out (unseen-team) calls: up to 8 JSON-returning, then round-robin by label."""
    cands = collections.defaultdict(list)
    for c in eval_convs:
        for k, (a, b, label, kept) in enumerate(c["spans"]):
            gt = c["messages"][2 + 2 * k]["content"]
            if kept and len(gt) <= GEN_MAX_GT_CHARS:
                cands[label].append({"conv": c, "turn": k, "label": label, "gt": gt, "json": as_json(gt) is not None})
    for label in cands:
        cands[label].sort(key=lambda x: h("gen", x["conv"]["task_run_id"], x["turn"]))
    chosen, used = [], set()

    def take(item):
        chosen.append(item)
        used.add((item["conv"]["task_run_id"], item["turn"]))

    for label in sorted(cands, key=lambda l: -len(cands[l])):
        if sum(x["json"] for x in chosen) >= 8:
            break
        js = [x for x in cands[label] if x["json"]]
        if js:
            take(js[0])
    rnd = 0
    while len(chosen) < GEN_N and rnd < 50:
        for label in sorted(cands, key=lambda l: -len(cands[l])):
            pool = [x for x in cands[label] if (x["conv"]["task_run_id"], x["turn"]) not in used]
            if pool and len(chosen) < GEN_N:
                take(pool[min(rnd, len(pool) - 1)] if rnd < len(pool) else pool[0])
        rnd += 1
    return chosen


def gen_prompt(item: dict) -> list[dict]:
    return item["conv"]["messages"][: 2 + 2 * item["turn"]]


def generation_eval(tr, items: list[dict], tag: str) -> tuple[dict, list[dict]]:
    out = tr.sample([{"messages": gen_prompt(x)} for x in items], max_tokens=GEN_MAX_TOKENS, temperature=0.0, thinking="off").result()
    rows, valid, jac, exact = [], [], [], []
    for x, r in zip(items, out.results):
        s = r.samples[0]
        text = s.text
        gt_json = as_json(x["gt"])
        gen_json = as_json(text)
        row = {"tag": tag, "label": x["label"], "task_run_id": x["conv"]["task_run_id"], "turn": x["turn"],
               "finish_reason": s.finish_reason, "exact": text.strip() == x["gt"].strip(), "gt_json": gt_json is not None}
        exact.append(row["exact"])
        if gt_json is not None:
            row["valid_json"] = gen_json is not None
            valid.append(row["valid_json"])
            gk, pk = top_keys(gt_json), top_keys(gen_json)
            if gk or pk:
                row["key_jaccard"] = len(gk & pk) / len(gk | pk) if gen_json is not None else 0.0
                jac.append(row["key_jaccard"])
        row["gen_chars"], row["gt_chars"] = len(text), len(x["gt"])
        rows.append(row)
    metrics = {
        "eval_gen/valid_json_rate": sum(valid) / len(valid) if valid else float("nan"),
        "eval_gen/key_jaccard": sum(jac) / len(jac) if jac else float("nan"),
        "eval_gen/exact_match_rate": sum(exact) / len(exact),
        "eval_gen/n": len(rows),
        "eval_gen/n_json": len(valid),
    }
    return metrics, rows


def closed_loop(tr, eval_convs: list[dict], tag: str) -> list[dict]:
    """Write state with one tool, read it back with another; pass if the read reflects the write."""
    ctxs = sorted([c for c in eval_convs if len(c["turns"]) >= 4], key=lambda c: c["n_tokens"])[:3]
    trials = []
    for i, c in enumerate(ctxs):
        nonce = f"{h('cl', tag, i) % 10**8:08d}"
        base = c["messages"][: 1 + 2 * 4]  # system + first 4 call/response pairs
        trials.append({
            "check": "scratchpad_remember_then_search", "ctx": c["task_run_id"], "base": base,
            "write": {"command": "call scout-scratchpad-remember " + json.dumps({
                "key": f"pattern:research:simcheck-{nonce}",
                "content": f"Simulator check {nonce}: the checkout retry budget is 7 attempts; owner team-{nonce[::-1]}.",
                "expires_at": "2027-01-08T00:00:00Z"}), "context": "Saving this finding for later runs."},
            "read": {"command": "call scout-scratchpad-search " + json.dumps({"query": f"simcheck-{nonce}"}),
                     "context": "Check the note saved earlier in this run."},
            "tool": "mcp__posthog__exec", "expect": [f"simcheck-{nonce}", "7 attempts"],
        })
        trials.append({
            "check": "bash_write_then_cat", "ctx": c["task_run_id"], "base": base,
            "write": {"command": f"cat > /tmp/simcheck_{nonce}.txt <<'EOF'\nowner=team-{nonce[::-1]}\nretries=7\nEOF\necho written"},
            "read": {"command": f"cat /tmp/simcheck_{nonce}.txt"},
            "tool": "Bash", "expect": [f"owner=team-{nonce[::-1]}", "retries=7"],
        })

    def call(tool, args):
        return f"[AGENT_TOOL_CALL name={tool}]\n" + json.dumps(args, separators=(",", ":"), ensure_ascii=False)

    w = tr.sample([{"messages": t["base"] + [{"role": "user", "content": call(t["tool"], t["write"])}]} for t in trials],
                  max_tokens=256, temperature=0.0, thinking="off").result()
    for t, r in zip(trials, w.results):
        t["write_response"] = r.samples[0].text
    rd = tr.sample([{"messages": t["base"] + [{"role": "user", "content": call(t["tool"], t["write"])},
                                               {"role": "assistant", "content": t["write_response"]},
                                               {"role": "user", "content": call(t["tool"], t["read"])}]} for t in trials],
                   max_tokens=256, temperature=0.0, thinking="off").result()
    out = []
    for t, r in zip(trials, rd.results):
        text = r.samples[0].text
        out.append({"tag": tag, "check": t["check"], "ctx": t["ctx"], "write": t["write"]["command"],
                    "write_response": t["write_response"], "read": t["read"]["command"], "read_response": text,
                    "pass": all(e in text for e in t["expect"])})
    return out


def main() -> None:
    global EPOCHS, EVAL_EVERY_EPOCH  # set from --epochs / --eval-every
    ap = argparse.ArgumentParser()
    ap.add_argument("--dataset", default=str(DATASET))
    ap.add_argument("--eval-dataset", default=None, help="eval split from another build of the same runs (e.g. windows), "
                                                         "to score A and B on the same held-out sequences")
    ap.add_argument("--run-dir", default=None)
    ap.add_argument("--epochs", type=int, default=EPOCHS)
    ap.add_argument("--eval-every", type=float, default=EVAL_EVERY_EPOCH, help="epochs between full held-out evals")
    ap.add_argument("--export-name", default="posthog-env-sim-qwen35-4b", help="name of the exported LoRA artifact")
    ap.add_argument("--dry-run", action="store_true", help="render and report stats, then close without training")
    ap.add_argument("--attach", default=None, help="continue a parked/ready trainer of this run (same --run-dir) at its step")
    args = ap.parse_args()
    EPOCHS, EVAL_EVERY_EPOCH = args.epochs, args.eval_every

    ds = Path(args.dataset)
    run_dir = Path(args.run_dir or ds.parent / f"run-{time.strftime('%Y%m%dT%H%M%SZ', time.gmtime())}")
    run_dir.mkdir(parents=True, exist_ok=True)
    logf = open(run_dir / "train.log", "a")

    def log(msg: str) -> None:
        line = f"[{time.strftime('%H:%M:%S', time.gmtime())}] {msg}"
        print(line, flush=True)
        logf.write(line + "\n")
        logf.flush()

    metrics_f = open(run_dir / "metrics.jsonl", "a")
    train, evals = load(ds / "train.jsonl"), load(Path(args.eval_dataset or ds) / "eval.jsonl")
    assert not ({c["team"] for c in train} & {c["team"] for c in evals}), "team leakage"

    # Budget from estimated tokens (conservative chars/3, capped at a rendered sequence): train twice, every eval pass, generation.
    n_eval_passes = 1 + round(EPOCHS / EVAL_EVERY_EPOCH)
    t_train = sum(min(c["est_tokens"], SEQ_EST) for c in train)
    t_eval = sum(min(c["est_tokens"], SEQ_EST) for c in evals)
    t_gen = 2 * (GEN_N + 12) * 20_000
    literal = HEADROOM * EPOCHS * (t_train + t_eval) * PRICE_PER_TOKEN
    planned = (EPOCHS * t_train + n_eval_passes * t_eval + t_gen) * PRICE_PER_TOKEN
    max_cost = round(max(literal, HEADROOM * planned), 2)
    log(f"est tokens train={t_train:,} eval={t_eval:,}; literal cap ${literal:.2f}, planned ${planned:.2f} -> max_cost_usd ${max_cost}")

    client = Grad(api_key=os.environ.get("GRADIATED_API_KEY") or os.environ["AI_GATEWAY_GRADIATED_API_KEY"], timeout=60)
    tr = client.trainers.get(args.attach) if args.attach else client.trainers.create(
        MODEL,
        max_cost_usd=max_cost,
        adapter=adapters.LoRA(32, alpha=64),
        idle_timeout_s=900,
        autosave_every=50,
        name="posthog-env-sim-sft",
        idempotency_key=f"{SEED}-{run_dir.name}",
    )
    log(f"trainer {tr.id} {tr.raw.get('console_url', '')}")
    (run_dir / "trainer.json").write_text(json.dumps({"id": tr.id, "console_url": tr.raw.get("console_url"), "max_cost_usd": max_cost}))
    try:
        if tr.status != "parked":  # a parked trainer wakes on its first op (the render below)
            tr.wait_ready(timeout_s=1800)
        rstats = {"train": render_all(tr, train, log), "eval": render_all(tr, evals, log)}
        train = [c for c in train if "drop" not in c and c["n_trained"] > 0]
        evals = [c for c in evals if "drop" not in c and c["n_trained"] > 0]
        st_train, st_eval = split_stats("train", train), split_stats("eval", evals)
        eval_tool_turns = collections.Counter(l for c in evals for a, b, l, k in c["spans"] if k)
        top_tools = [t for t, _ in eval_tool_turns.most_common(12)]
        steps = plan_steps(train)
        total_steps = len(steps)
        eval_after = sorted({max(1, math.ceil(k / round(EPOCHS / EVAL_EVERY_EPOCH) * total_steps)) for k in range(1, round(EPOCHS / EVAL_EVERY_EPOCH) + 1)})
        stats = {"render": rstats, "train": st_train, "eval": st_eval, "top_eval_tools": top_tools,
                 "total_steps": total_steps, "eval_after_steps": eval_after,
                 "traces_per_step_mean": sum(len(s["convs"]) for s in steps) / total_steps,
                 "max_cost_usd": max_cost,
                 "real_planned_cost_usd": (EPOCHS * st_train["total_tokens"] + n_eval_passes * st_eval["total_tokens"]) * PRICE_PER_TOKEN}
        (run_dir / "stats.json").write_text(json.dumps(stats, indent=2))
        log("PRE-TRAINING STATS\n" + json.dumps(stats, indent=2))
        if args.dry_run:
            return

        gen_items = pick_generation_items(evals)
        log(f"generation set: {len(gen_items)} items, {sum(x['json'] for x in gen_items)} JSON, labels {collections.Counter(x['label'] for x in gen_items)}")

        def emit(m: dict, step: int) -> None:
            clean = {k: v for k, v in m.items() if isinstance(v, (int, float)) and math.isfinite(v)}
            tr.log_metrics(clean, step=step)
            metrics_f.write(json.dumps({"step": step, "t": time.time(), **m}) + "\n")
            metrics_f.flush()

        start = int(tr.refresh().raw.get("step") or 0) if args.attach else 0
        prev = json.loads((run_dir / "results.json").read_text()) if args.attach and (run_dir / "results.json").exists() else None
        if prev:  # keep step-0 baselines and earlier evals; continue the deterministic plan after the trainer's step
            results = {**prev, "trainer": tr.id, "stats": stats}
            best = (min(e["eval/nll"] for e in prev["evals"]), prev.get("best_so_far"))
            log(f"attached to {tr.id} at step {start}; best so far {best[0]:.4f}")
        trained_cum, t_last = 0, time.time()
        if not prev:
            results = {"trainer": tr.id, "stats": stats, "evals": [], "gen": {}, "closed_loop": {}}
            m0 = evaluate(tr, evals, top_tools)
            emit(m0, 0)
            results["evals"].append({"step": 0, **m0})
            log(f"step 0 eval/nll {m0['eval/nll']:.4f} ppl {m0['eval/ppl']:.3f}")
            g0, rows0 = generation_eval(tr, gen_items, "step0")
            emit(g0, 0)
            cl0 = closed_loop(tr, evals, "step0")
            results["gen"]["step0"], results["closed_loop"]["step0"] = g0, [{k: v for k, v in r.items()} for r in cl0]
            (run_dir / "generations_step0.json").write_text(json.dumps(rows0, indent=2))
            log(f"step 0 gen {g0}; closed-loop pass {sum(r['pass'] for r in cl0)}/{len(cl0)}")
            best = (m0["eval/nll"], None)
        for idx, st in enumerate(steps):
            step_trained = sum(c["n_trained"] for c in st["convs"])
            if idx < start:  # already applied by the attached trainer
                trained_cum += step_trained
                continue
            step_tokens = sum(c["n_tokens"] for c in st["convs"])
            scale = 1.0 / step_trained
            fbs = [tr.forward_backward([datum(c) for c in mb], loss=losses.CrossEntropy(scale=scale)) for mb in pack(st["convs"], MICRO_TOKENS)]
            lr = lr_at(idx, total_steps)
            os_ = tr.optim_step(optim.AdamW(lr=lr, weight_decay=0.01, grad_clip=1.0)).result()
            loss_sum = sum(f.result().loss_sum for f in fbs)
            wsum = sum(f.result().weight_sum for f in fbs)
            now = time.time()
            trained_cum += step_trained
            train_loss = loss_sum / wsum
            m = {"train/loss": train_loss, "train/ppl": math.exp(train_loss), "train/grad_norm": os_.grad_norm or 0.0,
                 "train/lr": lr, "train/epoch": st["epoch"] + st["epoch_pos"], "train/step_tokens": step_tokens,
                 "train/step_trained_tokens": step_trained, "train/trained_tokens": trained_cum,
                 "train/traces": len(st["convs"]), "train/tok_per_sec": step_tokens / max(1e-6, now - t_last)}
            t_last = now
            step = idx + 1
            emit(m, step)
            log(f"step {step}/{total_steps} ep {m['train/epoch']:.3f} loss {train_loss:.4f} gn {m['train/grad_norm']:.3f} lr {lr:.2e} {len(st['convs'])} traces {m['train/tok_per_sec']:.0f} tok/s")
            if step in eval_after:
                me = evaluate(tr, evals, top_tools)
                emit(me, step)
                results["evals"].append({"step": step, "epoch": m["train/epoch"], **me})
                log(f"step {step} eval/nll {me['eval/nll']:.4f} ppl {me['eval/ppl']:.3f}")
                if me["eval/nll"] < best[0]:
                    ck = tr.save_state(name=f"posthog-env-sim-best-s{step}", metadata={"step": step, "eval_nll": me["eval/nll"]}).result().checkpoint
                    best = (me["eval/nll"], {"step": step, "checkpoint": ck.id})
                    results["best_so_far"] = best[1]
                    log(f"  new best -> checkpoint {ck.id}")
                t_last = time.time()
            (run_dir / "results.json").write_text(json.dumps(results, indent=2, default=str))
        results["best"] = {"eval_nll": best[0], **(best[1] or {})}
        gF, rowsF = generation_eval(tr, gen_items, "final")
        emit(gF, total_steps)
        clF = closed_loop(tr, evals, "final")
        results["gen"]["final"], results["closed_loop"]["final"] = gF, clF
        log(f"final gen {gF}; closed-loop pass {sum(r['pass'] for r in clF)}/{len(clF)}")
        art = tr.export(args.export_name).result().artifact
        results["artifact"] = getattr(art, "ref", None) or getattr(art, "id", None) or str(art)
        log(f"exported {results['artifact']}")
        step0_f = run_dir / "generations_step0.json"
        (run_dir / "generations.json").write_text(json.dumps((json.loads(step0_f.read_text()) if step0_f.exists() else []) + rowsF, indent=2))
        results["usage"] = dict(tr.usage())
        (run_dir / "results.json").write_text(json.dumps(results, indent=2, default=str))
        log(f"usage {results['usage']}")
    finally:
        tr.close()
        log(f"closed trainer {tr.id}")


if __name__ == "__main__":
    main()
