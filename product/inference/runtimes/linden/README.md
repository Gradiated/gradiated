# linden-1 runtime

Native SystemOne serving for `gradiated/linden-1`, a 31B Gemma 4 decision model, behind the gateway's
`/v1/systemone` contract (`product/packages/contracts/src/systemone.ts`), the API the TypeSafe SDK calls.

- `service.py`: Kev's bounded ASGI adapter (`kev_http`) in front of a loopback SGLang 0.5.21 engine started from the
  pinned Hub revision (weights, configuration and tokenizer only; no repository code runs). The pinned
  revision is the FP8 checkpoint (compressed-tensors, FP8 dynamic: per-channel weight scales, per-token activation
  scales), which SGLang loads as FP8 from its config. It matches BF16 on Decision Index 0.3 (70.50 against 70.49 on
  11,025 questions) and is 21% faster on an 8,500-token request on a B300 (367 ms against 469). `LINDEN_QUANTIZATION`
  can still ask SGLang to quantize a BF16 revision on load.
- `prompt.py`: linden-1's prompt format and readout. The state becomes chat turns; each question is a block of
  lettered options; a request whose single read fits 3,000 tokens is written twice, and a longer one is read once
  after a header listing the questions. The answer is the softmax of the option labels' next-token log probabilities
  (score questions at temperature 0.6944). This is the format linden-1 was trained and evaluated with: on 8,510 real
  requests (21,900 questions) it renders byte-identical prompts to the reference implementation it was evaluated
  with.

## Request flow

Every question of a request shares the prompt up to its question block. When the whole request, with that prefix
repeated per question, fits 4,096 tokens, all questions go to SGLang in one batched pass (2-5 questions about a short
state take 48 ms on a B300 instead of 96 ms for prefix-then-questions). Larger requests prefill the shared prefix
first and then score every question against the cached prefix. Each call asks SGLang for one token and only the
option labels' log probabilities.

## Contract

- Questions: `noul`, `choice` (1-255 options; a single-option choice is answered without the model) and `score`
  (2-255 levels), up to 1,024 per request, any JSON in instructions and criteria. Text only: images, audio and files are
  rejected with 422.
- Answers carry exactly the gateway's fields: `noul`; `choice`, `confidence`, `probabilities`; `score`, `legend`
  (level index to description text), `confidence`, `probabilities`. Answers that would fail the gateway's checks mark
  the runtime unhealthy instead of being returned.
- Usage counts the request's distinct prompt tokens (the shared prefix once); output tokens are always 0.
- Prompts over 32,768 tokens get 422, never truncation. Up to 8 requests run at once; a ninth gets 429.

## Published decision models

grad's decision recipe trains one small head per question on frozen linden-1 (`decision_bundle` format version 3).
A published version runs on this runtime's engine, next to linden-1 itself (`decision.py`):

- **Request.** The gateway sends `model` = the version's runtime name, `<workspace UUID>/<version UUID>`. `questions` is
  any non-empty subset of the trained ones, with matching types; a choice question takes exactly its trained option
  set (in any order), a score question its trained number of levels. Anything else is `422` naming the trained
  questions or options. Instructions and criteria text are used as sent.
- **Forward pass.** The request is rendered with every trained question, in bundle order: the questions it sends
  with its own wording, the others with their trained definitions, choice criteria in trained option order. This is
  how grad renders training records, so any subset in any order gets the training-time prompt for its questions
  (whether the request is read twice or with a question header depends on the whole set). Only the requested
  questions' prompts go to SGLang, with the same batching as linden-1. SGLang also returns each prompt's last hidden state (the final post-norm state at
  the token after `Answer:`): the engine starts with `--return-hidden-states-mode last` and decision requests ask
  `return_hidden_states: "last"`, so only that one vector per prompt is kept. linden-1 requests ask for none.
- **Answer.** `logits = alpha * base + fc2(gelu(fc1(layer_norm(h))))`, with `base` the option-label log probabilities
  (noul: `true` minus `false`), in float32 numpy; then the version's calibrated temperature, and exactly linden-1's
  answer fields. `fixtures/decision_parity.json` holds heads, inputs, logits and answers from grad's own recipe code
  (`make_decision_fixture.py`); the tests match it to 1e-5, and a float64 reference at linden-1's width.
- **Head failures.** The engine call only collects log probabilities and hidden states; heads run after it. A head
  that produces non-finite logits or an answer the gateway would refuse fails that version only: `503` (qualification
  `422 invalid_adapter`), and the version is dropped and remembered as failed for 30 seconds. It never marks the
  runtime unhealthy, so linden-1 and other versions keep serving.
- **Bundles.** A version's bundle comes through the adapter grant path (`GRADIATED_API_BASE_URL`,
  `LORA_DOWNLOAD_HOSTS`), is verified against its manifest (`lora/artifacts.py`) and kept under
  `${GRADIATED_RUNTIME_DIR}/lora/decision-heads` (64 versions and 8 GiB including downloads in progress, least
  recently used out; staging a crash left behind is removed). The shared loader is
  `lora/head_bundles.py`. A bundle loads only if it is a `frozen_head` `residual_mlp` trained on
  `gradiated/linden-1` at the BF16 revision grad extracts features with, for this runtime's serving revision,
  `prompt.py` (by SHA-256) and hidden size, with finite F32 tensors of the declared shapes and magnitude at most 10^4, trained definitions for every question, and at most
  64 questions; anything else is `503` for that version only and `422 invalid_adapter` in qualification. A grant
  the API cannot give, a malformed grant or a truncated or corrupted download is retryable (`503`,
  `adapter_unavailable`), never invalid. Heads stay in memory up to 2 GiB, least recently used out; a failed
  load is remembered for 30 seconds, and only the request that starts a load waits for it: another request for that version gets `503` with
  `Retry-After: 2` at once.
  At most 2 versions load at once; a request that needs another cold load meanwhile gets `503` with
  `Retry-After: 2` (qualification `503 capacity_unavailable`). A cold load gives back its request slot while it
  downloads and parses, so loads never take the 8 slots linden-1 and warm versions use.
  Without `GRADIATED_API_BASE_URL` the runtime serves linden-1 only and versions answer `503`.
- **Qualification.** `POST /internal/adapters/probe` with `{name: <version UUID>, workspace_id}` loads the version and
  answers every trained question once with its trained definition: `{ready: true}`, `422 invalid_adapter` for a bundle this runtime cannot serve,
  `503 adapter_unavailable` when it cannot be fetched.
- **Metrics.** `/metrics` adds decision requests, loaded versions, head bytes, loads, load failures and evictions.

### Running locally

On a GPU box, `decision_dev.py` stages the runtime in the bundle's layout with its Python environment, writes test
bundles and sends requests. An `identity` bundle (zero residual, linden-1's temperatures) must answer exactly as
linden-1 does, which checks the hidden-state path end to end without a trained bundle:

```sh
python decision_dev.py stage --out /work/linden-rt --venv /work/linden-venv
python decision_dev.py synth-bundle --out /work/bundles --version 11111111-2222-4333-8444-555555555555
/work/linden-rt/run.sh --port 8020 --local-bundles /work/bundles    # --checkpoint DIR for a local snapshot
python decision_dev.py compare --version 00000000-0000-4000-8000-000000000000/11111111-2222-4333-8444-555555555555 \
  --expect-identical
```

A grad-trained bundle goes in `/work/bundles/<version UUID>/` the same way (`decision_config.json`,
`decision_head.safetensors`). `decision_dev.py hidden` dumps a bare SGLang server's hidden states for comparison with
grad's BF16 feature extraction.

## Kernels

The bundle ships FlashInfer's prebuilt ops (`flashinfer-jit-cache`) and the TRT-LLM attention kernels SGLang uses for
Gemma 4 on B300 (`artifacts.json`, checksummed, seeded into FlashInfer's cache before every start), so a host never
compiles or downloads kernels.
