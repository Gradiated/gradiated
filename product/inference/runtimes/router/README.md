# Router runtime

Native SystemOne serving for routers trained with grad's router recipe
(`router_bundle`). One process per GPU holds one frozen backbone. Each published
router version adds only its head and config, loaded on first use. The design is
[docs/ROUTER_SERVING.md](../../../../docs/ROUTER_SERVING.md).

## Request

The gateway sends `POST /v1/systemone` with `model` set to the version's runtime
name, `<workspace UUID>/<version UUID>`:

- `state` is the chat `messages` array as the developer will send it to their
  LLM. Trailing assistant turns are dropped, as the recipe does. OpenAI's
  `developer` role is rendered as `system`, as grad's trace import maps it. Only text
  content is accepted: string content, or `{"type": "text"}` parts.
- `questions` holds exactly one `choice` question. Its option names are candidate
  models and must be a subset of the bundle's trained `candidates`; an unknown
  option is `422` naming the trained ones. Instructions and option descriptions
  are ignored.

The answer is `{type: "choice", choice, confidence, probabilities}` from grad's
`RouterPolicy.decide` with the bundle's `router_config.json`. `probabilities`
are independent calibrated success probabilities and do not sum to one.
`confidence` is the chosen candidate's. A subset restricts the policy as the
design describes. Usage counts the tokens forwarded; there is no cache and no
output.

## Training parity

- **Rendering:** grad's renderer (`grad_trainer.templates`) and policy
  (`grad.router`) are vendored under `vendor/` at the grad commit in
  `source.json`, verified by SHA-256 (`python vendor.py`). Refresh them with
  `python vendor.py --update <grad commit>`.
- **Tokens:** `fixtures/render_parity.json` holds the rendered text and token IDs
  that the recipe's own `RouterTask._encode` produced (`make_parity_fixture.py`).
  The tests check that the runtime renders the same text. With
  `ROUTER_TOKENIZER` set to that tokenizer they also check the token IDs.
- **Policy:** `vendor/router_policy.json` holds grad's shared policy cases, which
  grad's Python and TypeScript `RouterPolicy` and the recipe also pass.
- **Features:** the backbone loads with `AutoModel` (the decoder, no LM head) in
  BF16. Features are the last token's final hidden state, and heads are applied in
  float64 like the reference loader.

## Bundles and heads

The runtime accepts a bundle only if it is a `frozen_head` router trained on the
runtime's exact backbone repository and revision, with:

- last-token pooling, left truncation and the same `hidden_size`;
- `max_seq_len` of at most 32,768;
- a template the vendored renderer knows;
- finite F32 head tensors of the declared shapes.

The bundle's candidates and fallback must also match the version's published adapter. Anything else is a `503` for that version only. A failed load is remembered for 30 seconds, so the version answers `503` at once instead of being fetched again; requests wait at most 5 seconds for another request's load of the same version.

Bundles come through the adapter grant path. The runtime asks
`GRADIATED_API_BASE_URL` for a grant for the version and downloads from a
`LORA_DOWNLOAD_HOSTS` host. It then verifies the archive's size and SHA-256 and
every file against `manifest.json` (`lora/artifacts.py`), and caches the files
under `${GRADIATED_RUNTIME_DIR}/lora/router-heads/<version UUID>-<sha256>`, the directory the host agent makes writable for the runtime user (the archive itself is deleted; at most 2,048 versions stay on disk, least recently used out). Heads stay in an LRU bounded at 512 MiB, and each
version loads once per process.

## Admission and health

- Up to 8 requests are admitted at once. They render concurrently and share one
  GPU lock for the forward pass; more are `429` with `Retry-After: 1`.
- The body limit is 8 MiB, with a 15-second body deadline.
- Optional bearer authentication applies to all routes, and the server binds to
  loopback.
- `/health` turns ready after the backbone loads and two warmup forward passes.
  A GPU error fails health until restart.
- `/metrics` reports active requests, busy rejections, cached heads, head loads
  and head load failures.
- `POST /internal/adapters/probe` follows the adapter loader's qualification
  contract: given `{name: <version UUID>, workspace_id}`, it loads the head and
  answers a canary over every candidate. Success returns `{ready: true}`; a bundle
  this runtime cannot serve returns `422 invalid_adapter`, and an unreachable one
  `503 adapter_unavailable`.

## Running

Start through `bundles/router-heads/entrypoint` with the fleet-assigned GPU,
`GRADIATED_RUNTIME_ROOT`, `RUNTIME_PORT`, `GRADIATED_API_BASE_URL` and
`LORA_DOWNLOAD_HOSTS`. The backbone is pinned in the bundle's `backbone.json`,
which must match the API's `GRAD_ROUTER_BACKBONES`. It holds the router recipe's
current frozen-head default, Qwen3-0.6B, until the recipe is locked to its
backbone. Locally, without the grant path:

```sh
python service.py --port 8019 --backbone Qwen/Qwen3-0.6B \
  --backbone-revision c1899de289a04d12100db370d81485cdf75e47ca \
  --device cpu --dtype float32 --local-bundles ./bundles   # ./bundles/<version UUID>/router_config.json, ...
```

## Tests

```sh
PYTHONDONTWRITEBYTECODE=1 uv run --no-project --python 3.12 \
  --with fastapi --with httpx --with pytest --with numpy \
  python -m pytest -p no:cacheprovider product/inference/runtimes/router -q
```

CI runs these without torch: they cover request validation, rendering parity,
the vendored policy, the head cache and HTTP. Head loading and token-ID parity
run where torch and the tokenizer are installed.
