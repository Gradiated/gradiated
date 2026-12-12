"""Probe how the trained simulator mocks tool calls: fidelity, collapse and sampling variability.

Opens one sample-only session and hot-swaps the base model and the exported LoRA. On held-out
calls from unseen teams (stratified by tool) it runs:

  greedy    temperature 0: fidelity to the real response (similarity, first line, exact, JSON)
  sampled   temperature 1, 8 samples: within-call diversity and best-of-8 fidelity
  swap      greedy with another call of the same tool in the same context: does the output follow the call?

Collapse diagnostics: cross-call similarity of outputs vs. of the real responses, copying of an earlier
response in the context, verbatim overlap with training responses, compressibility (repetition loops),
and length cut-offs.

Writes .agents/runtime/learning-env/probe/{outputs.json,summary.json,report.md} (private; ignored).
Usage: python probe.py [--artifact NAME@VERSION] [--per-tool 4] [--max-cost 8]
"""
from __future__ import annotations

import argparse
import collections
import difflib
import itertools
import json
import math
import os
import statistics
import zlib
from pathlib import Path

from grad import Grad

from train import DATASET, as_json, category, h, load, top_keys

OUT = DATASET.parent / "probe"
MAX_GT_CHARS = 3000
MAX_TOKENS = 1024
N_SAMPLES = 8
SIM_CHARS = 2500
SHINGLE, STRIDE = 40, 10


def sim(a: str, b: str) -> float:
    a, b = a[:SIM_CHARS], b[:SIM_CHARS]
    if not a and not b:
        return 1.0
    return difflib.SequenceMatcher(None, a, b, autojunk=False).ratio()


def first_line(s: str) -> str:
    return s.strip().split("\n", 1)[0].strip()


def compress_ratio(s: str) -> float:
    return len(zlib.compress(s.encode())) / max(1, len(s.encode())) if len(s) >= 200 else float("nan")


def mean(xs):
    xs = [x for x in xs if x is not None and not (isinstance(x, float) and math.isnan(x))]
    return sum(xs) / len(xs) if xs else float("nan")


def spearman(xs, ys):
    def ranks(v):
        order = sorted(range(len(v)), key=lambda i: v[i])
        r = [0.0] * len(v)
        for rank, i in enumerate(order):
            r[i] = rank
        return r
    if len(xs) < 3:
        return float("nan")
    rx, ry = ranks(xs), ranks(ys)
    mx, my = mean(rx), mean(ry)
    num = sum((a - mx) * (b - my) for a, b in zip(rx, ry))
    den = math.sqrt(sum((a - mx) ** 2 for a in rx) * sum((b - my) ** 2 for b in ry))
    return num / den if den else float("nan")


class _Null:
    def __enter__(self):
        return None

    def __exit__(self, *exc):
        return False


class TrainIndex:
    """Hashed 40-char shingles of every training response (stride 10)."""

    def __init__(self, train):
        self.keys = set()
        for c in train:
            for k in range(len(c["turns"])):
                text = c["messages"][2 + 2 * k]["content"]
                for i in range(0, max(0, len(text) - SHINGLE + 1), STRIDE):
                    self.keys.add(hash(text[i : i + SHINGLE]))

    def coverage(self, text: str) -> float:
        """Fraction of characters inside some shingle also seen in training."""
        if len(text) < SHINGLE:
            return float("nan")
        hit = bytearray(len(text))
        for i in range(len(text) - SHINGLE + 1):
            if hash(text[i : i + SHINGLE]) in self.keys:
                hit[i : i + SHINGLE] = b"\x01" * SHINGLE
        return sum(hit) / len(text)


def pick_probes(evals, per_tool: int) -> list[dict]:
    cands = collections.defaultdict(list)
    for c in evals:
        for k, t in enumerate(c["turns"]):
            gt = c["messages"][2 + 2 * k]["content"]
            limit = 8000 if t["label"] == "posthog.scout-scratchpad-search" else MAX_GT_CHARS  # its dumps are long
            if not t["mask"] and len(gt) <= limit:
                cands[t["label"]].append({"conv": c, "turn": k, "label": t["label"], "gt": gt})
    labels = sorted(cands, key=lambda l: -len(cands[l]))[:12]
    if "posthog.scout-scratchpad-search" not in labels:
        labels.append("posthog.scout-scratchpad-search")
    probes = []
    for label in labels:
        seen = set()
        for x in sorted(cands[label], key=lambda x: h("probe", x["conv"]["task_run_id"], x["turn"])):
            if x["conv"]["task_run_id"] in seen:
                continue
            seen.add(x["conv"]["task_run_id"])
            probes.append(x)
            if len(seen) == per_tool:
                break
    return probes


def prompt(x, call_from=None) -> list[dict]:
    msgs = x["conv"]["messages"][: 2 + 2 * x["turn"]]
    if call_from is not None:  # same context and preceding text, another call of the same tool
        own = msgs[-1]["content"]
        other = call_from["conv"]["messages"][1 + 2 * call_from["turn"]]["content"]
        cut = own.rfind("[AGENT_TOOL_CALL")
        msgs = msgs[:-1] + [{"role": "user", "content": own[:cut] + other[other.rfind("[AGENT_TOOL_CALL"):]}]
    return msgs


def context_copy(x, text: str) -> float:
    """Highest similarity of text to any earlier tool response in the context."""
    best = 0.0
    for k in range(x["turn"]):
        prev = x["conv"]["messages"][2 + 2 * k]["content"]
        m = difflib.SequenceMatcher(None, text[:SIM_CHARS], prev[:SIM_CHARS], autojunk=False)
        if m.real_quick_ratio() > best and m.quick_ratio() > best:
            best = max(best, m.ratio())
    return best


def score(x, text: str, finish: str, index: TrainIndex) -> dict:
    gt = x["gt"]
    gj, oj = as_json(gt), as_json(text)
    row = {
        "sim_gt": sim(text, gt),
        "exact": text.strip() == gt.strip(),
        "first_line": first_line(text) == first_line(gt),
        "len_ratio": (len(text) + 1) / (len(gt) + 1),
        "cut": finish == "length",
        "compress": compress_ratio(text),
        "copy_ctx": context_copy(x, text),
        "train_cov": index.coverage(text),
    }
    if gj is not None:
        row["valid_json"] = oj is not None
        gk, ok = top_keys(gj), top_keys(oj)
        if gk or ok:
            row["key_jaccard"] = len(gk & ok) / len(gk | ok) if oj is not None else 0.0
    return row


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--artifact", default="posthog-env-sim-qwen35-4b@2026-12-09-1")
    ap.add_argument("--per-tool", type=int, default=4)
    ap.add_argument("--max-cost", type=float, default=8.0)
    args = ap.parse_args()
    OUT.mkdir(parents=True, exist_ok=True)
    train, evals = load(DATASET / "train.jsonl"), load(DATASET / "eval.jsonl")
    probes = pick_probes(evals, args.per_tool)
    print(f"{len(probes)} probes: {collections.Counter(p['label'] for p in probes)}", flush=True)
    index = TrainIndex(train)
    print(f"train shingle index: {len(index.keys):,}", flush=True)

    # Real-response baselines for the collapse diagnostics.
    gt_rows = [{"copy_ctx": context_copy(x, x["gt"]), "train_cov": index.coverage(x["gt"]), "compress": compress_ratio(x["gt"])} for x in probes]
    by_label = collections.defaultdict(list)
    for i, x in enumerate(probes):
        by_label[x["label"]].append(i)
    swap_of = {}
    for label, idx in by_label.items():
        for j, i in enumerate(idx):
            if len(idx) > 1 and category(label) != "state_ack":
                swap_of[i] = idx[(j + 1) % len(idx)]

    client = Grad(api_key=os.environ.get("GRADIATED_API_KEY") or os.environ["AI_GATEWAY_GRADIATED_API_KEY"], timeout=120)
    weights = {"base": "base", "sft": f"artifact:{args.artifact}"}
    outputs = {}
    for name in weights:  # resume: raw outputs are saved per model as soon as they arrive
        raw = OUT / f"raw-{name}.json"
        if raw.exists():
            o = json.loads(raw.read_text())
            o["swap"] = {int(k): v for k, v in o["swap"].items()}
            outputs[name] = o
    usage = {}
    todo = [n for n in weights if n not in outputs]
    with (client.trainers.open_sampler(model="qwen/qwen3.5-4b", max_cost_usd=args.max_cost, name="posthog-env-sim-probe") if todo else _Null()) as sampler:
        if todo:
            sampler.wait_ready(timeout_s=3600)
        for name in todo:
            w = weights[name]
            g = sampler.sample([{"messages": prompt(x)} for x in probes], max_tokens=MAX_TOKENS, temperature=0.0, thinking="off", weights=w)
            s = sampler.sample([{"messages": prompt(x)} for x in probes], max_tokens=MAX_TOKENS, num_samples=N_SAMPLES, temperature=1.0, seed=7, thinking="off", weights=w)
            sw_idx = sorted(swap_of)
            sw = sampler.sample([{"messages": prompt(probes[i], call_from=probes[swap_of[i]])} for i in sw_idx], max_tokens=MAX_TOKENS, temperature=0.0, thinking="off", weights=w)
            gr, sr, swr = g.result(), s.result(), sw.result()
            outputs[name] = {
                "greedy": [(r.samples[0].text, r.samples[0].finish_reason) for r in gr.results],
                "sampled": [[(t.text, t.finish_reason) for t in r.samples] for r in sr.results],
                "swap": {i: (r.samples[0].text, r.samples[0].finish_reason) for i, r in zip(sw_idx, swr.results)},
            }
            (OUT / f"raw-{name}.json").write_text(json.dumps(outputs[name]))
            print(f"{name}: sampled", flush=True)
        if todo:
            usage = dict(sampler.usage())

    summary = {"probes": len(probes), "labels": dict(collections.Counter(p["label"] for p in probes)), "usage": usage, "models": {}}
    rows_out = []
    for name in weights:
        o = outputs[name]
        per = []
        for i, x in enumerate(probes):
            text, fin = o["greedy"][i]
            g = score(x, text, fin, index)
            samples = o["sampled"][i]
            texts = [t for t, _ in samples]
            pair = [sim(a, b) for a, b in itertools.combinations(texts, 2)]
            ssc = [score(x, t, f, index) for t, f in samples]
            row = {"i": i, "label": x["label"], "category": category(x["label"]), "greedy": g,
                   "distinct_frac": len(set(t.strip() for t in texts)) / len(texts),
                   "pairwise_sim": mean(pair),
                   "sample_sim_gt_mean": mean([r["sim_gt"] for r in ssc]),
                   "sample_sim_gt_best": max(r["sim_gt"] for r in ssc),
                   "sample_exact_any": any(r["exact"] for r in ssc),
                   "sample_cut_frac": mean([r["cut"] for r in ssc]),
                   "sample_len_cv": (statistics.pstdev([len(t) for t in texts]) / max(1, mean([len(t) for t in texts])))}
            if i in o["swap"]:
                st, sf = o["swap"][i]
                row["swap_sim_to_own_output"] = sim(st, text)
                row["swap_changed"] = st.strip() != text.strip()
            per.append(row)
            rows_out.append({"model": name, **row, "greedy_text": text, "samples": texts[:3], "swap_text": o["swap"].get(i, (None,))[0]})
        # Cross-call collapse: similarity of greedy outputs across different calls of a tool vs. of the real responses.
        cross_out, cross_gt = [], []
        for label, idx in by_label.items():
            for a, b in itertools.combinations(idx, 2):
                cross_out.append(sim(o["greedy"][a][0], o["greedy"][b][0]))
                cross_gt.append(sim(probes[a]["gt"], probes[b]["gt"]))
        G = [r["greedy"] for r in per]
        m = {
            "greedy/sim_gt": mean([r["sim_gt"] for r in G]),
            "greedy/exact": mean([r["exact"] for r in G]),
            "greedy/first_line_match": mean([r["first_line"] for r in G]),
            "greedy/valid_json": mean([r.get("valid_json") for r in G]),
            "greedy/key_jaccard": mean([r.get("key_jaccard") for r in G]),
            "greedy/len_ratio_median": statistics.median(r["len_ratio"] for r in G),
            "greedy/cut_at_max_tokens": mean([r["cut"] for r in G]),
            "collapse/cross_call_sim_outputs": mean(cross_out),
            "collapse/cross_call_sim_real": mean(cross_gt),
            "collapse/copy_ctx_ge_0.9": mean([r["copy_ctx"] >= 0.9 for r in G]),
            "collapse/copy_ctx_ge_0.9_real": mean([r["copy_ctx"] >= 0.9 for r in gt_rows]),
            "collapse/train_cov": mean([r["train_cov"] for r in G]),
            "collapse/train_cov_real": mean([r["train_cov"] for r in gt_rows]),
            "collapse/compress": mean([r["compress"] for r in G]),
            "collapse/compress_real": mean([r["compress"] for r in gt_rows]),
            "collapse/swap_changed": mean([r.get("swap_changed") for r in per]),
            "collapse/swap_sim_to_own_output": mean([r.get("swap_sim_to_own_output") for r in per]),
            "var/distinct_frac": mean([r["distinct_frac"] for r in per]),
            "var/pairwise_sim": mean([r["pairwise_sim"] for r in per]),
            "var/sample_len_cv": mean([r["sample_len_cv"] for r in per]),
            "var/sample_sim_gt_mean": mean([r["sample_sim_gt_mean"] for r in per]),
            "var/sample_sim_gt_best": mean([r["sample_sim_gt_best"] for r in per]),
            "var/sample_exact_any": mean([r["sample_exact_any"] for r in per]),
            "var/sample_cut_frac": mean([r["sample_cut_frac"] for r in per]),
            "calib/spearman_agreement_vs_greedy_sim_gt": spearman([r["pairwise_sim"] for r in per], [r["greedy"]["sim_gt"] for r in per]),
        }
        tools = {}
        for label, idx in by_label.items():
            rs = [per[i] for i in idx]
            tools[label] = {
                "category": category(label), "n": len(rs),
                "greedy_sim_gt": mean([r["greedy"]["sim_gt"] for r in rs]),
                "first_line": mean([r["greedy"]["first_line"] for r in rs]),
                "exact": mean([r["greedy"]["exact"] for r in rs]),
                "distinct_frac": mean([r["distinct_frac"] for r in rs]),
                "pairwise_sim": mean([r["pairwise_sim"] for r in rs]),
                "best_of_8_sim_gt": mean([r["sample_sim_gt_best"] for r in rs]),
                "cross_call_sim": mean([sim(o["greedy"][a][0], o["greedy"][b][0]) for a, b in itertools.combinations(idx, 2)]),
                "cross_call_sim_real": mean([sim(probes[a]["gt"], probes[b]["gt"]) for a, b in itertools.combinations(idx, 2)]),
            }
        summary["models"][name] = {"metrics": m, "tools": tools}
    (OUT / "summary.json").write_text(json.dumps(summary, indent=2))
    (OUT / "outputs.json").write_text(json.dumps({"probes": [{"label": x["label"], "task_run_id": x["conv"]["task_run_id"], "turn": x["turn"],
                                                              "call": x["conv"]["messages"][1 + 2 * x["turn"]]["content"].rsplit("[AGENT_TOOL_CALL", 1)[-1],
                                                              "gt": x["gt"]} for x in probes], "rows": rows_out}, indent=2))
    print(json.dumps(summary, indent=2))


if __name__ == "__main__":
    main()
