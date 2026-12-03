"""After the runtime's own warmup, random pass shapes must never stall on a compile."""
import importlib.util, json, random, sys, time
from pathlib import Path
RUNTIME = Path(sys.argv[1]); sys.path.insert(0, str(RUNTIME))
spec = importlib.util.spec_from_file_location("service", RUNTIME / "service.py")
service = importlib.util.module_from_spec(spec); sys.modules["service"] = service; spec.loader.exec_module(service)
import torch
pinned = json.loads((RUNTIME / "backbone.json").read_text())
spec_, tok, forward = service.load_backbone(pinned["repository"], pinned["revision"], pinned["layer"], "cuda", "bfloat16", str(Path.home() / "hf"))
t = time.time(); service.warm(tok, forward, spec_); print(json.dumps({"warm_s": round(time.time() - t, 1)}), flush=True)
rng = random.Random(1)
worst = []
shapes = set()


def timed(rows, width):
    torch.cuda.synchronize(); t = time.perf_counter()
    out = forward(rows, width); torch.cuda.synchronize()
    ms = (time.perf_counter() - t) * 1000
    shapes.add((len(rows), width))
    # Compute grows a little faster than linearly with width (attention); a compile stall is seconds.
    expected = 40 + len(rows) * width / 80_000 * 1000 * (1 + width / 32768)
    if ms > max(expected * 1.5, 300):
        worst.append({"rows": len(rows), "width": width, "ms": round(ms, 1)})
    return out


batcher = service.Batcher(timed)
for i in range(200):
    n = rng.choice([1, 1, 1, 2, 3, 5, 7, 12, 20, 33, 64])
    lengths = [rng.choice([rng.randint(20, 600), rng.randint(600, 4096), rng.randint(4097, 9000)]) if rng.random() < 0.85 else rng.randint(9000, 32768) for _ in range(n)]
    for j, L in enumerate(lengths):
        batcher.submit(f"t{j % 4}", [1000 + (k * 13) % 4000 for k in range(L)])
    while batcher.queued:
        batcher.run_batch(batcher.take())
print(json.dumps({"distinct_shapes": len(shapes), "unwarmed": sorted(shapes - set(service.warmup_shapes()))}), flush=True)
print(json.dumps({"passes_checked": "200 batches", "slow_passes": worst}), flush=True)
