"""Check the packaged runtime imports and renders without GPU weights or network."""
import json
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parent / "lora"))
import artifacts  # noqa: E402,F401
import grants  # noqa: E402,F401
import safetensors  # noqa: E402,F401
import torch  # noqa: E402,F401
import transformers  # noqa: E402,F401
import uvicorn  # noqa: E402,F401

import service  # noqa: E402
import vendor  # noqa: E402

vendor.verify()
backbone = json.loads((Path(__file__).resolve().parent / "backbone.json").read_text())
assert backbone["repository"] and len(backbone["revision"]) == 40, backbone
assert service.MAX_TOKENS == 32768
rendered = service.render({"template_revision": "qwen3@3", "thinking": "auto", "max_seq_len": 64},
                          [{"role": "user", "content": "hello"}])
assert rendered.text.endswith("<|im_start|>assistant\n"), rendered.text
cases = json.loads((Path(__file__).resolve().parent / "vendor/router_policy.json").read_text())["cases"]
for case in cases:
    got = service.RouterPolicy.from_config(case["config"]).decide(case["logits"], allowed=case.get("allowed"))
    assert got["choice"] == case["expected"]["choice"], case["name"]
print(f"Router runtime imports, renders and passes {len(cases)} shared policy cases.")
