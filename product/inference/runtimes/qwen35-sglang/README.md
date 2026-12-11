# Qwen3.5 training-base runtime

Serves the five Qwen bases grad trains on, with customers' LoRA adapters, on one H200. One
[Dockerfile](../../bundles/qwen35-sglang/Dockerfile) builds five bundles: a host picks a runtime by image digest and
rejects environment overrides, so each bundle's `qwen35-bundle` file names its one model.

| Bundle              | Model               | GPU memory budget | GPU                      |
| ------------------- | ------------------- | ----------------- | ------------------------ |
| `qwen35-08b-sglang` | `Qwen/Qwen3.5-0.8B` | 12 GiB            | shared by the four small |
| `qwen35-2b-sglang`  | `Qwen/Qwen3.5-2B`   | 16 GiB            | shared                   |
| `qwen35-4b-sglang`  | `Qwen/Qwen3.5-4B`   | 26 GiB            | shared                   |
| `qwen35-9b-sglang`  | `Qwen/Qwen3.5-9B`   | 46 GiB            | shared                   |
| `qwen38-27b-sglang` | `Qwen/Qwen3.8-27B`  | 118 GiB           | its own                  |

The supervisor, service, SGLang build and adapter loader are the GLM SGLang bundle's. What differs:

- `engine.py` starts SGLang. `--mem-fraction-static` is a share of the memory free when SGLang starts, so it is computed
  from the budget then, and a budget that does not fit stops the start. Models on one GPU start one at a time, under a
  host-wide lock in the runtime user's cache that is held until the engine is healthy.
- Two SGLang patches: a checkpoint that leaves any parameter unloaded fails to start, and a model never exceeds its
  budget when another model exits while it is loading.
- The 0.8B and 2B think only when a request asks with `chat_template_kwargs: {"enable_thinking": true}`; the others
  think unless it is `false`. SGLang cannot read the small models' default from their templates, so it is a flag.
- Text only: the engine rejects image, video and audio input, whose URLs the GPU host would otherwise fetch.
- The 27B reports estimated energy; models that share a GPU do not, because the estimate divides the whole GPU's power
  among one engine's requests.
