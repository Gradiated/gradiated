"""Regenerate fixtures/render_parity.json from grad's trainer (run in a grad-trainer environment).

The fixture holds what RouterTask._encode, the router recipe's own encoder, produces for a set
of conversations: the rendered prompt text and its token IDs. test_service.py checks the
runtime renders the same text, and the same IDs when the tokenizer is available.

    PYTHONPATH=<grad>/server/trainer python make_parity_fixture.py TOKENIZER_DIR GRAD_COMMIT
"""
import json
from pathlib import Path
import sys
from types import SimpleNamespace

from transformers import AutoTokenizer

from grad_trainer.backends.torch_task import TorchTask
from grad_trainer.recipes.data import prompt_messages
from grad_trainer.recipes.router import RouterTask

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
]
CONFIGS = [
    {"template_revision": "qwen3@3", "thinking": "auto", "preserve_thinking": False, "max_seq_len": 32768},
    {"template_revision": "qwen3@3", "thinking": "auto", "preserve_thinking": False, "max_seq_len": 64},
]


def encode(tokenizer, cfg, prompt):
    spec = SimpleNamespace(train_on="last", thinking=cfg["thinking"], preserve_thinking=cfg["preserve_thinking"],
                           template_revision=cfg["template_revision"])
    task = SimpleNamespace(spec=spec, _template=cfg["template_revision"], tokenizer=tokenizer,
                           max_len=cfg["max_seq_len"], candidates=["a", "b"], _raw_token_lengths=[])
    task.render = lambda messages, key, **kw: TorchTask.render(task, messages, key, **kw)
    task.tokenize = lambda rendered, max_len: TorchTask.tokenize(task, rendered, max_len)
    text = task.render(prompt, "case", add_generation_prompt=True, train_on="last").text
    ids = RouterTask._encode(task, {"prompt": prompt, "key": "case", "scores": {"a": 1.0}})["ids"]
    return text, [int(i) for i in ids]


def main():
    tokenizer = AutoTokenizer.from_pretrained(sys.argv[1])
    cases = []
    for cfg in CONFIGS:
        for conversation in CONVERSATIONS:
            # A router record is the conversation plus a scored answer; the recipe trains on its prompt.
            prompt = prompt_messages({"messages": conversation + [ANSWER]})
            text, ids = encode(tokenizer, cfg, prompt)
            # The SDKs send the conversation the developer will send the LLM, which ends before the answer.
            cases.append({"config": cfg, "messages": conversation, "text": text, "ids": ids})
    out = {"grad_commit": sys.argv[2], "tokenizer": "Qwen/Qwen3-0.6B@c1899de289a04d12100db370d81485cdf75e47ca",
           "cases": cases}
    Path(__file__).with_name("fixtures").joinpath("render_parity.json").write_text(json.dumps(out, indent=1, ensure_ascii=False) + "\n")


if __name__ == "__main__":
    main()
