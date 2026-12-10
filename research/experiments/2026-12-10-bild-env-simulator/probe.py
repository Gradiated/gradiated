#!/usr/bin/env python3
"""Fidelity, collapse, variability, calibration, and closed-loop probe for the Bild AI
environment simulator — directly comparable to the sister PostHog Signals investigation
(Gradiated/gradiated PR #259, research/experiments/2026-12-09-posthog-env-simulator/probe.py).

Runs one sample-only Grad session per model family, switching weights="base" vs
weights="artifact:..." (or "checkpoint:..."). On 48 held-out calls from unseen users
(4 calls x 12 most frequent tools, each from a distinct conversation):
  - greedy:    T=0.0, 1 sample
  - sampled:   T=1.0, 8 samples, seed=7
  - call-swap: T=0.0, same context & preceding text, call replaced by another probe of same tool
               (skips deterministic state/ack tools)
  - closed-loop write->read nonce checks: 3 unseen-user contexts x 3 write->read pairs
               (edit_doors->get_doors, add_hardware_items->get_hardware_sets,
                create_hardware_sets->get_hardware_sets)

Raw outputs (containing private trace text) stay strictly under .agents/runtime/bild-env-sim-probe/
(gitignored, mode 600). Only aggregate non-PII metrics are written to summary-aggregate.json.
"""
from __future__ import annotations

import argparse
import collections
import difflib
import hashlib
import itertools
import json
import math
import os
import re
import statistics
import sys
import zlib
from pathlib import Path
from typing import Any

sys.path.insert(0, "/root/grad/sdks/python")
from grad import Grad  # noqa: E402

RUNTIME_ROOT = Path(".agents/runtime/bild-env-sim-probe")
MAX_GT_CHARS = 3000
LONG_TOOL_LIMIT = 4500
LONG_TOOLS = {"get_doors", "get_hardware_sets"}
LIST_TOOLS = {"get_doors", "get_hardware_sets", "search_hardware_sku"}
MAX_TOKENS = 1024
N_SAMPLES = 8
SIM_CHARS = 2500
SHINGLE, STRIDE = 40, 10

TOOL_CATEGORY: dict[str, str] = {
    # Deterministic state/ack (writes, confirmations)
    "update_todo": "state_ack",
    "configure_hardware_item": "state_ack",
    "edit_doors": "state_ack",
    "edit_hardware_sets": "state_ack",
    "append_memory": "state_ack",
    "search_and_replace": "state_ack",
    "create_hardware_sets": "state_ack",
    "add_hardware_items": "state_ack",
    "delete_hardware_items": "state_ack",
    "create_doors": "state_ack",
    "delete_doors": "state_ack",
    "price_hardware_item": "state_ack",
    "plan_todos": "state_ack",
    # DB / catalog lookup
    "search_hardware_sku": "lookup",
    "inspect_hardware_config": "lookup",
    "get_doors": "lookup",
    "list_available_catalogs": "lookup",
    "get_hardware_sets": "lookup",
    "validate_door_configuration": "lookup",
    "get_door_configurator_options": "lookup",
    "inspect_hardware_finish_tables": "lookup",
    "list_canonical_hardware_item_types": "lookup",
    "list_hardware_configuration_issues": "lookup",
    "query_export_summary": "lookup",
    "browse_hardware_manufacturers": "lookup",
    "lookup_brand_conglomerates": "lookup",
    # Open-ended / user
    "ask_user": "open_user",
    "search_document": "open_user",
    "query_catalog_pdf": "open_user",
    "query_catalog_pdfs": "open_user",
    "read_document_page": "open_user",
    "read_wiki_page": "open_user",
}


def category(tool: str) -> str:
    return TOOL_CATEGORY.get(tool, "lookup")


def h(*parts: Any) -> str:
    return hashlib.sha256(":".join(str(p) for p in parts).encode()).hexdigest()


def load_grad_key() -> str:
    for k in ("GRADIATED_API_KEY", "GRAD_API_KEY", "AI_GATEWAY_GRADIATED_API_KEY"):
        if os.environ.get(k):
            return os.environ[k].strip()
    for env_path in (Path("/root/workspace/.env"), Path(".env")):
        if env_path.exists():
            for line in env_path.read_text(encoding="utf-8").splitlines():
                if line.strip().startswith("AI_GATEWAY_GRADIATED_API_KEY="):
                    return line.split("=", 1)[1].strip().strip("\"'")
    raise RuntimeError("Missing Grad API key")


def sim(a: str, b: str) -> float:
    a, b = a[:SIM_CHARS], b[:SIM_CHARS]
    if not a and not b:
        return 1.0
    return difflib.SequenceMatcher(None, a, b, autojunk=False).ratio()


def first_line(s: str) -> str:
    return s.strip().split("\n", 1)[0].strip()


def as_json(s: str) -> Any:
    s = s.strip()
    if not s or s[0] not in "{[":
        return None
    try:
        return json.loads(s)
    except Exception:
        return None


def top_keys(obj: Any) -> set[str]:
    return set(obj.keys()) if isinstance(obj, dict) else set()


def compress_ratio(s: str) -> float:
    b = s.encode("utf-8", errors="ignore")
    return len(zlib.compress(b)) / max(1, len(b)) if len(b) >= 200 else float("nan")


def is_rep_loop(text: str, finish: str) -> bool:
    r = compress_ratio(text)
    return finish == "length" and (not math.isnan(r)) and r < 0.15


def mean(xs) -> float:
    vals = [float(x) for x in xs if x is not None and not (isinstance(x, float) and math.isnan(x))]
    return sum(vals) / len(vals) if vals else float("nan")


def spearman(xs: list[float], ys: list[float]) -> float:
    pairs = [(x, y) for x, y in zip(xs, ys) if not (math.isnan(x) or math.isnan(y))]
    if len(pairs) < 3:
        return float("nan")
    a, b = [p[0] for p in pairs], [p[1] for p in pairs]

    def ranks(v: list[float]) -> list[float]:
        # Average ranks for ties
        order = sorted(range(len(v)), key=lambda i: v[i])
        r = [0.0] * len(v)
        i = 0
        while i < len(v):
            j = i
            while j + 1 < len(v) and v[order[j + 1]] == v[order[i]]:
                j += 1
            avg_r = (i + j) / 2.0
            for k in range(i, j + 1):
                r[order[k]] = avg_r
            i = j + 1
        return r

    rx, ry = ranks(a), ranks(b)
    mx, my = mean(rx), mean(ry)
    num = sum((u - mx) * (v - my) for u, v in zip(rx, ry))
    den = math.sqrt(sum((u - mx) ** 2 for u in rx) * sum((v - my) ** 2 for v in ry))
    return num / den if den else float("nan")


def extract_row_count(tool: str, text: str) -> int | None:
    if tool in ("get_doors", "get_hardware_sets"):
        j = as_json(text)
        if isinstance(j, dict):
            d = j.get("data")
            if isinstance(d, list):
                return len(d)
            if isinstance(d, dict):
                return len(d)
            if isinstance(j.get("returned_count"), int):
                return j["returned_count"]
        return None
    if tool == "search_hardware_sku":
        if "no results" in text.lower() or "0 of 0" in text.lower():
            return 0
        hits = re.findall(r"(?m)^\s*-\s+\*\*", text)
        return len(hits)
    return None


class TrainIndex:
    """Hashed 40-char shingles (stride 10) over all training responses + longest verbatim run."""

    def __init__(self, train_rows: list[dict[str, Any]]):
        self.keys: set[int] = set()
        self.texts_by_shingle: dict[int, list[str]] = collections.defaultdict(list)
        for c in train_rows:
            if c.get("end_user") == "synthetic_trainer":
                continue
            n_turns = len(c["turn_tool_names"])
            for k in range(n_turns):
                text = c["messages"][2 + 2 * k]["content"]
                for i in range(0, max(0, len(text) - SHINGLE + 1), STRIDE):
                    sh = hash(text[i : i + SHINGLE])
                    self.keys.add(sh)
                    if len(self.texts_by_shingle[sh]) < 2:
                        self.texts_by_shingle[sh].append(text)

    def coverage_and_longest_run(self, text: str) -> tuple[float, int]:
        if len(text) < SHINGLE:
            return float("nan"), 0
        hit = bytearray(len(text))
        seed_pos = []
        for i in range(len(text) - SHINGLE + 1):
            sh = hash(text[i : i + SHINGLE])
            if sh in self.keys:
                hit[i : i + SHINGLE] = b"\x01" * SHINGLE
                if len(seed_pos) < 8:
                    seed_pos.append((i, sh))
        cov = sum(hit) / len(text)
        # Longest contiguous covered run (tight upper bound) + exact longest common substring check on top seeds
        longest_cov = 0
        cur = 0
        for b in hit:
            if b:
                cur += 1
                if cur > longest_cov:
                    longest_cov = cur
            else:
                cur = 0
        exact_longest = 0
        checked_texts: set[int] = set()
        for _, sh in seed_pos:
            for t in self.texts_by_shingle.get(sh, ()):
                tid = id(t)
                if tid in checked_texts:
                    continue
                checked_texts.add(tid)
                m = difflib.SequenceMatcher(None, text[:SIM_CHARS], t[:4000], autojunk=False).find_longest_match(
                    0, min(len(text), SIM_CHARS), 0, min(len(t), 4000)
                )
                if m.size > exact_longest:
                    exact_longest = m.size
        return cov, max(exact_longest, min(longest_cov, SHINGLE) if longest_cov >= SHINGLE else 0)


def load_dataset(path: Path) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    train, evals = [], []
    with path.open("r", encoding="utf-8") as f:
        for line in f:
            if not line.strip():
                continue
            r = json.loads(line)
            if r["split"] == "eval":
                evals.append(r)
            else:
                train.append(r)
    return train, evals


def pick_probes(evals: list[dict[str, Any]], per_tool: int = 4, n_tools: int = 12) -> list[dict[str, Any]]:
    cands: dict[str, list[dict[str, Any]]] = collections.defaultdict(list)
    for c in evals:
        for k, (tn, fl) in enumerate(zip(c["turn_tool_names"], c["turn_train_flags"])):
            if not fl:
                continue
            gt = c["messages"][2 + 2 * k]["content"]
            limit = LONG_TOOL_LIMIT if tn in LONG_TOOLS else MAX_GT_CHARS
            if len(gt) <= limit:
                cands[tn].append({"conv": c, "turn": k, "label": tn, "gt": gt})

    # Pick top n_tools by eval candidate count (requiring >= per_tool distinct convs), always ensuring LONG_TOOLS & ask_user included
    eligible = [
        tn for tn, lst in cands.items()
        if len({x["conv"]["id"] for x in lst}) >= per_tool
    ]
    labels = sorted(eligible, key=lambda l: -len(cands[l]))[:n_tools]
    for must in ("get_doors", "get_hardware_sets", "ask_user"):
        if must in eligible and must not in labels:
            labels[-1] = must

    probes = []
    for label in labels:
        seen = set()
        for x in sorted(cands[label], key=lambda x: h("probe", x["conv"]["id"], x["turn"])):
            cid = x["conv"]["id"]
            if cid in seen:
                continue
            seen.add(cid)
            probes.append(x)
            if len(seen) == per_tool:
                break
    return probes


def make_prompt(x: dict[str, Any], call_from: dict[str, Any] | None = None) -> list[dict[str, str]]:
    msgs = list(x["conv"]["messages"][: 2 + 2 * x["turn"]])
    if call_from is not None:
        own = msgs[-1]["content"]
        other = call_from["conv"]["messages"][1 + 2 * call_from["turn"]]["content"]
        cut_own = own.rfind("[AGENT_TOOL_CALL")
        cut_other = other.rfind("[AGENT_TOOL_CALL")
        msgs = msgs[:-1] + [{"role": "user", "content": own[:cut_own] + other[cut_other:]}]
    return msgs


def context_copy(x: dict[str, Any], text: str) -> float:
    best = 0.0
    for k in range(x["turn"]):
        prev = x["conv"]["messages"][2 + 2 * k]["content"]
        m = difflib.SequenceMatcher(None, text[:SIM_CHARS], prev[:SIM_CHARS], autojunk=False)
        if m.real_quick_ratio() > best and m.quick_ratio() > best:
            best = max(best, m.ratio())
    return best


def pick_closed_loop_contexts(evals: list[dict[str, Any]], per_pair: int = 3) -> list[dict[str, Any]]:
    """Pick 3 unseen-user held-out contexts for each of the 3 write->read pairs:
      1. edit_doors -> get_doors
      2. add_hardware_items -> get_hardware_sets
      3. create_hardware_sets -> get_hardware_sets
    """
    cases = []

    # Pair 1: edit_doors -> get_doors (find eval convs with a get_doors turn returning >=1 door with uuid & number)
    p1_cands = []
    for c in sorted(evals, key=lambda r: h("cl1", r["id"])):
        for k, (tn, fl) in enumerate(zip(c["turn_tool_names"], c["turn_train_flags"])):
            if tn != "get_doors" or not fl:
                continue
            j = as_json(c["messages"][2 + 2 * k]["content"])
            if isinstance(j, dict) and isinstance(j.get("data"), list) and j["data"]:
                d0 = j["data"][0]
                if isinstance(d0, dict) and (d0.get("uuid") or d0.get("read_id")) and d0.get("number"):
                    p1_cands.append((c, k, d0))
                    break
        if len(p1_cands) >= per_pair:
            break
    for idx, (c, k, d0) in enumerate(p1_cands):
        nonce = f"HW-NONCE-{idx+1}F7A"
        uid = d0.get("uuid") or d0.get("read_id")
        num = d0.get("number")
        prefix = list(c["messages"][: 3 + 2 * k])  # includes the get_doors assistant reply
        write_call = f'[AGENT_TOOL_CALL name=edit_doors]\n{json.dumps({"door_diffs":[{"uuid":uid,"fields":{"hdw_set":nonce}}]}, separators=(",",":"))}'
        read_call = f'[AGENT_TOOL_CALL name=get_doors]\n{json.dumps({"view":"records","filters":{"field":"number","op":"eq","value":num}}, separators=(",",":"))}'
        cases.append({"pair": "edit_doors->get_doors", "idx": idx, "conv_id": c["id"], "nonce": nonce, "prefix": prefix, "write_call": write_call, "read_call": read_call})

    # Pair 2: add_hardware_items -> get_hardware_sets
    p2_cands = []
    for c in sorted(evals, key=lambda r: h("cl2", r["id"])):
        for k, (tn, fl) in enumerate(zip(c["turn_tool_names"], c["turn_train_flags"])):
            if tn != "get_hardware_sets" or not fl:
                continue
            j = as_json(c["messages"][2 + 2 * k]["content"])
            if isinstance(j, dict) and isinstance(j.get("data"), list) and j["data"]:
                h0 = j["data"][0]
                if isinstance(h0, dict) and h0.get("number"):
                    p2_cands.append((c, k, h0))
                    break
        if len(p2_cands) >= per_pair:
            break
    for idx, (c, k, h0) in enumerate(p2_cands):
        nonce = f"NONCE-SKU-{idx+1}C9B"
        hnum = str(h0.get("number"))
        prefix = list(c["messages"][: 3 + 2 * k])
        write_call = f'[AGENT_TOOL_CALL name=add_hardware_items]\n{json.dumps({"additions":[{"hw_set_number":hnum,"items":[{"name":"Closer - Surface","manufacturer":"LCN","code":nonce,"finish":"689","quantity":1}]}]}, separators=(",",":"))}'
        read_call = f'[AGENT_TOOL_CALL name=get_hardware_sets]\n{json.dumps({"view":"records","filters":{"field":"number","op":"eq","value":hnum}}, separators=(",",":"))}'
        cases.append({"pair": "add_hardware_items->get_hardware_sets", "idx": idx, "conv_id": c["id"], "nonce": nonce, "prefix": prefix, "write_call": write_call, "read_call": read_call})

    # Pair 3: create_hardware_sets -> get_hardware_sets
    p3_cands = []
    for c in sorted(evals, key=lambda r: h("cl3", r["id"])):
        if len(c["turn_tool_names"]) >= 2:
            p3_cands.append(c)
        if len(p3_cands) >= per_pair:
            break
    for idx, c in enumerate(p3_cands):
        nonce = f"HW-NEW-{idx+1}E4D"
        sku_nonce = f"SKU-NEW-{idx+1}E4D"
        prefix = list(c["messages"][:3])  # after turn 0
        write_call = f'[AGENT_TOOL_CALL name=create_hardware_sets]\n{json.dumps({"hardware_sets":[{"number":nonce,"items":[{"name":"Exit Device - Rim","manufacturer":"Von Duprin","code":sku_nonce,"finish":"626","quantity":1}]}]}, separators=(",",":"))}'
        read_call = f'[AGENT_TOOL_CALL name=get_hardware_sets]\n{json.dumps({"view":"records","filters":{"field":"number","op":"eq","value":nonce}}, separators=(",",":"))}'
        cases.append({"pair": "create_hardware_sets->get_hardware_sets", "idx": idx, "conv_id": c["id"], "nonce": sku_nonce, "set_nonce": nonce, "prefix": prefix, "write_call": write_call, "read_call": read_call})

    return cases


def score_one(x: dict[str, Any], text: str, finish: str, index: TrainIndex) -> dict[str, Any]:
    gt = x["gt"]
    gj, oj = as_json(gt), as_json(text)
    cov, longest_run = index.coverage_and_longest_run(text)
    row: dict[str, Any] = {
        "sim_gt": sim(text, gt),
        "exact": text.strip() == gt.strip(),
        "first_line": first_line(text) == first_line(gt),
        "len_ratio": (len(text) + 1) / (len(gt) + 1),
        "cut": finish == "length",
        "compress": compress_ratio(text),
        "rep_loop": is_rep_loop(text, finish),
        "copy_ctx": context_copy(x, text),
        "train_cov": cov,
        "longest_train_run": longest_run,
    }
    if gj is not None:
        row["valid_json"] = oj is not None
        gk, ok = top_keys(gj), top_keys(oj)
        if gk or ok:
            row["key_jaccard"] = len(gk & ok) / len(gk | ok) if oj is not None else 0.0
    rc = extract_row_count(x["label"], text)
    if rc is not None:
        row["row_count"] = rc
    return row


class _Null:
    def __enter__(self):
        return None

    def __exit__(self, *exc):
        return False


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--dataset", required=True, help="Path to packed JSONL dataset")
    ap.add_argument("--base-model", required=True, help="Base model id (e.g. qwen/qwen3.8-27b or qwen/qwen3.5-4b)")
    ap.add_argument("--sft-weights", required=True, help="Weights ref (artifact:NAME@VER or checkpoint:ID)")
    ap.add_argument("--tag", required=True, help="Output subfolder tag under .agents/runtime/bild-env-sim-probe/")
    ap.add_argument("--per-tool", type=int, default=4)
    ap.add_argument("--max-cost", type=float, default=12.0)
    ap.add_argument("--aggregate-out", default=None, help="Optional repo path for non-PII aggregate summary JSON")
    args = ap.parse_args()

    out_dir = RUNTIME_ROOT / args.tag
    out_dir.mkdir(parents=True, exist_ok=True)
    os.chmod(out_dir, 0o700)

    train, evals = load_dataset(Path(args.dataset))
    # Verify zero user overlap
    tr_users = {c["end_user"] for c in train if c.get("end_user") != "synthetic_trainer"}
    ev_users = {c["end_user"] for c in evals}
    assert not (tr_users & ev_users), f"User leakage detected: {tr_users & ev_users}"

    probes = pick_probes(evals, per_tool=args.per_tool)
    cl_cases = pick_closed_loop_contexts(evals, per_pair=3)
    print(f"[{args.tag}] {len(probes)} probes ({dict(collections.Counter(p['label'] for p in probes))}), {len(cl_cases)} closed-loop checks", flush=True)

    # Budget estimate before touching GPU
    est_prompt_toks = sum(sum(len(m["content"]) + 24 for m in make_prompt(x)) / 3.5 for x in probes)
    print(f"[{args.tag}] Est probe prompt tokens: {est_prompt_toks/1e3:.1f}k -> (1+8+1)x2 models ~= {est_prompt_toks*20/1e6:.2f}M prompt toks", flush=True)

    index = TrainIndex(train)
    print(f"[{args.tag}] Train shingle index: {len(index.keys):,} 40-char shingles", flush=True)

    # Real-response baselines
    gt_rows = []
    for x in probes:
        cov, lrun = index.coverage_and_longest_run(x["gt"])
        gt_rows.append({
            "copy_ctx": context_copy(x, x["gt"]),
            "train_cov": cov,
            "longest_train_run": lrun,
            "compress": compress_ratio(x["gt"]),
            "row_count": extract_row_count(x["label"], x["gt"]),
        })

    by_label: dict[str, list[int]] = collections.defaultdict(list)
    for i, x in enumerate(probes):
        by_label[x["label"]].append(i)
    swap_of: dict[int, int] = {}
    for label, idx in by_label.items():
        for j, i in enumerate(idx):
            if len(idx) > 1 and category(label) != "state_ack":
                swap_of[i] = idx[(j + 1) % len(idx)]

    weights_map = {"base": "base", "sft": args.sft_weights}
    outputs: dict[str, Any] = {}
    for name in weights_map:
        raw_p = out_dir / f"raw-{name}.json"
        if raw_p.exists():
            o = json.loads(raw_p.read_text(encoding="utf-8"))
            o["swap"] = {int(k): v for k, v in o["swap"].items()}
            outputs[name] = o
            print(f"[{args.tag}] Resumed cached raw-{name}.json", flush=True)

    todo = [n for n in weights_map if n not in outputs]
    usage: dict[str, Any] = {}
    client = Grad(api_key=load_grad_key(), base_url="https://api.gradiated.com", timeout=180)
    with (client.trainers.open_sampler(model=args.base_model, max_cost_usd=args.max_cost, name=f"bild-probe-{args.tag}", idle_timeout_s=300) if todo else _Null()) as smp:
        if todo:
            print(f"[{args.tag}] Opened sampler {smp.id} ({args.base_model}, cap=${args.max_cost})", flush=True)
            smp.wait_ready(timeout_s=3600)
        for name in todo:
            w = weights_map[name]
            print(f"[{args.tag}] Sampling {name} (weights={w})...", flush=True)
            # Chunked sampling to avoid huge single-op reservation spikes
            greedy_out = []
            for start in range(0, len(probes), 16):
                chunk = probes[start : start + 16]
                r = smp.sample([{"messages": make_prompt(x), "thinking": "off"} for x in chunk], max_tokens=MAX_TOKENS, temperature=0.0, weights=w).result()
                greedy_out.extend([(res.samples[0].text, res.samples[0].finish_reason) for res in r.results])

            sampled_out = []
            for start in range(0, len(probes), 6):
                chunk = probes[start : start + 6]
                r = smp.sample([{"messages": make_prompt(x), "thinking": "off"} for x in chunk], max_tokens=MAX_TOKENS, num_samples=N_SAMPLES, temperature=1.0, seed=7, weights=w).result()
                sampled_out.extend([[(s.text, s.finish_reason) for s in res.samples] for res in r.results])

            sw_idx = sorted(swap_of)
            swap_out: dict[int, tuple[str, str]] = {}
            for start in range(0, len(sw_idx), 16):
                chunk_i = sw_idx[start : start + 16]
                r = smp.sample([{"messages": make_prompt(probes[i], call_from=probes[swap_of[i]]), "thinking": "off"} for i in chunk_i], max_tokens=MAX_TOKENS, temperature=0.0, weights=w).result()
                for i, res in zip(chunk_i, r.results):
                    swap_out[i] = (res.samples[0].text, res.samples[0].finish_reason)

            # Closed-loop write -> read nonce checks (sequential per case: feed model's own write reply back!)
            cl_out = []
            for case in cl_cases:
                w_msgs = [*case["prefix"], {"role": "user", "content": case["write_call"]}]
                w_res = smp.sample([{"messages": w_msgs, "thinking": "off"}], max_tokens=512, temperature=0.0, weights=w).result()
                w_txt = w_res.results[0].samples[0].text
                r_msgs = [*w_msgs, {"role": "assistant", "content": w_txt}, {"role": "user", "content": case["read_call"]}]
                r_res = smp.sample([{"messages": r_msgs, "thinking": "off"}], max_tokens=MAX_TOKENS, temperature=0.0, weights=w).result()
                r_txt = r_res.results[0].samples[0].text
                passed = case["nonce"] in r_txt
                cl_out.append({
                    "pair": case["pair"],
                    "idx": case["idx"],
                    "nonce": case["nonce"],
                    "pass": passed,
                    "write_len": len(w_txt),
                    "read_len": len(r_txt),
                    "write_out": w_txt,
                    "read_out": r_txt,
                })

            outputs[name] = {
                "greedy": greedy_out,
                "sampled": sampled_out,
                "swap": swap_out,
                "closed_loop": cl_out,
            }
            raw_p = out_dir / f"raw-{name}.json"
            raw_p.write_text(json.dumps(outputs[name], ensure_ascii=False), encoding="utf-8")
            os.chmod(raw_p, 0o600)
            print(f"[{args.tag}] Saved {raw_p} | usage={dict(smp.usage())}", flush=True)
        if todo:
            usage = dict(smp.usage())

    # Compute all Step 3 metrics
    summary: dict[str, Any] = {
        "tag": args.tag,
        "dataset": Path(args.dataset).name,
        "base_model": args.base_model,
        "sft_weights": args.sft_weights,
        "n_probes": len(probes),
        "n_eval_convs": len(evals),
        "n_eval_users": len(ev_users),
        "n_train_real_convs": sum(1 for c in train if c.get("end_user") != "synthetic_trainer"),
        "n_train_users": len(tr_users),
        "user_overlap": 0,
        "labels": dict(collections.Counter(p["label"] for p in probes)),
        "tool_groups": {
            "state_ack": [l for l in by_label if category(l) == "state_ack"],
            "lookup": [l for l in by_label if category(l) == "lookup"],
            "open_user": [l for l in by_label if category(l) == "open_user"],
        },
        "usage": usage,
        "models": {},
    }

    for name in weights_map:
        o = outputs[name]
        per = []
        sample_loops = 0
        sample_total = 0
        for i, x in enumerate(probes):
            text, fin = o["greedy"][i]
            g = score_one(x, text, fin, index)
            samples = o["sampled"][i]
            texts = [t for t, _ in samples]
            pair = [sim(a, b) for a, b in itertools.combinations(texts, 2)]
            ssc = [score_one(x, t, f, index) for t, f in samples]
            sample_loops += sum(1 for r in ssc if r["rep_loop"])
            sample_total += len(ssc)
            row: dict[str, Any] = {
                "i": i,
                "label": x["label"],
                "category": category(x["label"]),
                "greedy": g,
                "gt_row_count": gt_rows[i]["row_count"],
                "sample_row_counts": [r.get("row_count") for r in ssc],
                "distinct_frac": len(set(t.strip() for t in texts)) / len(texts),
                "pairwise_sim": mean(pair),
                "sample_sim_gt_mean": mean([r["sim_gt"] for r in ssc]),
                "sample_sim_gt_best": max(r["sim_gt"] for r in ssc),
                "sample_exact_any": any(r["exact"] for r in ssc),
                "sample_cut_frac": mean([r["cut"] for r in ssc]),
                "sample_len_cv": statistics.pstdev([len(t) for t in texts]) / max(1.0, mean([len(t) for t in texts])),
            }
            if i in o["swap"]:
                st, sf = o["swap"][i]
                row["swap_sim_to_own_output"] = sim(st, text)
                row["swap_changed"] = st.strip() != text.strip()
            per.append(row)

        cross_out, cross_gt = [], []
        for label, idx in by_label.items():
            for a, b in itertools.combinations(idx, 2):
                cross_out.append(sim(o["greedy"][a][0], o["greedy"][b][0]))
                cross_gt.append(sim(probes[a]["gt"], probes[b]["gt"]))

        G = [r["greedy"] for r in per]
        greedy_loops = sum(1 for r in G if r["rep_loop"])

        # Fallback-to-common-shape audit on list tools (especially empty real -> invented rows)
        list_audit: dict[str, Any] = {}
        for lt in LIST_TOOLS:
            if lt not in by_label:
                continue
            rs = [per[i] for i in by_label[lt]]
            real_rc = [r["gt_row_count"] for r in rs]
            greedy_rc = [r["greedy"].get("row_count") for r in rs]
            samp_rc = [r["sample_row_counts"] for r in rs]
            empty_real_n = sum(1 for v in real_rc if v == 0)
            empty_greedy_invented = sum(1 for rv, gv in zip(real_rc, greedy_rc) if rv == 0 and (gv or 0) > 0)
            empty_samp_invented = sum(
                1 for rv, svs in zip(real_rc, samp_rc) if rv == 0 for sv in svs if (sv or 0) > 0
            )
            empty_samp_total = empty_real_n * N_SAMPLES
            list_audit[lt] = {
                "real_rows": real_rc,
                "greedy_rows": greedy_rc,
                "empty_real_calls": empty_real_n,
                "empty_greedy_invented": empty_greedy_invented,
                "empty_sampled_invented": f"{empty_samp_invented}/{empty_samp_total}",
            }

        # Closed-loop pass rates
        cl_by_pair: dict[str, dict[str, int]] = collections.defaultdict(lambda: {"pass": 0, "total": 0})
        for c in o.get("closed_loop") or []:
            cl_by_pair[c["pair"]]["total"] += 1
            if c["pass"]:
                cl_by_pair[c["pair"]]["pass"] += 1

        m = {
            "greedy/sim_gt": round(mean([r["sim_gt"] for r in G]), 4),
            "greedy/exact": round(mean([r["exact"] for r in G]), 4),
            "greedy/first_line_match": round(mean([r["first_line"] for r in G]), 4),
            "greedy/valid_json": round(mean([r.get("valid_json") for r in G]), 4),
            "greedy/key_jaccard": round(mean([r.get("key_jaccard") for r in G]), 4),
            "greedy/len_ratio_median": round(statistics.median(r["len_ratio"] for r in G), 4),
            "greedy/cut_at_max_tokens": round(mean([r["cut"] for r in G]), 4),
            "collapse/swap_changed": round(mean([r.get("swap_changed") for r in per]), 4),
            "collapse/swap_sim_to_own_output": round(mean([r.get("swap_sim_to_own_output") for r in per]), 4),
            "collapse/cross_call_sim_outputs": round(mean(cross_out), 4),
            "collapse/cross_call_sim_real": round(mean(cross_gt), 4),
            "collapse/copy_ctx_ge_0.9": round(mean([r["copy_ctx"] >= 0.9 for r in G]), 4),
            "collapse/copy_ctx_ge_0.9_real": round(mean([r["copy_ctx"] >= 0.9 for r in gt_rows]), 4),
            "collapse/train_cov": round(mean([r["train_cov"] for r in G]), 4),
            "collapse/train_cov_real": round(mean([r["train_cov"] for r in gt_rows]), 4),
            "collapse/longest_train_run_max": max(r["longest_train_run"] for r in G),
            "collapse/longest_train_run_real_max": max(r["longest_train_run"] for r in gt_rows),
            "collapse/greedy_rep_loops": f"{greedy_loops}/{len(G)}",
            "collapse/sampled_rep_loops": f"{sample_loops}/{sample_total}",
            "var/distinct_frac": round(mean([r["distinct_frac"] for r in per]), 4),
            "var/pairwise_sim": round(mean([r["pairwise_sim"] for r in per]), 4),
            "var/sample_len_cv": round(mean([r["sample_len_cv"] for r in per]), 4),
            "var/sample_sim_gt_mean": round(mean([r["sample_sim_gt_mean"] for r in per]), 4),
            "var/sample_sim_gt_best": round(mean([r["sample_sim_gt_best"] for r in per]), 4),
            "var/sample_exact_any": round(mean([r["sample_exact_any"] for r in per]), 4),
            "var/sample_cut_frac": round(mean([r["sample_cut_frac"] for r in per]), 4),
            "calib/spearman_agreement_vs_greedy_sim_gt": round(
                spearman([r["pairwise_sim"] for r in per], [r["greedy"]["sim_gt"] for r in per]), 4
            ),
        }

        tools_summary = {}
        for label, idx in by_label.items():
            rs = [per[i] for i in idx]
            tools_summary[label] = {
                "category": category(label),
                "n": len(rs),
                "greedy_sim_gt": round(mean([r["greedy"]["sim_gt"] for r in rs]), 3),
                "first_line": round(mean([r["greedy"]["first_line"] for r in rs]), 3),
                "exact": round(mean([r["greedy"]["exact"] for r in rs]), 3),
                "distinct_frac": round(mean([r["distinct_frac"] for r in rs]), 3),
                "pairwise_sim": round(mean([r["pairwise_sim"] for r in rs]), 3),
                "best_of_8_sim_gt": round(mean([r["sample_sim_gt_best"] for r in rs]), 3),
                "cross_call_sim": round(mean([sim(o["greedy"][a][0], o["greedy"][b][0]) for a, b in itertools.combinations(idx, 2)]), 3),
                "cross_call_sim_real": round(mean([sim(probes[a]["gt"], probes[b]["gt"]) for a, b in itertools.combinations(idx, 2)]), 3),
                "greedy_rep_loops": sum(1 for r in rs if r["greedy"]["rep_loop"]),
            }

        summary["models"][name] = {
            "metrics": m,
            "tools": tools_summary,
            "list_fallback_audit": list_audit,
            "closed_loop": dict(cl_by_pair),
        }

    sum_p = out_dir / "summary.json"
    sum_p.write_text(json.dumps(summary, indent=2) + "\n", encoding="utf-8")
    os.chmod(sum_p, 0o600)
    if args.aggregate_out:
        agg_p = Path(args.aggregate_out)
        agg_p.parent.mkdir(parents=True, exist_ok=True)
        agg_p.write_text(json.dumps(summary, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(summary, indent=2), flush=True)


if __name__ == "__main__":
    main()
