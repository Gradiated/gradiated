"""Whole-run viewer for a replay.py --whole-runs JSON: each held-out run shown in order, window by window.

For every run: a window map (which calls each window sees as carried context and which it mocks), then
Window 1, Window 2, ... with the carried context first and each mocked call next to the real response.
Call numbers count across the whole run. The page embeds private trace content: keep it under
.agents/runtime/ and never publish or commit it.

Usage: python run_view.py REPLAY_JSON OUT_HTML [--model stream] [--label "Simulator"]
"""
from __future__ import annotations

import argparse
import collections
import difflib
import json
import zlib
from pathlib import Path

CAP, PRE_CAP = 4000, 3000


def sim(a: str, b: str) -> float:
    a, b = a[:2500], b[:2500]
    return 1.0 if not a and not b else difflib.SequenceMatcher(None, a, b, autojunk=False).ratio()


def loop(text: str, finish: str) -> bool:
    return finish == "length" and len(text) >= 200 and len(zlib.compress(text.encode())) / len(text.encode()) < 0.15


def cap(text: str, n: int) -> str:
    return text if len(text) <= n else text[:n] + f"\n… {len(text) - n:,} more characters not shown"


def split_call(user: str) -> tuple[str, str]:
    cut = user.rfind("[AGENT_TOOL_CALL")
    return user[:cut].strip(), user[cut:]


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("replay")
    ap.add_argument("out")
    ap.add_argument("--model", default="stream")
    ap.add_argument("--label", default="Simulator")
    args = ap.parse_args()
    print(build(json.loads(Path(args.replay).read_text()), Path(args.out), args.model, args.label))


def build(rp: dict, out: Path, m: str = "stream", label: str = "Simulator") -> str:
    """Write the whole-run viewer for model m of a replay dict; return a one-line summary."""
    by = collections.OrderedDict()
    for w in rp["traces"]:
        by.setdefault(w["source_run"], []).append(w)
    runs = []
    for ws in by.values():
        ws.sort(key=lambda w: w["window"])
        windows = []
        for w in ws:
            carried = [{"n": c["k"] + 1, "label": c["label"], "call": split_call(c["user"])[1], "real": cap(c["real"], CAP)} for c in w["carried"]]
            calls = []
            for t in w["turns"]:
                pre, call = split_call(t["user"])
                text = t["mocks"][m]
                calls.append({"n": t["k"] + 1, "label": t["label"], "masked": bool(t.get("mask")) or bool(t.get("skipped")),
                              "skipped": bool(t.get("skipped")), "pre": cap(pre, PRE_CAP), "call": call,
                              "real": cap(t["real"], CAP), "mock": cap(text, CAP), "sim": round(sim(text, t["real"]), 3),
                              "exact": text.strip() == t["real"].strip(), "loop": loop(text, t["finish"][m])})
            windows.append({"index": w["window"], "carried": carried, "calls": calls})
        scored = [c for w in windows for c in w["calls"] if not c["masked"]]
        runs.append({"windows": windows, "n_calls": sum(len(w["calls"]) for w in windows),
                     "sim": round(sum(c["sim"] for c in scored) / max(1, len(scored)), 3),
                     "exact": sum(c["exact"] for w in windows for c in w["calls"]),
                     "tools": [k for k, _ in collections.Counter(c["label"] for w in windows for c in w["calls"]).most_common(3)]})
    data = {"label": label, "temp": rp.get("temperatures", {}).get(m, 0.0), "runs": runs}
    blob = json.dumps(data, ensure_ascii=False).replace("</", "<\\/")
    Path(out).write_text(TEMPLATE.replace("__DATA__", blob))
    return (f"wrote {out} ({len(blob) / 1e6:.1f} MB): {len(runs)} runs, {sum(r['n_calls'] for r in runs)} mocked calls, "
            f"windows per run {[len(r['windows']) for r in runs]}")


TEMPLATE = r"""<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Simulator Run Viewer</title>
<style>
:root{--c-fg:var(--foreground,#27272a);--c-muted:var(--muted-foreground,#71717b);--c-acc:var(--chart-1,#1b4ed8);--c-bg:var(--background,#fcfcfc);
--c-code:var(--code-background,#f1f1f3);--c-good:#2e7d4f;--c-mid:#a66a00;--c-bad:#b23b3b;
--c-rule:color-mix(in srgb,var(--c-muted) 28%,transparent);--c-hl:color-mix(in srgb,var(--c-good) 15%,transparent);--c-sel:color-mix(in srgb,var(--c-acc) 12%,transparent)}
@media (prefers-color-scheme:dark){:root{--c-fg:var(--foreground,#f5f5f5);--c-muted:var(--muted-foreground,#818181);--c-acc:var(--chart-1,#346bf1);
--c-bg:var(--background,#0a0a0a);--c-code:var(--code-background,#161616);--c-good:#5cb884;--c-mid:#d9a441;--c-bad:#e07a7a}}
body{margin:0;background:var(--c-bg);color:var(--c-fg);font:13px/1.45 var(--font-sans,ui-sans-serif,system-ui,-apple-system,"Segoe UI",Roboto,sans-serif)}
main{max-width:1400px;margin:0 auto;padding:16px}
.note{color:var(--c-muted);font-size:12.5px;margin:0 0 10px}
.bar{display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin:0 0 12px}
button{border:1px solid var(--c-rule);background:transparent;color:var(--c-fg);border-radius:8px;padding:4px 10px;font:inherit;font-size:12.5px;cursor:pointer}
.layout{display:grid;grid-template-columns:250px minmax(0,1fr);gap:16px;align-items:start}
.list{position:sticky;top:8px;max-height:720px;overflow:auto;border:1px solid var(--c-rule);border-radius:10px}
.item{display:block;width:100%;text-align:left;border:0;border-bottom:1px solid var(--c-rule);border-radius:0;padding:8px 10px}
.item[aria-current=true]{background:var(--c-sel)}.item .t{font-weight:600}.item .s{color:var(--c-muted);font-size:11.5px}
h2{font-size:16px;margin:0 0 4px}
.map{border:1px solid var(--c-rule);border-radius:10px;padding:10px 12px;margin:8px 0 18px}
.map table{border-collapse:collapse;width:100%;font-size:12.5px}.map td,.map th{padding:5px 8px;border-bottom:1px solid var(--c-rule);text-align:left;vertical-align:top}
.map tr:last-child td{border-bottom:0}.map a{color:var(--c-acc)}
.win{margin:0 0 26px}
.win>h3{font-size:14px;margin:0 0 4px;padding-top:6px;border-top:2px solid var(--c-fg)}
.sees{background:var(--c-code);border-radius:10px;padding:10px 12px;margin:6px 0 12px}
.sees .h{font-weight:600;margin-bottom:4px}
.turn{border:1px solid var(--c-rule);border-radius:10px;padding:10px;margin:0 0 12px}
.th{display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-bottom:6px}
.tag{font-size:11.5px;padding:1px 8px;border-radius:6px;background:var(--c-code);color:var(--c-muted)}
.num{font-weight:600}
details{margin:3px 0}summary{cursor:pointer;color:var(--c-muted);font-size:12px}
pre{margin:4px 0 0;white-space:pre-wrap;word-break:break-word;font:11.5px/1.45 var(--font-mono,ui-monospace,SFMono-Regular,Menlo,monospace);background:var(--c-code);border-radius:8px;padding:9px;max-height:320px;overflow:auto}
.turn pre{background:color-mix(in srgb,var(--c-code) 100%,transparent)}
.call pre{max-height:150px}
.cols{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:8px;margin-top:8px}
.col h4{margin:0 0 2px;font-size:11.5px;text-transform:uppercase;letter-spacing:.04em;display:flex;justify-content:space-between;gap:6px;color:var(--c-muted)}
.col.real h4{color:var(--c-fg)}
.b{font-size:11px;font-weight:600;padding:1px 7px;border-radius:6px;color:#fff;text-transform:none;letter-spacing:0;white-space:nowrap}
.m{background:var(--c-hl)}
@media (max-width:1000px){.layout{grid-template-columns:1fr}.list{position:static;max-height:200px}.cols{grid-template-columns:1fr}}
</style></head><body><main>
<p class="note">Held-out runs from teams the model never trained on, each shown whole and in order. A run longer than the trainer's 32,768-token limit is split into windows. Window 1 starts at the task prompt. Each later window restarts with the task prompt plus the last few calls of the previous window (carried, about 8k tokens) and cannot see anything older. Every call is mocked from the real history the model sees in its window; similarity is the difflib ratio to the real response. Use ← → to move between runs.</p>
<div class="bar"><button id="prev">← Prev run</button><button id="next">Next run →</button></div>
<div class="layout"><nav class="list" id="list" aria-label="Runs"></nav><section id="body"></section></div>
</main>
<script type="application/json" id="data">__DATA__</script>
<script>
(()=>{const D=JSON.parse(document.getElementById('data').textContent);
const $=(t,a={},...k)=>{const e=document.createElement(t);for(const[x,v]of Object.entries(a)){if(x==='class')e.className=v;else if(x.startsWith('on'))e.addEventListener(x.slice(2),v);else e.setAttribute(x,v)}for(const c of k.flat())e.append(c instanceof Node?c:document.createTextNode(String(c)));return e};
const col=s=>s>=.9?'var(--c-good)':s>=.5?'var(--c-mid)':'var(--c-bad)';
const LAB=D.label+(D.temp?` (sampled, T=${D.temp})`:' (greedy)');
const range=a=>!a.length?'none':a.length===1?`#${a[0]}`:`#${a[0]}–#${a[a.length-1]}`;
let cur=0;const list=document.getElementById('list');
D.runs.forEach((r,i)=>list.append($('button',{class:'item',onclick:()=>{cur=i;draw()}},
  $('div',{class:'t'},`Run ${i+1} · ${r.n_calls} calls · ${r.windows.length} window${r.windows.length===1?'':'s'}`),$('div',{class:'s'},r.tools.join(', ')),$('div',{class:'s'},`mean similarity ${r.sim.toFixed(2)}, exact ${r.exact}`))));
document.getElementById('prev').onclick=()=>{cur=(cur+D.runs.length-1)%D.runs.length;draw()};
document.getElementById('next').onclick=()=>{cur=(cur+1)%D.runs.length;draw()};
addEventListener('keydown',e=>{if(e.key==='ArrowRight')document.getElementById('next').click();if(e.key==='ArrowLeft')document.getElementById('prev').click()});
function lines(text,other){const set=new Set(other.split('\n').map(l=>l.trim()).filter(l=>l.length>3));const p=$('pre');
 for(const l of text.split('\n')){const s=$('span',set.has(l.trim())?{class:'m'}:{},l+'\n');s.style.display='block';p.append(s)}
 if(!text)p.append($('span',{style:'color:var(--c-muted)'},'(empty response)'));return p}
function body(c){const nl=c.indexOf('\n');const head=c.slice(0,nl).replace('[AGENT_TOOL_CALL name=','').replace(']','');let b=c.slice(nl+1);
 try{const a=JSON.parse(b);b=a&&typeof a.command==='string'?a.command:JSON.stringify(a,null,1)}catch(e){}return [head,b]}
function draw(){[...list.children].forEach((b,i)=>b.setAttribute('aria-current',i===cur));list.children[cur].scrollIntoView({block:'nearest'});
 const r=D.runs[cur],root=document.getElementById('body');root.replaceChildren();
 root.append($('h2',{},`Run ${cur+1}: ${r.n_calls} mocked calls in ${r.windows.length} window${r.windows.length===1?'':'s'}`));
 const map=$('table',{},$('tr',{},$('th',{},'Window'),$('th',{},'The model first sees'),$('th',{},'Then mocks calls')));
 r.windows.forEach((w,i)=>map.append($('tr',{},$('td',{},$('a',{href:'#w'+i},`Window ${i+1}`)),
   $('td',{},i===0?'the task prompt (start of the run)':`the task prompt again + carried ${range(w.carried.map(c=>c.n))}`+(w.carried.length?'':' (the previous call was too big to carry)')),
   $('td',{},range(w.calls.map(c=>c.n))))));
 root.append($('div',{class:'map'},map));
 r.windows.forEach((w,i)=>{const sec=$('div',{class:'win',id:'w'+i});
  sec.append($('h3',{},`Window ${i+1} of ${r.windows.length}`+(i===0?': the start of the run':': a new sequence, continuing the run')));
  if(i>0){const box=$('div',{class:'sees'},$('div',{class:'h'},'What the model sees before these calls'),
     $('div',{},'The task prompt again, then '+(w.carried.length?`calls ${range(w.carried.map(c=>c.n))} carried from the previous window (real responses, context only, not mocked):`:'no carried calls: the previous call and response were larger than the 8k carry.')));
   w.carried.forEach(c=>{const[name,b]=body(c.call);box.append($('details',{},$('summary',{},`#${c.n} ${c.label} (carried)`),$('pre',{},b),$('pre',{},c.real)))});
   box.append($('div',{class:'note',style:'margin:6px 0 0'},`Calls before ${range(w.carried.length?[w.carried[0].n]:[w.calls[0]?.n||0])} are not visible in this window.`));
   sec.append(box)}
  w.calls.forEach(c=>{const[name,b]=body(c.call);
   const card=$('div',{class:'turn'},$('div',{class:'th'},$('span',{class:'num'},`#${c.n}`),$('span',{class:'tag'},c.label),$('span',{class:'tag'},name),c.masked?$('span',{class:'tag'},'real response truncated by the harness'):''));
   if(c.pre)card.append($('details',{},$('summary',{},`preceding end-user / agent text (${c.pre.length.toLocaleString()} chars)`),$('pre',{},c.pre)));
   card.append($('div',{class:'call'},$('pre',{},b)));
   if(c.skipped){card.append($('div',{class:'note',style:'margin:8px 0 4px'},'Not mocked: the history before this call already fills the 32,768-token sequence, leaving no room to generate a response.'),lines(c.real,''));sec.append(card);return}
   card.append($('div',{class:'cols'},$('div',{class:'col real'},$('h4',{},$('span',{},'Real response')),lines(c.real,c.mock)),
     $('div',{class:'col'},$('h4',{},$('span',{},LAB),$('span',{class:'b',style:`background:${col(c.sim)}`},`sim ${c.sim.toFixed(2)}${c.exact?' · exact':''}${c.loop?' · loop':''}`)),lines(c.mock,c.real))));
   sec.append(card)});
  root.append(sec)});scrollTo({top:0})}
draw();})();
</script></body></html>"""

if __name__ == "__main__":
    main()
