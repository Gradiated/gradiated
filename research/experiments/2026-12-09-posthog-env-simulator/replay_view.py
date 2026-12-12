"""Render a replay.py JSON (any set of models) as a self-contained local HTML page for browsing many held-out
traces: a trace list with prev/next (arrow keys), a tool filter, model toggles, and per call the real tool
response next to each model's mock with similarity badges. Long texts are capped for display; similarity
is computed on the full text.

The page embeds private trace content: keep it under .agents/runtime/ and never publish or commit it.
Usage: python replay_view.py REPLAY_JSON OUT_HTML [--labels "name=Label;..."] [--show name,...]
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


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("replay")
    ap.add_argument("out")
    ap.add_argument("--labels", default="", help="name=Display label;... (semicolon-separated)")
    ap.add_argument("--show", default="", help="models shown by default (comma list); others start hidden")
    args = ap.parse_args()
    rp = json.loads(Path(args.replay).read_text())
    names = list(rp["models"])
    labels = {n: n for n in names} | dict(x.split("=", 1) for x in args.labels.split(";") if "=" in x)
    show = set(args.show.split(",")) if args.show else set(names)
    traces = []
    for tr in rp["traces"]:
        turns = []
        for t in tr["turns"]:
            u = t["user"]
            cut = u.rfind("[AGENT_TOOL_CALL")
            turns.append({"label": t["label"], "masked": bool(t.get("mask")), "pre": cap(u[:cut].strip(), PRE_CAP), "call": u[cut:],
                          "real": cap(t["real"], CAP),
                          "mocks": {n: {"text": cap(t["mocks"][n], CAP), "sim": round(sim(t["mocks"][n], t["real"]), 3),
                                        "exact": t["mocks"][n].strip() == t["real"].strip(), "loop": loop(t["mocks"][n], t["finish"][n])}
                                    for n in names}})
        scored = [x for x in turns if not x["masked"]]
        traces.append({"window": tr["window"], "carried": tr["carried_turns"], "turns": turns,
                       "tools": [k for k, _ in collections.Counter(x["label"] for x in turns).most_common(3)],
                       "sim": {n: round(sum(x["mocks"][n]["sim"] for x in scored) / max(1, len(scored)), 3) for n in names}})
    calls = [x for tr in traces for x in tr["turns"]]
    summary = {n: {"sim": sum(x["mocks"][n]["sim"] for x in calls if not x["masked"]) / max(1, sum(not x["masked"] for x in calls)),
                   "exact": sum(x["mocks"][n]["exact"] for x in calls), "loops": sum(x["mocks"][n]["loop"] for x in calls),
                   "calls": len(calls)} for n in names}
    data = {"names": names, "labels": labels, "show": [n for n in names if n in show], "traces": traces, "summary": summary,
            "temps": rp.get("temperatures", {})}
    blob = json.dumps(data, ensure_ascii=False).replace("</", "<\\/")
    Path(args.out).write_text(TEMPLATE.replace("__DATA__", blob))
    print(f"wrote {args.out} ({len(blob) / 1e6:.1f} MB): {len(traces)} sequences, {len(calls)} calls; " +
          "; ".join(f"{labels[n]}: sim {s['sim']:.2f}, exact {s['exact']}/{s['calls']}, loops {s['loops']}" for n, s in summary.items()))


TEMPLATE = r"""<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Simulator Replay</title>
<style>
:root{--c-fg:var(--foreground,#27272a);--c-muted:var(--muted-foreground,#71717b);--c-acc:var(--chart-1,#1b4ed8);--c-bg:var(--background,#fcfcfc);
--c-code:var(--code-background,#f1f1f3);--c-good:#2e7d4f;--c-mid:#a66a00;--c-bad:#b23b3b;
--c-rule:color-mix(in srgb,var(--c-muted) 28%,transparent);--c-hl:color-mix(in srgb,var(--c-good) 15%,transparent);--c-sel:color-mix(in srgb,var(--c-acc) 12%,transparent)}
@media (prefers-color-scheme:dark){:root{--c-fg:var(--foreground,#f5f5f5);--c-muted:var(--muted-foreground,#818181);--c-acc:var(--chart-1,#346bf1);
--c-bg:var(--background,#0a0a0a);--c-code:var(--code-background,#161616);--c-good:#5cb884;--c-mid:#d9a441;--c-bad:#e07a7a}}
body{margin:0;background:var(--c-bg);color:var(--c-fg);font:13px/1.45 var(--font-sans,ui-sans-serif,system-ui,-apple-system,"Segoe UI",Roboto,sans-serif)}
main{max-width:1500px;margin:0 auto;padding:16px}
.note{color:var(--c-muted);font-size:12.5px;margin:0 0 10px}
.top{display:flex;gap:16px;flex-wrap:wrap;align-items:flex-start;justify-content:space-between}
table{border-collapse:collapse;font-size:12.5px;margin:0 0 10px}th,td{padding:4px 10px;border-bottom:1px solid var(--c-rule);text-align:left}
td.n,th.n{text-align:right;font-variant-numeric:tabular-nums}
.bar{display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin:6px 0 10px}
label.tg{display:inline-flex;gap:6px;align-items:center;font-size:12.5px;color:var(--c-muted)}
button,select{border:1px solid var(--c-rule);background:transparent;color:var(--c-fg);border-radius:8px;padding:4px 10px;font:inherit;font-size:12.5px;cursor:pointer}
.layout{display:grid;grid-template-columns:260px minmax(0,1fr);gap:16px;align-items:start}
.list{position:sticky;top:8px;max-height:720px;overflow:auto;border:1px solid var(--c-rule);border-radius:10px}
.item{display:block;width:100%;text-align:left;border:0;border-bottom:1px solid var(--c-rule);border-radius:0;padding:8px 10px;background:transparent}
.item[aria-current=true]{background:var(--c-sel)}
.item .t{font-weight:600}.item .s{color:var(--c-muted);font-size:11.5px}
.turn{border:1px solid var(--c-rule);border-radius:10px;padding:10px;margin:0 0 12px}
.th{display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-bottom:6px}
.tag{font-size:11.5px;padding:1px 8px;border-radius:6px;background:var(--c-code);color:var(--c-muted)}
.num{font-weight:600}
details{margin:2px 0 6px}summary{cursor:pointer;color:var(--c-muted);font-size:12px}
pre{margin:0;white-space:pre-wrap;word-break:break-word;font:11.5px/1.45 var(--font-mono,ui-monospace,SFMono-Regular,Menlo,monospace);background:var(--c-code);border-radius:8px;padding:9px;max-height:320px;overflow:auto}
.call pre{max-height:150px}
.cols{display:grid;gap:8px;margin-top:8px}
.col h4{margin:0 0 4px;font-size:11.5px;text-transform:uppercase;letter-spacing:.04em;display:flex;justify-content:space-between;gap:6px;color:var(--c-muted)}
.col.real h4{color:var(--c-fg)}
.b{font-size:11px;font-weight:600;padding:1px 7px;border-radius:6px;color:#fff;text-transform:none;letter-spacing:0;white-space:nowrap}
.m{background:var(--c-hl)}
@media (max-width:1000px){.layout{grid-template-columns:1fr}.list{position:static;max-height:220px}.cols{grid-template-columns:1fr!important}}
</style></head><body><main>
<p class="note">Held-out windows from teams no model trained on. Every call is mocked from the real history up to it (max 1,024 tokens). Similarity is the difflib ratio to the real response on its first 2,500 characters; highlighted lines also appear verbatim in the real response. Use ← → to move between traces.</p>
<div class="top"><table id="sum"></table><div><div class="bar" id="tog"></div><div class="bar"><button id="prev">← Prev</button><button id="next">Next →</button><select id="tool"></select></div></div></div>
<div class="layout"><nav class="list" id="list" aria-label="Traces"></nav><section id="body"></section></div>
</main>
<script type="application/json" id="data">__DATA__</script>
<script>
(()=>{const D=JSON.parse(document.getElementById('data').textContent);
const $=(t,a={},...k)=>{const e=document.createElement(t);for(const[x,v]of Object.entries(a)){if(x==='class')e.className=v;else if(x.startsWith('on'))e.addEventListener(x.slice(2),v);else e.setAttribute(x,v)}for(const c of k.flat())e.append(c instanceof Node?c:document.createTextNode(String(c)));return e};
const col=s=>s>=.9?'var(--c-good)':s>=.5?'var(--c-mid)':'var(--c-bad)';
const badge=m=>$('span',{class:'b',style:`background:${col(m.sim)}`},`sim ${m.sim.toFixed(2)}${m.exact?' · exact':''}${m.loop?' · loop':''}`);
const lab=n=>D.labels[n]+(D.temps[n]?` (T=${D.temps[n]})`:'');
const shown=new Set(D.show);let cur=0,tool='';const first=D.show[0]||D.names[0];
const sum=document.getElementById('sum');
sum.append($('tr',{},$('th',{},'Model'),$('th',{class:'n'},'Mean similarity'),$('th',{class:'n'},'Exact'),$('th',{class:'n'},'Loops')));
D.names.forEach(n=>{const s=D.summary[n];sum.append($('tr',{},$('td',{},lab(n)),$('td',{class:'n'},s.sim.toFixed(2)),$('td',{class:'n'},`${s.exact} / ${s.calls}`),$('td',{class:'n'},String(s.loops))))});
const tog=document.getElementById('tog');D.names.forEach(n=>{const c=$('input',{type:'checkbox'});c.checked=shown.has(n);c.onchange=()=>{c.checked?shown.add(n):shown.delete(n);draw()};tog.append($('label',{class:'tg'},c,lab(n)))});
const list=document.getElementById('list');
D.traces.forEach((t,i)=>list.append($('button',{class:'item',onclick:()=>{cur=i;tool='';draw()}},
  $('div',{class:'t'},`${i+1}. ${t.window?'Later window':'First window'} · ${t.turns.length} calls`),
  $('div',{class:'s'},t.tools.join(', ')),$('div',{class:'s'},`${lab(first)}: sim ${t.sim[first].toFixed(2)}`))));
const sel=document.getElementById('tool');sel.onchange=()=>{tool=sel.value;draw()};
document.getElementById('prev').onclick=()=>{cur=(cur+D.traces.length-1)%D.traces.length;tool='';draw()};
document.getElementById('next').onclick=()=>{cur=(cur+1)%D.traces.length;tool='';draw()};
addEventListener('keydown',e=>{if(e.target.tagName==='SELECT')return;if(e.key==='ArrowRight')document.getElementById('next').click();if(e.key==='ArrowLeft')document.getElementById('prev').click()});
function lines(text,other){const set=new Set(other.split('\n').map(l=>l.trim()).filter(l=>l.length>3));const p=$('pre');
 for(const l of text.split('\n')){const s=$('span',set.has(l.trim())?{class:'m'}:{},l+'\n');s.style.display='block';p.append(s)}
 if(!text)p.append($('span',{style:'color:var(--c-muted)'},'(empty response)'));return p}
function prettyCall(c){const nl=c.indexOf('\n');const head=c.slice(0,nl).replace('[AGENT_TOOL_CALL name=','').replace(']','');let body=c.slice(nl+1);
 try{const a=JSON.parse(body);body=a&&typeof a.command==='string'?a.command:JSON.stringify(a,null,1)}catch(e){}return [head,body]}
function draw(){[...list.children].forEach((b,i)=>b.setAttribute('aria-current',i===cur));list.children[cur].scrollIntoView({block:'nearest'});
 const t=D.traces[cur];sel.replaceChildren($('option',{value:''},'All tools'),...[...new Set(t.turns.map(x=>x.label))].sort().map(l=>$('option',{value:l},l)));sel.value=tool;
 const root=document.getElementById('body');root.replaceChildren();
 root.append($('p',{class:'note'},t.window?`Trace ${cur+1}: a later window of a long run. It starts with the task prompt${t.carried?` and ${t.carried} carried calls as context`:''}, then these calls; earlier windows are not visible to the model.`:`Trace ${cur+1}: the start of a run, from the task prompt on.`));
 const vis=D.names.filter(n=>shown.has(n));
 t.turns.forEach((x,k)=>{if(tool&&x.label!==tool)return;const[name,body]=prettyCall(x.call);
  const card=$('div',{class:'turn'},$('div',{class:'th'},$('span',{class:'num'},`#${k+1}`),$('span',{class:'tag'},x.label),$('span',{class:'tag'},name),x.masked?$('span',{class:'tag'},'real response truncated by the harness'):''));
  if(x.pre)card.append($('details',{},$('summary',{},`preceding end-user / agent text (${x.pre.length.toLocaleString()} chars)`),$('pre',{},x.pre)));
  card.append($('div',{class:'call'},$('pre',{},body)));
  const grid=$('div',{class:'cols'});grid.style.gridTemplateColumns=`repeat(${1+vis.length},minmax(0,1fr))`;
  grid.append($('div',{class:'col real'},$('h4',{},$('span',{},'Real response')),lines(x.real,vis.length?x.mocks[vis[0]].text:'')));
  vis.forEach(n=>{const m=x.mocks[n];grid.append($('div',{class:'col'},$('h4',{},$('span',{},lab(n)),badge(m)),lines(m.text,x.real)))});
  card.append(grid);root.append(card)});scrollTo({top:0})}
draw();})();
</script></body></html>"""

if __name__ == "__main__":
    main()
