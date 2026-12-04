"""MLP head cost on the GPU: one head over 1 and 64 rows, and 64 distinct heads over one row each."""
import importlib.util, json, statistics, sys, time
from pathlib import Path
RT = Path(sys.argv[1]); sys.path.insert(0, str(RT))
spec = importlib.util.spec_from_file_location("service", RT / "service.py")
service = importlib.util.module_from_spec(spec); sys.modules["service"] = service; spec.loader.exec_module(service)
import torch
from grad_router import RouterPolicy
H, U, C = 2048, 256, 8
cfg = {"candidates": [f"m{i}" for i in range(C)], "route_order": [f"m{i}" for i in range(C - 1)], "fallback_model": f"m{C-1}",
       "policy": "threshold", "threshold": 0.6, "lambda": None, "temperature": 1.0, "pricing": None}
def head():
    m = torch.nn.Sequential(__import__("collections").OrderedDict([("ln", torch.nn.LayerNorm(H)), ("fc1", torch.nn.Linear(H, U)),
        ("gelu", torch.nn.GELU()), ("fc2", torch.nn.Linear(U, C))])).cuda().eval().requires_grad_(False)
    return service.Head(cfg, RouterPolicy.from_config(cfg), m, service.head_bytes(H, U, C))
heads = [head() for _ in range(64)]
x = torch.randn(64, H, device="cuda")
def timeit(fn, n=200):
    for _ in range(10): fn()
    torch.cuda.synchronize(); ts = []
    for _ in range(n):
        t = time.perf_counter(); fn(); torch.cuda.synchronize(); ts.append((time.perf_counter() - t) * 1000)
    return round(statistics.median(ts), 3), round(sorted(ts)[int(0.99 * len(ts))], 3)
out = {"one_head_1_row_ms": timeit(lambda: heads[0].apply(x, [0])),
       "one_head_64_rows_ms": timeit(lambda: heads[0].apply(x, list(range(64)))),
       "64_heads_1_row_each_ms": timeit(lambda: [h.apply(x, [i]) for i, h in enumerate(heads)], 50),
       "head_bytes": service.head_bytes(H, U, C), "gpu_mem_per_head_mib": round(service.head_bytes(H, U, C) / 2**20, 2)}
print(json.dumps(out))
