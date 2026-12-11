"""Local viewer: per task, the original production run next to each rollout, with Astra's judgments.

Columns: Original (real tool outputs, audit only) | Opus | Sonnet | Opus B (control tasks). Tool outputs
are badged simulated / cached / harness; validity issues are pinned to their steps; the comparative verdict
sits on top. The page embeds private trace content: it stays under .agents/runtime/ and is never published.

Usage: python viewer.py --run RUN [--fake] [--limit 30]
"""
from __future__ import annotations

import argparse
import html
import json

import common as C  # first: puts the simulator experiment on sys.path
import archive as AR
import astra as J
import dataset as D

CSS = """
:root{--bg:#fbfbfa;--fg:#1d1d1b;--mut:#6b6b66;--card:#fff;--line:#e4e3de;--sim:#2f6fdd;--cache:#7a4fd6;--harn:#2e8b57;--err:#c0392b;--warn:#b7791f}
@media (prefers-color-scheme:dark){:root{--bg:#161615;--fg:#ecebe6;--mut:#a3a29c;--card:#1f1f1d;--line:#34332f;--sim:#79a6ff;--cache:#b49cff;--harn:#6fcf97;--err:#ff7b6b;--warn:#f0b955}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--fg);font:14px/1.45 ui-sans-serif,system-ui,sans-serif}
header{padding:16px 16px 4px}h1{font-size:18px;margin:0 0 4px}.mut{color:var(--mut)}
nav{display:flex;flex-wrap:wrap;gap:6px;padding:8px 16px}nav a{font-size:12px;padding:2px 8px;border:1px solid var(--line);border-radius:10px;color:var(--fg);text-decoration:none}
section.task{margin:12px 16px 28px;padding:12px;border:1px solid var(--line);border-radius:10px;background:var(--card)}
.verdict{padding:8px 10px;border-left:3px solid var(--sim);margin:8px 0;background:color-mix(in srgb,var(--sim) 7%,transparent)}
.cols{display:grid;grid-template-columns:repeat(auto-fit,minmax(320px,1fr));gap:10px;margin-top:8px}
.col{border:1px solid var(--line);border-radius:8px;padding:8px;min-width:0;max-height:900px;overflow:auto}
.col h3{font-size:14px;margin:0 0 6px;position:sticky;top:-8px;background:var(--card);padding:4px 0}
.step{border-top:1px dashed var(--line);padding:5px 0;overflow-wrap:anywhere}.n{color:var(--mut);font:11px ui-monospace,monospace;margin-right:4px}
.b{font-size:11px;padding:0 6px;border-radius:8px;border:1px solid currentColor;margin-right:4px}.sim{color:var(--sim)}.cache{color:var(--cache)}.harness{color:var(--harn)}.error,.budget{color:var(--err)}
.orch{color:var(--warn)}pre{white-space:pre-wrap;font:12px/1.4 ui-monospace,monospace;margin:4px 0;max-height:260px;overflow:auto}
.issue{border-left:3px solid var(--err);padding-left:6px;margin:3px 0;font-size:12px}details>summary{cursor:pointer}
"""


def esc(s) -> str:
    return html.escape(str(s if s is not None else ""))


def short(s: str, n: int = 4000) -> str:
    return s if len(s) <= n else s[:n] + f"\n[... {len(s) - n} more characters]"


def rollout_col(title: str, events: list[dict], task: dict, validity: dict | None, jcfg: dict) -> str:
    _, steps = J.view(events, task, jcfg)
    inv = {}
    for s, i in steps.items():
        inv.setdefault(i, []).append(s)
    issues = {}
    p = (validity or {}).get("parsed") or {}
    for it in p.get("issues") or []:
        issues.setdefault(steps.get(it.get("step")), []).append(it)
    head = f"<h3>{esc(title)} <span class='mut'>{esc(events[-1].get('termination'))}</span></h3>"
    if p:
        head += (f"<div class='mut'>validity {esc(p.get('verdict'))} {esc(p.get('validity_score'))}; "
                 f"agent ${sum(e['cost'] for e in events if e['type'] == 'agent'):.3f}</div>")
    out = [head]
    for i, ev in enumerate(events):
        t, ns = ev["type"], " ".join(f"S{s}" for s in inv.get(i, []))
        body = ""
        if t == "agent":
            for b in ev["content"]:
                if b.get("type") == "text" and b.get("text", "").strip():
                    body += f"<div><b>agent</b><pre>{esc(short(b['text']))}</pre></div>"
                elif b.get("type") == "tool_use":
                    body += f"<div><b>call {esc(b['name'])}</b><pre>{esc(short(json.dumps(b.get('input'), ensure_ascii=False, indent=1), 2000))}</pre></div>"
        elif t == "tool":
            src = ev.get("source")
            content = J._result_text(ev.get("content"))
            body = (f"<details><summary><span class='b {esc(src)}'>{esc({'sim': 'simulated', 'cache': 'cached'}.get(src, src))}</span>"
                    f"{esc(ev['name'])}{' · error' if ev.get('is_error') else ''} <span class='mut'>{len(content)} chars</span></summary>"
                    f"<pre>{esc(short(content))}</pre></details>")
        elif t == "user":
            body = f"<details><summary class='orch'>orchestrator · {esc(ev.get('kind'))} · {esc(ev.get('stage'))}</summary><pre>{esc(short(ev['text'], 3000))}</pre></details>"
        elif t == "notice":
            body = f"<div class='orch'>harness notice: {esc(ev['text'])}</div>"
        elif t == "end":
            body = f"<div class='mut'>end: {esc(ev['termination'])} {esc(ev.get('detail') or '')}</div>"
        else:
            continue
        for it in issues.get(i, []):
            body += f"<div class='issue'>{esc(it.get('severity'))} · {esc(it.get('dimension'))}: {esc(it.get('description'))}</div>"
        out.append(f"<div class='step'><span class='n'>{esc(ns)}</span>{body}</div>")
    return "<div class='col'>" + "".join(out) + "</div>"


def original_col(orig: dict) -> str:
    out = [f"<h3>Original (production) <span class='mut'>${sum(float(g.get('cost_usd') or 0) for g in orig['generations']):.3f}</span></h3>"]
    results = {}
    for m in orig["messages"]:
        for b in AR.blocks(m.get("content")):
            if b.get("type") == "tool_result":
                results[b["tool_use_id"]] = b
    for m in orig["messages"]:
        if m["role"] == "system":
            continue
        for b in AR.blocks(m.get("content")):
            if m["role"] == "user" and b.get("type") == "text" and b.get("text") != "Tool loaded.":
                out.append(f"<div class='step'><details><summary class='orch'>user / orchestrator</summary><pre>{esc(short(b['text'], 3000))}</pre></details></div>")
            elif m["role"] == "assistant" and b.get("type") == "text" and b.get("text", "").strip():
                out.append(f"<div class='step'><b>agent</b><pre>{esc(short(b['text']))}</pre></div>")
            elif b.get("type") == "tool_use":
                r = results.get(b["id"]) or {}
                c = r.get("content")
                text = c if isinstance(c, str) else J._result_text(c)
                out.append(f"<div class='step'><b>call {esc(b['name'])}</b><pre>{esc(short(json.dumps(b.get('input'), ensure_ascii=False), 2000))}</pre>"
                           f"<details><summary><span class='b harness'>real</span><span class='mut'>{len(text or '')} chars</span></summary><pre>{esc(short(text or ''))}</pre></details></div>")
    if orig.get("final"):
        out.append(f"<div class='step'><b>final answer</b><pre>{esc(short(orig['final']))}</pre></div>")
    return "<div class='col'>" + "".join(out) + "</div>"


def build(cfg: dict, rd, suffix: str = "", limit: int = 30) -> str:
    data = D.load(rd, suffix)
    rows = {r["pair_id"]: r for r in D.build(cfg, data)} if data["rollouts"] else {}
    tasks = sorted(data["tasks"].values(), key=lambda t: t["rank"])
    shown = [t for t in tasks if any(rid.startswith(t["task_id"] + ".") for rid in data["rollouts"])][:limit]
    nav = "".join(f"<a href='#t{t['rank']}'>#{t['rank']}</a>" for t in shown)
    parts = []
    for t in shown:
        cols = []
        orig_path = rd / "originals" / f"{t['task_id']}.json"
        if orig_path.exists():
            cols.append(original_col(json.loads(orig_path.read_text())))
        for arm in ("opus", "sonnet", "opus_b"):
            rid = f"{t['task_id']}.{arm}.r0"
            if rid in data["rollouts"]:
                cols.append(rollout_col(arm, data["rollouts"][rid], t, data["judgments"]["validity"].get(rid), cfg["judge"]))
        verdicts = []
        for kind in ("opus-sonnet", "opus-opus_b"):
            r = rows.get(f"{t['task_id']}.{kind}.r0")
            if r and r["comparison"]:
                c = r["comparison"]
                x, y = r["arms"]
                verdicts.append(f"<div class='verdict'><b>{esc(kind)}</b>: preferred <b>{esc(c['preferred'])}</b> "
                                f"({esc(x)} {esc(c['quality_' + x])} vs {esc(y)} {esc(c['quality_' + y])}, confidence {esc(c['confidence'])}, "
                                f"comparable {esc(c['comparable'])}; pair compatible {esc(r['pair_check']['compatible'])}; "
                                f"ΔR {esc(r['delta_R'])}, ΔC ${esc(r['delta_C'])}; accepted {esc(r['accepted'])} {esc(r['rejection_reasons'])})"
                                f"<div class='mut'>{esc(c.get('justification'))}</div></div>")
        prof = t["profile"]
        parts.append(f"<section class='task' id='t{t['rank']}'><b>#{t['rank']} · team {esc(t['group_id'])} · {esc(t['archive']['day'])}</b> "
                     f"<span class='mut'>{prof['n_signals']} signal(s), production {prof['n_tool_calls']} tool calls, "
                     f"${t['production']['cost_usd']:.2f}, production verdict {esc(t['production']['actionability'])}</span>"
                     + "".join(verdicts) + "<div class='cols'>" + "".join(cols) + "</div></section>")
    return (f"<!doctype html><html><head><meta charset='utf-8'><meta name='viewport' content='width=device-width,initial-scale=1'>"
            f"<title>Router counterfactuals</title><style>{CSS}</style></head><body><header><h1>Router counterfactuals · {esc(rd.name)}{esc(suffix)}</h1>"
            f"<div class='mut'>Private trace content. Simulated tool outputs are model-generated; the original column shows production.</div></header>"
            f"<nav>{nav}</nav>{''.join(parts)}</body></html>")


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("--run", required=True)
    ap.add_argument("--config", default=None)
    ap.add_argument("--fake", action="store_true")
    ap.add_argument("--limit", type=int, default=30)
    args = ap.parse_args()
    cfg = C.load_config(args.config)
    rd = C.run_dir(cfg, args.run)
    suffix = "_fake" if args.fake else ""
    out = rd / f"viewer{suffix}.html"
    out.write_text(build(cfg, rd, suffix, args.limit))
    print(out)


if __name__ == "__main__":
    main()
