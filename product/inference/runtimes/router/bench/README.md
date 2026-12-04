# Router runtime benchmarks

GPU-only scripts. They run against the runtime laid out the way the bundle lays it out:
`service.py`, `vendor/`, `backbone.json`, `kev_http.py` (from `runtimes/kev/adapter.py`)
and `lora/`, all in one directory. Each takes that directory as its first argument.

- `forward_bench.py RT [LAYER] [OUT]`: backbone latency by batch shape, including the
  first call of each shape (compile or autotune).
- `shape_check.py RT`: runs the warmup, then 200 random batches through the batcher, and
  reports any pass that stalled on a compile.
- `head_bench.py RT`: MLP head cost on the GPU, for one head and for 64 routers.
- `http_bench.py RT OUT`: starts `service.py` with 64 synthetic MLP router versions in 16
  workspaces (`--local-bundles`). It measures p50/p99 and requests/s at concurrency 1, 8,
  32 and 128 for ~1k and ~5k-token prompts, then runs a fairness test with one
  workspace flooding.

The README's tables came from these scripts on a Nebius H100 (`gradctl compute`).
