"""Router runtime benchmark on one GPU: backbone forward latency, then HTTP p50/p99 and
throughput at concurrency 1/8/32/128 for ~1k and ~4k-token prompts across many tenants and
router versions, then a fairness run (one tenant flooding, one light)."""
import asyncio
import json
import os
from pathlib import Path
import random
import statistics
import subprocess
import sys
import time
import uuid

import httpx

RUNTIME = Path(sys.argv[1])  # product/inference/runtimes/router (with kev_http.py and lora/ beside it)
OUT = Path(sys.argv[2])
PORT = 8019
WORDS = ("route the request to a model that can answer billing refund invoice order shipping delay "
         "password reset account locked api error timeout python stack trace kubernetes pod crash "
         "summarize this contract clause translate into french write a haiku about autumn").split()


def pct(values, p):
    values = sorted(values)
    return values[min(len(values) - 1, int(round(p / 100 * (len(values) - 1))))]


def render_sha256(cfg):
    """The runtime's own hash of grad's RENDER_PROBE for these settings (service.render_sha256)."""
    import importlib.util

    sys.path.insert(0, str(RUNTIME))
    spec = importlib.util.spec_from_file_location("router_service", RUNTIME / "service.py")
    service = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = service
    spec.loader.exec_module(service)
    return service.render_sha256(cfg)


def fingerprint(candidates, fallback):
    body = json.dumps({"candidates": sorted(candidates), "fallback": fallback}, sort_keys=True,
                      separators=(",", ":"), ensure_ascii=False)
    import hashlib
    return hashlib.sha256(body.encode()).hexdigest()


def make_bundles(root, tenants=16, versions=4, hidden=2048, layer=12, units=256):
    import torch
    from safetensors.torch import save_file

    names = []
    for t in range(tenants):
        ws = str(uuid.UUID(int=(t + 1) << 64 | 0x7000_8000_0000_0000))
        for v in range(versions):
            vid = str(uuid.uuid4())
            cands = [f"model-{i}" for i in range(4 + (t + v) % 5)]
            cfg = {"format": "router_bundle", "format_version": 3, "candidates": cands,
                   "route_order": cands[:-1], "fallback_model": cands[-1], "policy": "threshold", "lambda": None,
                   "threshold": 0.6, "temperature": 1.0, "temperatures": {c: 1.0 for c in cands}, "pricing": None,
                   "max_quality_drop": 0.02, "calibrated": True, "head_file": "router_head.safetensors",
                   "adapter": {"kind": "frozen_head"}, "pooling": "last_token", "hidden_size": hidden,
                   "max_seq_len": 8192, "layer": layer, "truncation_side": "left",
                   "chat_template_kwargs": {"add_generation_prompt": True, "enable_thinking": True},
                   "template_revision": "qwen3.5@1", "thinking": "auto", "preserve_thinking": False,
                   "base_model": "qwen/qwen3.5-2b", "base_model_repo": "Qwen/Qwen3.5-2B",
                   "base_model_revision": "15852e8c16360a2fea060d615a32b45270f8a8fc",
                   "serving_revision": "15852e8c16360a2fea060d615a32b45270f8a8fc",
                   "head": {"kind": "mlp", "hidden": units, "activation": "gelu_erf", "layer_norm_eps": 1e-5}}
            cfg["render_sha256"] = render_sha256(cfg)
            cfg["fingerprint"] = fingerprint(cands, cands[-1])
            d = root / vid
            d.mkdir(parents=True, exist_ok=True)
            (d / "router_config.json").write_text(json.dumps(cfg))
            save_file({"norm.weight": torch.ones(hidden), "norm.bias": torch.zeros(hidden),
                       "fc1.weight": torch.randn(units, hidden) * 0.02, "fc1.bias": torch.zeros(units),
                       "fc2.weight": torch.randn(len(cands), units) * 0.05, "fc2.bias": torch.zeros(len(cands))},
                      str(d / "router_head.safetensors"))
            names.append((ws, vid, cands))
    return names


def prompt(rng, words):
    return [{"role": "system", "content": "You are a helpful support assistant."},
            {"role": "user", "content": " ".join(rng.choice(WORDS) for _ in range(words))}]


async def run(client, routers, words, concurrency, total, rng, tenant_filter=None, stop=None):
    lat, tokens, errors = [], [], {}
    queue = list(range(total)) if total else None

    async def worker(i):
        local = random.Random(i)
        while True:
            if stop is not None:
                if stop.is_set():
                    return
            elif not queue:
                return
            else:
                queue.pop()
            ws, vid, cands = local.choice(routers if tenant_filter is None else tenant_filter)
            body = {"model": f"{ws}/{vid}", "state": prompt(local, words),
                    "questions": {"model": {"type": "choice", "criteria": {c: None for c in cands}}}}
            t0 = time.perf_counter()
            r = await client.post(f"http://127.0.0.1:{PORT}/v1/systemone", json=body, timeout=30)
            dt = (time.perf_counter() - t0) * 1000
            if r.status_code == 200:
                lat.append(dt)
                tokens.append(r.json()["usage"]["input_tokens"])
            else:
                errors[r.status_code] = errors.get(r.status_code, 0) + 1

    t0 = time.perf_counter()
    await asyncio.gather(*(worker(i) for i in range(concurrency)))
    wall = time.perf_counter() - t0
    return {"concurrency": concurrency, "requests": len(lat), "errors": errors,
            "p50_ms": round(pct(lat, 50), 1) if lat else None, "p99_ms": round(pct(lat, 99), 1) if lat else None,
            "mean_tokens": round(statistics.mean(tokens)) if tokens else None, "rps": round(len(lat) / wall, 1)}


async def main_async(routers):
    rng = random.Random(0)
    results = {"http": [], "fairness": {}}
    limits = httpx.Limits(max_connections=256, max_keepalive_connections=256)
    async with httpx.AsyncClient(limits=limits) as client:
        for words, label in ((1150, "1k"), (4600, "4k")):
            await run(client, routers, words, 8, 32, rng)  # warm heads and shapes
            for c in (1, 8, 32, 128):
                total = max(64, c * 8) if label == "1k" else max(48, c * 4)
                res = await run(client, routers, words, c, total, rng)
                res["prompt"] = label
                print(json.dumps(res), flush=True)
                results["http"].append(res)
        # Fairness: tenant A floods at 128 concurrent 4k prompts; tenant B sends one 1k prompt at a time.
        heavy = [r for r in routers if r[0] == routers[0][0]]
        light = [r for r in routers if r[0] == routers[-1][0]]
        alone = await run(client, routers, 1150, 1, 40, rng, tenant_filter=light)
        stop = asyncio.Event()
        flood = asyncio.create_task(run(client, routers, 4600, 128, 0, rng, tenant_filter=heavy, stop=stop))
        await asyncio.sleep(3)
        contended = await run(client, routers, 1150, 1, 40, rng, tenant_filter=light)
        stop.set()
        flooded = await flood
        results["fairness"] = {"light_alone": alone, "light_during_flood": contended, "heavy_flood": flooded}
        print(json.dumps(results["fairness"]), flush=True)
        metrics = (await client.get(f"http://127.0.0.1:{PORT}/metrics")).text
        results["metrics"] = metrics
    return results


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    bundles = OUT / "bundles"
    routers = make_bundles(bundles)
    env = dict(os.environ, HF_HOME=str(Path.home() / "hf"))
    log = open(OUT / "service.log", "w")
    proc = subprocess.Popen([sys.executable, str(RUNTIME / "service.py"), "--port", str(PORT),
                             "--backbone-file", str(RUNTIME / "backbone.json"), "--local-bundles", str(bundles)],
                            env=env, stdout=log, stderr=subprocess.STDOUT)
    try:
        t0 = time.time()
        while True:
            try:
                if httpx.get(f"http://127.0.0.1:{PORT}/health", timeout=2).status_code == 200:
                    break
            except httpx.HTTPError:
                pass
            if proc.poll() is not None or time.time() - t0 > 900:
                raise SystemExit("service did not start; see service.log")
            time.sleep(2)
        print(f"ready in {time.time() - t0:.0f}s", flush=True)
        results = asyncio.run(main_async(routers))
        results["startup_seconds"] = round(time.time() - t0)
        (OUT / "results.json").write_text(json.dumps(results, indent=1))
    finally:
        proc.terminate()
        proc.wait(30)


if __name__ == "__main__":
    main()
