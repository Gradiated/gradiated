"""Backbone-only latency: single prompts at several lengths and batches, plus first-call cost
of new shapes (autotune), using the runtime's own load_backbone."""
import importlib.util
import json
from pathlib import Path
import statistics
import sys
import time

RUNTIME = Path(sys.argv[1])
sys.path.insert(0, str(RUNTIME))
spec = importlib.util.spec_from_file_location("service", RUNTIME / "service.py")
service = importlib.util.module_from_spec(spec)
sys.modules["service"] = service
spec.loader.exec_module(service)
import torch  # noqa: E402

pinned = json.loads((RUNTIME / "backbone.json").read_text())
layer = int(sys.argv[2]) if len(sys.argv) > 2 else pinned["layer"]
t0 = time.time()
spec_, tok, forward = service.load_backbone(pinned["repository"], pinned["revision"], layer, "cuda", "bfloat16",
                                            str(Path.home() / "hf"))
print(json.dumps({"layer": layer, "load_s": round(time.time() - t0, 1), "hidden": spec_.hidden_size,
                  "mem_gib": round(torch.cuda.memory_allocated() / 2**30, 2)}), flush=True)
out = {"layer": layer, "rows": []}
for batch, length in ((1, 128), (1, 512), (1, 1024), (1, 2048), (1, 4096), (1, 8192), (8, 1024), (32, 1024),
                      (64, 1024), (8, 4096), (16, 4096)):
    width = service.padded_width(length)
    seqs = [[1000 + (i * 7 + j) % 5000 for j in range(length)] for i in range(batch)]
    torch.cuda.synchronize()
    t = time.perf_counter()
    forward(seqs, width)
    torch.cuda.synchronize()
    first = (time.perf_counter() - t) * 1000
    times = []
    for _ in range(20 if batch * length <= 65536 else 5):
        torch.cuda.synchronize()
        t = time.perf_counter()
        forward(seqs, width)
        torch.cuda.synchronize()
        times.append((time.perf_counter() - t) * 1000)
    row = {"batch": batch, "tokens": length, "first_ms": round(first, 1), "p50_ms": round(statistics.median(times), 2),
           "min_ms": round(min(times), 2), "tok_per_s": round(batch * length / (statistics.median(times) / 1000))}
    print(json.dumps(row), flush=True)
    out["rows"].append(row)
# A new, unseen width (not a multiple seen above) to show autotune/compile cost on first use.
seqs = [[1000] * 1300]
t = time.perf_counter(); forward(seqs, service.padded_width(1300)); torch.cuda.synchronize()
out["new_shape_first_ms"] = round((time.perf_counter() - t) * 1000, 1)
out["peak_mem_gib"] = round(torch.cuda.max_memory_allocated() / 2**30, 2)
print(json.dumps({k: v for k, v in out.items() if k != "rows"}), flush=True)
Path(sys.argv[3] if len(sys.argv) > 3 else f"forward-L{layer}.json").write_text(json.dumps(out, indent=1))
