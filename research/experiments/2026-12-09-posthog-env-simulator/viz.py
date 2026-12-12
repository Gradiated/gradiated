"""Build a local, self-contained HTML viewer: real tool responses next to the simulator's mocks.

Views:
  Trace replay   held-out traces turn by turn (replay.json): real | LoRA mock | base mock
  Probe gallery  the 52 probe calls (probe.py outputs): greedy and all 8 T=1 samples per model

The page embeds private trace content. It is written to .agents/runtime/learning-env/probe/viewer.html
(ignored); do not publish or commit it.
Usage: python viz.py
"""
from __future__ import annotations

import difflib
import json
import zlib
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
P = ROOT / ".agents/runtime/learning-env/probe"


def sim(a: str, b: str) -> float:
    a, b = a[:2500], b[:2500]
    return 1.0 if not a and not b else difflib.SequenceMatcher(None, a, b, autojunk=False).ratio()


def loop(text: str, finish: str) -> bool:
    return finish == "length" and len(text) >= 200 and len(zlib.compress(text.encode())) / len(text.encode()) < 0.15


def split_user(u: str) -> tuple[str, str]:
    cut = u.rfind("[AGENT_TOOL_CALL")
    return u[:cut].strip(), u[cut:]


def main() -> None:
    data = {"replay": [], "probes": []}
    rp = P / "replay.json"
    if rp.exists():
        for tr in json.loads(rp.read_text())["traces"]:
            turns = []
            for t in tr["turns"]:
                pre, call = split_user(t["user"])
                turns.append({"label": t["label"], "mask": t["mask"], "pre": pre, "call": call, "real": t["real"],
                              "sft": t["sft"], "base": t["base"],
                              "sft_sim": sim(t["sft"], t["real"]), "base_sim": sim(t["base"], t["real"]),
                              "sft_loop": loop(t["sft"], t["sft_finish"]), "base_loop": loop(t["base"], t["base_finish"])})
            data["replay"].append({"id": tr["task_run_id"][:8], "turns": turns})
    out = json.loads((P / "outputs.json").read_text())
    raw = {m: json.loads((P / f"raw-{m}.json").read_text()) for m in ("base", "sft")}
    for i, pr in enumerate(out["probes"]):
        row = {"label": pr["label"], "call": "[AGENT_TOOL_CALL" + pr["call"], "real": pr["gt"]}
        for m in ("sft", "base"):
            g, gf = raw[m]["greedy"][i]
            samples = raw[m]["sampled"][i]
            row[m] = {"greedy": g, "sim": sim(g, pr["gt"]), "loop": loop(g, gf),
                      "samples": [{"text": t, "sim": sim(t, pr["gt"]), "loop": loop(t, f)} for t, f in samples],
                      "distinct": len({t.strip() for t, _ in samples})}
        data["probes"].append(row)
    blob = json.dumps(data, ensure_ascii=False).replace("</", "<\\/")
    html = TEMPLATE.replace("__DATA__", blob)
    (P / "viewer.html").write_text(html)
    print(f"wrote {P / 'viewer.html'} ({len(html) / 1e6:.1f} MB): {len(data['replay'])} traces, {len(data['probes'])} probes")


TEMPLATE = r"""<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Simulator Mock Viewer</title>
<style>
:root{--bg:#f7f7f5;--panel:#fff;--ink:#1d1d1b;--muted:#6b6b66;--line:#e4e3de;--code:#f1f0ec;
--real:#2f6f4f;--sft:#3657a8;--base:#8a5a1c;--good:#2e7d4f;--mid:#b7791f;--bad:#b23b3b;--hl:rgba(46,125,79,.13)}
@media (prefers-color-scheme:dark){:root:not([data-theme="light"]){--bg:#151514;--panel:#1d1d1c;--ink:#ecebe6;--muted:#9c9b94;--line:#2f2e2b;--code:#232321;
--real:#7cc39b;--sft:#8eaaf0;--base:#d9a866;--good:#6cc08f;--mid:#e0b35a;--bad:#e27a7a;--hl:rgba(108,192,143,.16)}}
:root[data-theme="dark"]{--bg:#151514;--panel:#1d1d1c;--ink:#ecebe6;--muted:#9c9b94;--line:#2f2e2b;--code:#232321;
--real:#7cc39b;--sft:#8eaaf0;--base:#d9a866;--good:#6cc08f;--mid:#e0b35a;--bad:#e27a7a;--hl:rgba(108,192,143,.16)}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:14px/1.45 system-ui,-apple-system,Segoe UI,sans-serif}
header{position:sticky;top:0;z-index:5;background:var(--bg);border-bottom:1px solid var(--line);padding:12px 16px;display:flex;gap:12px;align-items:center;flex-wrap:wrap}
h1{font-size:16px;margin:0 12px 0 0}.tabs button,.chip,.btn{border:1px solid var(--line);background:var(--panel);color:var(--ink);border-radius:999px;padding:5px 12px;cursor:pointer;font:inherit;font-size:13px}
.tabs button[aria-pressed=true],.chip[aria-pressed=true]{background:var(--ink);color:var(--bg);border-color:var(--ink)}
main{max-width:1500px;margin:0 auto;padding:16px}.note{color:var(--muted);font-size:12.5px;margin:0 0 12px}
.bar{display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-bottom:12px}
.strip{display:flex;gap:3px;flex-wrap:wrap;margin:6px 0 14px}.strip a{width:18px;height:18px;border-radius:4px;display:block}
.turn{background:var(--panel);border:1px solid var(--line);border-radius:10px;padding:12px;margin-bottom:14px;scroll-margin-top:80px}
.turn.active{outline:2px solid var(--sft)}.thead{display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-bottom:8px}
.tag{font-size:12px;padding:2px 8px;border-radius:6px;background:var(--code);color:var(--muted)}.n{font-weight:600}
.badge{font-size:12px;font-weight:600;padding:2px 8px;border-radius:6px;color:#fff}
details{margin:4px 0 8px}summary{cursor:pointer;color:var(--muted);font-size:12.5px}
pre{margin:0;white-space:pre-wrap;word-break:break-word;font:12px/1.45 ui-monospace,SFMono-Regular,Menlo,monospace;background:var(--code);border-radius:8px;padding:10px;max-height:340px;overflow:auto}
.call pre{max-height:180px}.cols{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px;margin-top:8px}
.cols.two{grid-template-columns:repeat(2,minmax(0,1fr))}
.col h3{margin:0 0 4px;font-size:12px;text-transform:uppercase;letter-spacing:.04em;display:flex;justify-content:space-between;gap:6px}
.col.real h3{color:var(--real)}.col.sft h3{color:var(--sft)}.col.base h3{color:var(--base)}
.m{background:var(--hl);display:block}.legend{display:flex;gap:14px;flex-wrap:wrap;font-size:12px;color:var(--muted)}
.sw{display:inline-block;width:10px;height:10px;border-radius:3px;margin-right:4px;vertical-align:-1px}
.samples{display:flex;gap:4px;flex-wrap:wrap;margin:6px 0}.samples button{min-width:28px;padding:3px 6px;border-radius:6px}
.warn{color:var(--bad);font-weight:600}.hide{display:none}
@media (max-width:900px){.cols,.cols.two{grid-template-columns:1fr}}
</style></head><body>
<header><h1>Simulator mock viewer</h1>
<div class="tabs" role="tablist"><button data-tab="replay" aria-pressed="true">Trace replay</button><button data-tab="gallery" aria-pressed="false">Probe gallery</button></div>
<label class="legend"><input type="checkbox" id="showBase" checked> show base model</label>
<span class="legend"><span><span class="sw" style="background:var(--real)"></span>real response</span><span><span class="sw" style="background:var(--sft)"></span>fine-tuned mock</span><span><span class="sw" style="background:var(--base)"></span>base mock</span><span><span class="sw" style="background:var(--hl);outline:1px solid var(--good)"></span>line also in the other side</span></span>
<button class="btn" id="theme">Theme</button>
</header>
<main>
<section id="replay"></section>
<section id="gallery" class="hide"></section>
</main>
<script type="application/json" id="data">__DATA__</script>
<script>
const D=JSON.parse(document.getElementById('data').textContent);
const $=(t,a={},...k)=>{const e=document.createElement(t);for(const[x,v]of Object.entries(a)){if(x==='class')e.className=v;else if(x.startsWith('on'))e.addEventListener(x.slice(2),v);else e.setAttribute(x,v)}for(const c of k.flat())e.append(c instanceof Node?c:document.createTextNode(c));return e};
const color=s=>s>=.9?'var(--good)':s>=.5?'var(--mid)':'var(--bad)';
const badge=(s,loop)=>$('span',{class:'badge',style:`background:${color(s)}`},`sim ${s.toFixed(2)}${loop?' · loop':''}`);
function prettyCall(c){const nl=c.indexOf('\n');const head=c.slice(0,nl).replace('[AGENT_TOOL_CALL name=','').replace(']','');let body=c.slice(nl+1);
 try{const a=JSON.parse(body);if(a&&typeof a.command==='string'){const rest=Object.fromEntries(Object.entries(a).filter(([k])=>!['command','conversation_id','llm_model'].includes(k)));body=a.command+(Object.keys(rest).length?'\n\n'+JSON.stringify(rest):'')}else body=JSON.stringify(a,null,1)}catch(e){}
 return [head,body]}
function lines(text,other){const set=new Set(other.split('\n').map(l=>l.trim()).filter(l=>l.length>3));const pre=$('pre');
 for(const l of text.split('\n')){const s=$('span',set.has(l.trim())?{class:'m'}:{},l+'\n');if(!set.has(l.trim()))s.style.display='block';pre.append(s)}
 if(!text)pre.append($('span',{style:'color:var(--muted)'},'(empty response)'));return pre}
function col(kind,title,text,other,extra){return $('div',{class:'col '+kind},$('h3',{},$('span',{},title),extra||''),lines(text,other))}
function callBox(call){const[name,body]=prettyCall(call);return $('div',{class:'call'},$('div',{class:'thead'},$('span',{class:'tag'},'agent tool call'),$('span',{class:'n'},name)),$('pre',{},body))}

// ---- Trace replay
function renderReplay(){const root=document.getElementById('replay');root.innerHTML='';
 if(!D.replay.length){root.append($('p',{class:'note'},'No replay data: run replay.py.'));return}
 let cur=0;const bar=$('div',{class:'bar'});
 D.replay.forEach((t,i)=>bar.append($('button',{class:'chip','aria-pressed':i===0,onclick:()=>{cur=i;draw()}},`trace ${i+1} · ${t.turns.length} calls`)));
 const play=$('button',{class:'btn',onclick:()=>playTrace()},'▶ Play');bar.append(play);
 root.append($('p',{class:'note'},'Held-out traces from teams the model never saw. At each call the simulator gets the real history up to that call and predicts the tool response greedily (teacher-forced). Highlighted lines appear verbatim on both sides.'),bar);
 const body=$('div');root.append(body);let timer=null;
 function draw(){[...bar.querySelectorAll('.chip')].forEach((b,i)=>b.setAttribute('aria-pressed',i===cur));body.innerHTML='';clearInterval(timer);
  const t=D.replay[cur];const sims=t.turns.filter(x=>!x.mask);const avg=k=>sims.reduce((a,x)=>a+x[k],0)/Math.max(1,sims.length);
  body.append($('p',{class:'note'},`Mean similarity to real: fine-tuned ${avg('sft_sim').toFixed(2)} · base ${avg('base_sim').toFixed(2)} · exact ${sims.filter(x=>x.sft.trim()===x.real.trim()).length}/${sims.length}`));
  const strip=$('div',{class:'strip'});t.turns.forEach((x,k)=>strip.append($('a',{href:'#t'+k,title:`#${k+1} ${x.label} sim ${x.sft_sim.toFixed(2)}`,style:`background:${x.mask?'var(--line)':color(x.sft_sim)}`})));body.append(strip);
  t.turns.forEach((x,k)=>{const base=document.getElementById('showBase').checked;
   const head=$('div',{class:'thead'},$('span',{class:'n'},`#${k+1}`),$('span',{class:'tag'},x.label),badge(x.sft_sim,x.sft_loop),x.mask?$('span',{class:'warn'},'real response truncated: not scored'):'');
   const card=$('div',{class:'turn',id:'t'+k},head);
   if(x.pre){const d=$('details',{},$('summary',{},`preceding end-user / agent text (${x.pre.length.toLocaleString()} chars)`),$('pre',{},x.pre.length>6000?x.pre.slice(0,6000)+'\n…':x.pre));card.append(d)}
   card.append(callBox(x.call));
   const cols=$('div',{class:'cols'+(base?'':' two')},col('real','Real response',x.real,x.sft),col('sft','Fine-tuned mock',x.sft,x.real,badge(x.sft_sim,x.sft_loop)));
   if(base)cols.append(col('base','Base mock',x.base,x.real,badge(x.base_sim,x.base_loop)));card.append(cols);body.append(card)})}
 function playTrace(){clearInterval(timer);const cards=[...body.querySelectorAll('.turn')];let k=0;
  const step=()=>{cards.forEach(c=>c.classList.remove('active'));if(k>=cards.length){clearInterval(timer);return}
   const c=cards[k];c.classList.add('active');c.scrollIntoView({behavior:'smooth',block:'start'});
   const pre=c.querySelector('.col.sft pre');const full=[...pre.childNodes];pre.innerHTML='';let i=0;const tick=setInterval(()=>{if(i>=full.length){clearInterval(tick);return}pre.append(full[i++]);pre.scrollTop=pre.scrollHeight},40);k++};
  step();timer=setInterval(step,3200)}
 draw();document.getElementById('showBase').onchange=()=>{draw();renderGallery()}}

// ---- Probe gallery
let galTool='all';
function renderGallery(){const root=document.getElementById('gallery');root.innerHTML='';const base=document.getElementById('showBase').checked;
 const tools=[...new Set(D.probes.map(p=>p.label))];const bar=$('div',{class:'bar'});
 ['all',...tools].forEach(t=>bar.append($('button',{class:'chip','aria-pressed':t===galTool,onclick:()=>{galTool=t;renderGallery()}},t)));
 root.append($('p',{class:'note'},'52 held-out calls, 4 per tool. Greedy output plus 8 samples at temperature 1 per model. Pick a sample number to compare it with the real response.'),bar);
 D.probes.forEach((p,i)=>{if(galTool!=='all'&&p.label!==galTool)return;
  const card=$('div',{class:'turn'},$('div',{class:'thead'},$('span',{class:'n'},`probe ${i+1}`),$('span',{class:'tag'},p.label),
   $('span',{class:'tag'},`fine-tuned: ${p.sft.distinct}/8 distinct samples`),base?$('span',{class:'tag'},`base: ${p.base.distinct}/8 distinct`):''),callBox(p.call));
  const mk=(m,kind,title)=>{const c=$('div',{class:'col '+kind});const show=j=>{const s=j<0?{text:p[m].greedy,sim:p[m].sim,loop:p[m].loop}:p[m].samples[j];
     c.innerHTML='';c.append($('h3',{},$('span',{},`${title} · ${j<0?'greedy':'sample '+(j+1)}`),badge(s.sim,s.loop)),sel,lines(s.text,p.real))};
   const sel=$('div',{class:'samples'},$('button',{class:'btn',onclick:()=>show(-1)},'G'),...p[m].samples.map((s,j)=>$('button',{class:'btn',title:'sim '+s.sim.toFixed(2),style:`border-color:${color(s.sim)}`,onclick:()=>show(j)},String(j+1))));
   show(-1);return c};
  const cols=$('div',{class:'cols'+(base?'':' two')},col('real','Real response',p.real,p.sft.greedy),mk('sft','sft','Fine-tuned'));if(base)cols.append(mk('base','base','Base'));
  card.append(cols);root.append(card)})}

document.querySelectorAll('.tabs button').forEach(b=>b.onclick=()=>{document.querySelectorAll('.tabs button').forEach(x=>x.setAttribute('aria-pressed',x===b));
 document.getElementById('replay').classList.toggle('hide',b.dataset.tab!=='replay');document.getElementById('gallery').classList.toggle('hide',b.dataset.tab!=='gallery')});
document.getElementById('theme').onclick=()=>{const r=document.documentElement;const dark=r.dataset.theme?r.dataset.theme==='dark':matchMedia('(prefers-color-scheme: dark)').matches;r.dataset.theme=dark?'light':'dark'};
renderReplay();renderGallery();
</script></body></html>"""

if __name__ == "__main__":
    main()
