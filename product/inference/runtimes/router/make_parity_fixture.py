"""Regenerate the parity fixtures from grad's router recipe (run in a grad-trainer environment).

- ``fixtures/render_parity.json``: what ``RouterTask._encode``, the recipe's own encoder,
  produces for a set of conversations, namely the rendered prompt text and its token IDs.
  test_service.py checks the runtime renders the same text, and the same IDs when the
  tokenizer is available.
- ``fixtures/feature_parity.json`` (with ``--features``, on a CUDA host): the backbone
  features ``RouterTask.pooled`` computes for those prompts, batched in the recipe's
  ``encode_batches`` order, on the cut model from ``tc.load_text_prefix``.
  test_gpu_parity.py checks the runtime's own features against them.
- ``fixtures/head_parity.json`` (with ``--features``): a head built and fitted by the recipe's
  own ``MLPHead`` on those features (random targets, 16 hidden units to keep the fixture
  small; the runtime's code path does not depend on the width), its tensors exactly as the
  bundle exports them, and the trainer's logits for every case. test_service.py checks the
  runtime's head reproduces those logits from the same features; test_gpu_parity.py checks
  them end to end from the runtime's own backbone.

    PYTHONPATH=<grad>/server/trainer python make_parity_fixture.py MODEL_DIR GRAD_COMMIT [--features | --head-from-features]

MODEL_DIR is the Qwen/Qwen3.5-2B snapshot at the revision in bundles/router-heads/backbone.json.
"""
import base64
import json
from pathlib import Path
import sys
from types import SimpleNamespace

import torch
from transformers import AutoTokenizer

from grad_trainer.backends import torch_common as tc
from grad_trainer.backends.torch_task import TorchTask
from grad_trainer.recipes.data import prompt_messages
from grad_trainer.recipes.router import ROUTER_LAYER, ROUTER_MAX_SEQ_LEN, MLPHead, RouterTask, encode_batches

ROOT = Path(__file__).resolve().parent
PINNED = ROOT.parents[1] / "bundles/router-heads/backbone.json"
BACKBONE = json.loads((PINNED if PINNED.exists() else ROOT / "backbone.json").read_text())  # or the packaged copy
ANSWER = {"role": "assistant", "content": "ok"}
CONVERSATIONS = [
    [{"role": "user", "content": "I was charged twice. Please fix this today."}],
    [{"role": "system", "content": "You are a support agent."}, {"role": "user", "content": "Where is my order #1234?"}],
    [
        {"role": "system", "content": "Answer briefly."},
        {"role": "user", "content": "What's 2+2?"},
        {"role": "assistant", "content": "<think>simple</think>4"},
        {"role": "user", "content": "And times 3?"},
    ],
    [
        {"role": "user", "content": "Weather in Paris?"},
        {"role": "assistant", "content": "", "tool_calls": [{"type": "function", "function": {"name": "weather", "arguments": {"city": "Paris"}}}]},
        {"role": "tool", "content": "18C, sunny"},
        {"role": "user", "content": "Should I bring a coat?"},
    ],
    [{"role": "user", "content": [{"type": "text", "text": "Part one."}, {"type": "text", "text": "Part two."}]}],
    [{"role": "user", "content": "Ünïcödé — 日本語 and emoji 🙂, plus a long tail " + "word " * 300}],
    [{"role": "user", "content": "Summarize this incident report: " + "the pod restarted after an OOM kill; " * 900}],
]
CONFIGS = [
    {"template_revision": "qwen3.5@1", "thinking": "auto", "preserve_thinking": False, "max_seq_len": ROUTER_MAX_SEQ_LEN},
    {"template_revision": "qwen3.5@1", "thinking": "auto", "preserve_thinking": False, "max_seq_len": 64},
]


def encoder(tokenizer, cfg):
    spec = SimpleNamespace(train_on="last", thinking=cfg["thinking"], preserve_thinking=cfg["preserve_thinking"],
                           template_revision=cfg["template_revision"])
    task = SimpleNamespace(spec=spec, _template=cfg["template_revision"], tokenizer=tokenizer,
                           max_len=cfg["max_seq_len"], candidates=["a", "b"], _raw_token_lengths=[])
    task.render = lambda messages, key, **kw: TorchTask.render(task, messages, key, **kw)
    task.tokenize = lambda rendered, max_len: TorchTask.tokenize(task, rendered, max_len)
    return task


def features(model_dir, cases):
    """RouterTask.pooled over the recipe's own encode batches, on the cut backbone."""
    device = torch.device("cuda")
    resolved = SimpleNamespace(path=Path(model_dir), model_id="qwen/qwen3.5-2b")
    tokenizer = AutoTokenizer.from_pretrained(model_dir)
    task = SimpleNamespace(base=tc.load_text_prefix(resolved, device, BACKBONE["layer"]), device=device,
                           pad_id=int(tokenizer.pad_token_id))
    out = [None] * len(cases)
    for batch in encode_batches([len(c["ids"]) for c in cases]):
        states = RouterTask.pooled(task, [cases[i]["ids"] for i in batch]).cpu()
        for i, state in zip(batch, states):
            out[i] = state
    return torch.stack(out).float().contiguous()


def f32(tensor):
    return {"shape": list(tensor.shape),
            "f32le": base64.b64encode(tensor.detach().cpu().float().contiguous().numpy().astype("<f4").tobytes()).decode()}


def head_parity(found, device="cuda"):
    """The recipe's MLP head fitted on the trainer's features, exported, with its logits and the
    recipe's contract fingerprint for its candidates and fallback."""
    torch.manual_seed(0)
    candidates = ["cheap", "mid", "strong"]
    head = MLPHead()
    head.hidden = 16
    module = head.build(found.shape[1], len(candidates)).to(device)
    x = found.to(device)
    y = torch.rand(len(x), len(candidates), generator=torch.Generator().manual_seed(1)).to(device)
    head.fit(module, (x, y, torch.ones_like(y)), None, 0)
    module.eval()
    with torch.no_grad():
        logits = module(x)
    tensors = {k: v.contiguous() for k, v in module.state_dict().items()}  # what export_backbone saves
    fingerprint = RouterTask.fingerprint(SimpleNamespace(candidates=candidates, fallback=candidates[-1]))
    return {"head": {**head.config(), "hidden": head.hidden}, "candidates": candidates,
            "fallback_model": candidates[-1], "fingerprint": fingerprint,
            "tensors": {k: f32(v) for k, v in tensors.items()}, "logits": f32(logits)}


def fixture_features():
    """fixtures/feature_parity.json's features (grad's encoder on an H100), as a tensor."""
    import numpy

    fixture = json.loads((ROOT / "fixtures/feature_parity.json").read_text())
    raw = numpy.frombuffer(base64.b64decode(fixture["features_f32le"]), dtype="<f4").reshape(fixture["shape"])
    return torch.from_numpy(raw.copy())


def main():
    model_dir, commit = sys.argv[1], sys.argv[2]
    assert BACKBONE["layer"] == ROUTER_LAYER, (BACKBONE, ROUTER_LAYER)
    tokenizer = AutoTokenizer.from_pretrained(model_dir)
    cases = []
    for cfg in CONFIGS:
        task = encoder(tokenizer, cfg)
        for conversation in CONVERSATIONS:
            # A router record is the conversation plus a scored answer; the recipe trains on its prompt.
            prompt = prompt_messages({"messages": conversation + [ANSWER]})
            text = task.render(prompt, "case", add_generation_prompt=True, train_on="last").text
            ids = RouterTask._encode(task, {"prompt": prompt, "key": "case", "scores": {"a": 1.0}}, held_out=False)["ids"]
            # The SDKs send the conversation the developer will send the LLM, which ends before the answer.
            cases.append({"config": cfg, "messages": conversation, "text": text, "ids": [int(i) for i in ids]})
    out = {"grad_commit": commit, "tokenizer": f"{BACKBONE['repository']}@{BACKBONE['revision']}", "cases": cases}
    fixtures = ROOT / "fixtures"
    if "--features" in sys.argv:
        found = features(model_dir, cases)  # float32 [cases, hidden], little-endian below
        (fixtures / "head_parity.json").write_text(json.dumps({"grad_commit": commit, **head_parity(found)}) + "\n")
        (fixtures / "feature_parity.json").write_text(json.dumps({
            "grad_commit": commit, "layer": BACKBONE["layer"], "dtype": "bfloat16",
            "device": torch.cuda.get_device_name(), "shape": list(found.shape),
            "features_f32le": base64.b64encode(found.numpy().astype("<f4").tobytes()).decode(),
        }, indent=1) + "\n")
    elif "--head-from-features" in sys.argv:
        # No GPU: refit the head on the CPU over the committed feature fixture (the encoder is
        # unchanged), with this grad commit's MLPHead, exporter and fingerprint.
        (fixtures / "head_parity.json").write_text(
            json.dumps({"grad_commit": commit, **head_parity(fixture_features(), "cpu")}) + "\n")
    (fixtures / "render_parity.json").write_text(json.dumps(out, indent=1, ensure_ascii=False) + "\n")


if __name__ == "__main__":
    main()
