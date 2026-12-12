# Router serving

Gradiated Cloud serves routers trained with grad's router recipe (`router_bundle`).
Decision models (`decision_bundle`) can use the same runtime later; see
[Decision models](#decision-models). A developer
asks the router which model to call, then calls that model with their own
client, keys and billing:

```python
from grad import Grad

router = Grad().router("acme/support-router", fallback="openai/gpt-5.5")
pick = router.select(messages)            # never raises on router failure
resp = openai.chat.completions.create(model=pick.model, messages=messages)
```

The router never sits in the path of the developer's LLM call. This document is
the contract for the wire mapping, runtime, policy, SDKs, how outcomes return,
publishing, placement and rollout. Status: design, with implementation PRs listed in
[Rollout](#rollout).

## Wire mapping: SystemOne

There is no new public routing API. A published router is an organization-owned
SystemOne model (`<org>/<name>`), called with `POST /v1/systemone`:

```json
{
  "model": "acme/support-router",
  "state": [
    {"role": "system", "content": "You are a support agent."},
    {"role": "user", "content": "I was charged twice."}
  ],
  "questions": {
    "model": {"type": "choice", "criteria": ["openai/gpt-5-mini", "openai/gpt-5.5"]}
  }
}
```

- `state` is the chat `messages` array exactly as the developer will send it to
  the LLM. The runtime renders it (see [Rendering](#rendering)); the SDK does not.
- Exactly one question, of type `choice`. Its name is echoed back (the SDKs use
  `model`). `instructions` and option descriptions are ignored: the router has
  no text-conditioned question, so a description cannot change its answer.
- The options are the candidate models to choose from. They must be a non-empty
  subset of the bundle's trained `candidates`. The gateway checks this before
  dispatch, using the candidates copied onto the version at publish: an option
  the router was not trained on, a second question or a non-`choice` question
  is `400 invalid_request` for the `questions` parameter. The runtime repeats the
  check and names the unknown option in its own `422`, but the gateway does not
  forward runtime error bodies. Sending a subset restricts this call, for
  example while a provider is down (see [Policy](#policy)).
- The answer is `{type: "choice", choice, confidence, probabilities}`:
  - `choice`: the model the bundle's policy selected;
  - `confidence`: the calibrated probability that `choice` succeeds
    (`probabilities[choice]`);
  - `probabilities`: each offered candidate's calibrated success probability.
    These are **independent** estimates, one sigmoid per candidate, **not a
    distribution**. They need not sum to one; two candidates can both be 0.9.
- The decision ID is the generation ID the gateway already assigns and returns
  in `x-gradiated-generation-id`.
- There is no per-request policy tuning in v1 (no `lambda`, threshold or price
  override): SystemOne's request envelope is closed. A future optional
  `router` request field could carry overrides; it is out of scope.

Today's gateway (`services/gateway/src/runtime/systemone.rs`,
`validate_distribution`) rejects a `choice` answer whose probabilities do not sum
to one within `max(0.02, 0.005·n)`. Router answers need that check skipped for
router-bundle versions only (Linden-1, Decider and Jeeves keep it). The
contract's `ProbabilitiesSchema` description already says the sum "need not be
exactly one"; it gains the router meaning.

### Decision models

Not in v1. The decision recipe exports a backbone LoRA by default, and a LoRA
cannot share the router runtime's frozen backbone. So decision bundles become
servable here only once the decision recipe is locked to a frozen backbone as
the router recipe is. The backbone study (`router-backbone.md`) says whether
that is likely to hold its quality; whether it carries over from routers is an
inference until measured. The design below is the follow-up. Until then, a
`decision_bundle` publish answers `format_not_servable_yet`.

A `decision_bundle`'s trained questions map one to one onto SystemOne questions:

| Bundle question | SystemOne question | Answer |
| --- | --- | --- |
| `choice` with `options` | `choice`, criteria keys ⊆ trained options | softmax over the offered options, renormalized; argmax is `choice` |
| `noul` | `noul`, criteria absent or `{false, true}` keys | `noul` = P(true) |
| `score` with N levels | `score`, exactly N criteria | ordinal probabilities, `score` = expected level, `legend` from the request's level text |

The request may ask any non-empty subset of the trained question names. An
unknown question name, a type that differs from training, an unknown option or a
different score level count is `422`. Instructions and criteria text are
ignored, which the docs say plainly: the heads were trained per question name,
not on question text. `state` is a string (one user message), an object
(serialized with `json.dumps(state, sort_keys=True, ensure_ascii=False)`), or a
`messages` array, as the recipe trained.

## Runtime

One runtime (`product/inference/runtimes/router/`, bundle `router-heads`) holds
one frozen backbone, `qwen/qwen3-0.6b` (the only one the router recipe trains), and serves every
published router and decision version on it.

- **Backbone.** Loaded once at startup at a pinned repository and revision, in
  BF16, without the LM head. The decoder's final hidden state of the prompt's
  last token is the feature (`pooling: last_token`), exactly as
  `PooledLMTask.pooled` computes it in training.
- **Heads.** Each version adds only its head (`router_head.safetensors`:
  `weight [C, hidden]`, `bias [C]`, a few KB per candidate) and its config.
  Heads load lazily on first use and stay in an in-process LRU bounded at
  512 MiB. A router has at most 64 candidates, at publish and at load, so a
  head on the 1,024-wide backbone is at most 512 KiB in float64. Bundles come through the existing adapter grant path: the
  runtime asks the API's private listener for a grant for `{workspace_id,
  version}`, downloads the archive from the allow-listed S3 host, and verifies
  size, SHA-256, safe archive members and every file against `manifest.json`
  (`inference/lora/artifacts.py`, `adapter_format="router_bundle"`). Files are
  cached on disk by `<version UUID>-<sha256>`, like LoRA.
- **Model names.** The gateway sends `model = "<workspace UUID>/<version UUID>"`,
  the same internal name LoRA versions use, and the runtime answers with the
  same name. The runtime serves no public model by itself: its catalog model is
  only the base that router versions attach to.
- **Admission.** One process per GPU, Kev's bounded ASGI rules (1 MiB body,
  15 s body deadline, duplicate-key and depth checks, bearer token, loopback
  bind). Unlike Kev, up to 8 requests are admitted at once; they render and
  tokenize concurrently and take one GPU lock for the forward pass, which is
  milliseconds for 0.6B (see [Placement and latency](#placement-and-latency)).
  More than 8 is `429` with `Retry-After: 1`, which the SDK treats as a
  failure and falls back on.
- **Usage.** `input_tokens` = tokens forwarded (after left truncation),
  `cached_input_tokens` = 0, `output_tokens` = 0, like Decider.
- **Health.** `/health` is ready after the backbone loads and a warmup forward
  pass with a built-in canary head succeeds. A failed head load is a `503` for
  that version only; a GPU error fails health until restart.

### Bundle and backbone validation at load

The runtime refuses a bundle (and the gateway reports a runtime failure for that
version only) unless `router_config.json` (or `decision_config.json`) matches the
served backbone exactly:

- `base_model_repo` and `base_model_revision` equal the runtime's pinned backbone;
- `adapter.kind == "frozen_head"` (a LoRA bundle changes the backbone and cannot
  share it);
- `pooling == "last_token"`, `truncation_side == "left"`, `hidden_size` equals
  the backbone's, `max_seq_len` ≤ the runtime's limit;
- `template_revision` is one the vendored renderer implements;
- the head tensors have the declared shapes, F32, finite values; candidates are
  unique; `fallback_model` and `route_order` are candidates; temperatures are
  positive and finite.

Publishing runs the same checks first (see [Publishing](#publishing)), so these
fire only if a bundle was published against a different runtime release.

### Rendering

Training and serving must see identical token IDs. The runtime does not
reimplement the chat template: it runs grad's own renderer
(`grad_trainer.templates.render_chat` with `add_generation_prompt=True`,
`train_on="last"` and the bundle's `template_revision`, `thinking` and
`preserve_thinking`), tokenizes without special tokens, and keeps the last
`max_seq_len` tokens. Trailing assistant turns are dropped first, as
`prompt_messages` does for router records. The renderer files are fetched at
build time from the pinned grad commit and checked against SHA-256 hashes, as
Decider's loader is.

Proof: grad's repository holds a fixture of conversations with the token IDs the
trainer's `RouterTask._encode` produced for them on the locked backbone's
tokenizer; the runtime's test renders the same conversations and must produce
the same IDs. The SDKs send messages unmodified, so the SDKs cannot introduce a
difference.

Text only in v1: image, audio or file content parts are `422`. OpenAI's
`developer` role renders as `system`, as grad's trace import maps it for
training. Candidate names keep their case (grad #55).

## Policy

The policy runs server-side, in the runtime, so retuning or rolling back a router
is a new version (or a production pointer change) with no SDK upgrade. It is
the bundle's `router_config.json` as trained: per-candidate temperatures,
`policy` (`utility` with `lambda` and `pricing`, or `threshold`), `route_order`
and `fallback_model`.

There is one implementation. The runtime uses `grad.RouterPolicy` from the grad
Python SDK (`sdks/python/grad/router.py`, zero dependencies), vendored at the
same pinned grad commit as the renderer. grad adds `RouterPolicy.decide(logits,
allowed=None)`, returning `{choice, confidence, probabilities}`. The other
copies (the TypeScript `RouterPolicy` and the recipe's `route`/`route_utility`)
are tested against one shared fixture file in grad
(`spec/fixtures/router_policy.json`), so the four cannot drift.

**Subsets.** When the request offers a subset `S` of the candidates, the trained
policy runs unchanged on a restricted `route_order` and fallback:

1. the route order becomes `route_order ∩ S`, in trained order;
2. the fallback stays `fallback_model` if it is in `S`. Otherwise the substitute
   fallback is the member of `S` with the highest calibrated success
   probability (ties: lower price, then trained candidate order), and it is
   taken out of the route order so it is not listed twice;
3. the trained rule then applies exactly as in `RouterPolicy.route`:
   - `utility`: `argmax (p − λ·price)` over the route order **plus the
     fallback**, so the fallback can always win;
   - `threshold`: the first model in the route order at or above the
     threshold, else the fallback;
4. `probabilities` covers exactly `S`.

A single offered candidate is returned as is. With the full set nothing is
restricted and the result is the trained policy's. The shared fixtures check
both (`spec/fixtures/router_policy.json`: full-set utility and threshold cases,
subsets with and without the fallback).

## SDKs

All four grad SDKs (Python, TypeScript, Go, Rust) gain the same surface. A
router handle needs no network call to create. There is no `feedback` method in
v1 (see [Outcomes](#outcomes)).

| | Python | TypeScript | Go | Rust |
| --- | --- | --- | --- | --- |
| handle | `client.router(name, fallback=..., timeout=0.3)` | `client.router(name, {fallback, timeoutMs: 300})` | `client.Router(name, grad.RouterOptions{Fallback: ...})` | `client.router(name, RouterOptions::new(fallback))` |
| select | `router.select(messages, candidates=None, timeout=None, strict=False)` | `await router.select(messages, {candidates, timeoutMs, strict})` | `router.Select(ctx, messages, &grad.SelectOptions{...})` | `router.select(&messages, SelectOptions::default()).await` |
| info | `router.info()` | `await router.info()` | `router.Info(ctx)` | `router.info().await` |

`select` returns `{model, confidence, probabilities, decision_id,
router_version, fallback}`:

- `router_version` is the served model ID the gateway answered with. It is
  always the exact version (`org/name/version`), also when the caller used the
  production alias: the gateway resolves the alias to a version and answers
  with that version's ID (`PrivateAdapter::model_id`);
- on any failure (timeout, connection error, `429`, `5xx`, `4xx`, an invalid
  answer, or a non-Cloud server) it returns the configured fallback model with
  `fallback = true`, `decision_id = null`, empty probabilities, and logs one
  warning naming the cause. It raises only with `strict=True`.

**A failure falls back to a model the call allows.** That is a per-call
`fallback` if one is given, else the handle's. When the call's `candidates` leave
the handle's fallback out (for example during that provider's outage), it is
the first of `candidates`. A per-call `fallback` outside the call's candidates is
an argument error.

**The fallback is known client-side.** The developer passes `fallback` when
creating the handle. It is required: failing open must work with no network at
all, including on the first call after a process starts, and the developer
already knows the models they call. The trained fallback is shown on the model's
page and returned by `router.info()` (one API call, optional) so the two can be
checked against each other; `info()` warns when they differ.

**Default timeout: 300 ms.** It covers the measured server time (below) plus the
gateway and network for a client in North America with headroom, while staying
small next to an LLM call. It is per call (`timeout=`), and the handle default
is configurable.

**Candidates.** SystemOne requires the options in the request.
`candidates` on the handle makes every call a single round trip with no
metadata reads. Without them, the trained candidates come from the router's
metadata (`info()`):
- it loads in the background under its own 5-second budget, never inside a
  `select` deadline, with one load in flight per handle;
- each caller waits only until its own deadline, and the first calls fall back
  until the load lands;
- it is refreshed every 5 minutes while the cached copy keeps serving, and
  dropped as soon as the router rejects a request (`400`, `404`, `409`, `422`);
- requests then name `org/name/<version>`, the version whose candidates they
  offer.

A per-call `candidates=` restricts that call. The timeout is a hard deadline in
every SDK (Python runs the request under an overall deadline because httpx
timeouts are per phase).

**Self-hosted grad.** v1 is Cloud only. On a self-hosted base URL `select`
falls back with the warning "routers are served on Gradiated Cloud only" (or
raises with `strict=True`). The documented local alternative is
`RouterPolicy.from_config(bundle_dir)` with the artifact format's reference
loader.

## Outcomes

There is no `router.feedback()` and no outcome endpoint in v1 (decided with Josh,
2026-12-03). Outcomes return the way other grad training data does: the
developer's LLM provider or observability tool (Langfuse, LangSmith, Braintrust,
PostHog, ...) records each LLM call with the model that answered and its
scores; a grad source imports those traces into a dataset; and the router recipe
trains the next version on it. The recipe already trains on partial labels (a
masked loss over the candidates each prompt has scores for), so a trace that
scores only the model that answered is a usable row.

Joining a decision to its trace is optional. `select` returns `decision_id` and
`router_version`; a developer who wants to analyze routing can put them in the
LLM call's metadata (for example `metadata={"grad_decision_id": ...,
"grad_router": ...}` on OpenAI, or their tracing tool's tags). Nothing in
serving depends on it.

**Selection bias.** Production traces label only the model the router chose.
The next training set therefore over-represents each prompt's chosen model and
has few or no labels for the alternatives on exactly the prompts where the
router was confident, so a retrained router can reinforce its own mistakes.
Future work: exploration, for example routing a small, logged fraction of
traffic to a random allowed candidate (with the propensity recorded so training
can reweight), or periodic offline replays of sampled prompts against every
candidate. v1 does neither.

## Publishing

`POST /api/v1/workspaces/{ws}/tasks/{task}/versions` with a `router_bundle`
artifact creates a Version served by the router runtime under SystemOne:

1. `router_bundle` moves from planned to deployable formats only when a router
   backbone is configured (`GRAD_ROUTER_BACKBONES`, below). Without it, publish keeps
   answering `422 format_not_servable_yet`, so production is unchanged until
   the pool exists.
2. Validation, in addition to today's checksum and manifest checks:
   - `adapter.kind == "frozen_head"`, else `422 format_not_servable` naming the
     supported configuration;
   - `base_model_repo` is the configured backbone, else
     `422 base_model_not_servable`;
   - `base_model_revision` equals its pinned revision, else
     `422 base_revision_mismatch` (as for LoRA);
   - `candidates` (≥ 2, unique, each a 1–200 character model name) and
     `fallback_model` ∈ `candidates`, else `422 invalid_artifact`.
3. The Model's base is the router runtime's catalog model
   (`gradiated/router-heads`), so a router task can only hold router versions
   (`409 model_base_mismatch` otherwise).
4. The Version's adapter is
   `{format: "router_bundle", artifact_uri, sha256, size_bytes, source,
   base_model_revision, validated_base_model_revision, candidates,
   fallback_model}`. The candidate list and fallback are copied so the console
   and `info()` can show them without opening the bundle.
5. Qualification probes the version on the router pool (load and one canary
   forward pass) before it can be promoted, as for LoRA.

`GRAD_ROUTER_BACKBONES` is an API environment variable in `GRAD_SERVING_BASES`'s
shape, keyed by Hugging Face repository: `{model_id, repository, revision}`, where
`model_id` is the router runtime's catalog model. It is set from the backbone
decision (below) once the pool is qualified. Uploaded and imported router
bundles record `candidates` and `fallback_model` in `manifest.json` (grad #53),
as trained ones already do.

The models page shows router versions like other versions, with the format and
the candidate list. No other console change.

## Placement and latency

`select` adds one round trip before every LLM call, so the runtime should not
cross the Atlantic. Production GPU hosts are in Europe; the gateway is in
us-east-1, and each request to a European host pays 90–130 ms (measured
2026-11-18).

Measured 2026-12-03 on a dev L40S (Nebius spot, `gradctl compute`, about 0.6 h,
under $1). Setup: frozen Qwen3-0.6B at its pinned revision, BF16, batch 1, the
`router-heads` bundle's pinned torch 2.15 / transformers 5.23, a router trained
with the real recipe. Times are p50 over 50 runs, labelled **measured**
unless marked otherwise:

| Prompt tokens | Eager forward | CUDA graph forward (bucketed) | FP32 eager | CPU FP32 (Xeon 6338, 4 threads) |
| --- | --- | --- | --- | --- |
| 32–128 | 24.9 ms | **4.8 ms** | 10.4 ms | 210–268 ms |
| 512 | 25.3 ms | **7.4 ms** | 23.5 ms | 992 ms |
| 2,048 | 25.1 ms | 29.0 ms | 125 ms | 4,959 ms |
| 8,192 | 133 ms | 264 ms | 848 ms | not run |

- Eager PyTorch at batch 1 is launch-bound: about 24 ms at any length up to
  2,048 tokens. The runtime captures CUDA graphs per length bucket up to 1,024
  tokens: the prompt is right-padded, which a causal model's earlier positions
  never see, and the feature is read at the last real token. Above 1,024 tokens
  it runs eagerly.
- Through the runtime's HTTP server on the same host (147-token prompt):
  - concurrency 1: p50 6.5 ms, p95 6.8 ms, 152 requests/s;
  - concurrency 4: p50 22 ms, 180 requests/s;
  - concurrency 8: p50 44 ms, 180 requests/s, with no errors.

  One process serializes forward passes on one GPU lock; batching concurrent
  requests is the next lever, at 732 sequences/s measured for batch 8 at
  128 tokens.
- **CPU is not viable:** 0.2–1 s for typical prompts.
- **L4 (inferred, not measured; no L4 was available on the dev providers):** an
  L4 has about a third of an L40S's BF16 compute (121 vs 362 TFLOPS) and memory
  bandwidth (300 vs 864 GB/s). Batch-1 graphs at ≤512 tokens read the 1.2 GB of
  weights once per call, so expect about 8–15 ms per call at ≤512 tokens and
  roughly 50–70 requests/s per L4. Measure on the first pool host before
  relying on it.

| Placement | Server time (≤512 tokens) | Gateway ↔ runtime | `select` seen by a client in North America |
| --- | --- | --- | --- |
| L4 in us-east-1 (AWS `g6.xlarge`) | ~8–15 ms (inferred) | ~1 ms | client RTT + ~15 ms |
| European GPU host (L40S-class) | 5–8 ms (measured) | 90–130 ms (measured 2026-11-18) | client RTT + ~100–140 ms |
| CPU | 0.2–1 s (measured) | ~1 ms | over budget |

**Recommendation:** one dedicated pool of two L4 replicas in us-east-1, two for
availability, since one L4 covers far more than early router traffic. Use the
AWS GPU account that runs the PostHog L4 hosts, but separate hosts. Europe
works within the budget but spends a third of it on the Atlantic hop.

**SDK timeout: 300 ms.** A North American client to the gateway is 20–80 ms
RTT. Add about 15 ms of server time and the gateway's own work, and a warm
`select` lands under about 100 ms, leaving three times that as headroom for
jitter and a European client (~100 ms RTT). The first `select` on a handle
without `candidates` also reads the router's metadata (`whoami`, task,
version). From far away that can exceed 300 ms and fall back once, so pass
`candidates` or call `info()` at startup when the first call matters. A cold
head load (a few KB from S3 through the grant path) can also fall back once per
replica after a publish; qualification and the startup preload warm production
versions.

**Numerics:**
- On CPU in FP32, the runtime's features match the trainer's own pooled-feature
  path exactly: max |Δlogit| 0 over 12 conversations (**measured**).
- On the GPU in BF16, the CUDA-graph and eager paths are equally far from an
  FP32 reference: max |Δlogit| 0.88 vs 1.10 over 42 prompts, on a deliberately
  overconfident synthetic head.
- GPU training also computes features in BF16, so serving matches the
  regime routers are trained in. FP32 serving would cost 2–4×.

## Failure modes

| Failure | Server behavior | SDK behavior |
| --- | --- | --- |
| Router pool down or no fresh deployment | gateway `503` | fallback, warning |
| All replicas busy | `429` | fallback, warning |
| Slow (cold head load, long prompt) | answers late | fallback after the timeout; the generation may still complete and bill |
| Unknown candidate in request | gateway `400` for `questions` (runtime `422` behind it) | fallback + warning; metadata re-read; raises with `strict=True` |
| Bundle backbone ≠ served backbone | publish `422`; runtime refuses at load | fallback |
| LoRA router bundle | publish `422 format_not_servable` | n/a |
| Corrupt or tampered bundle | runtime refuses at load (checksum) | fallback |
| Cold head load | first call per version per replica downloads a few KB; qualification and startup preload warm production versions; concurrent requests wait at most 5 s for it | may fall back once |
| Head load fails (grant, S3, bad bundle) | that version answers `503` at once for 30 s, then retries | fallback, warning |
| Self-hosted grad | no `/v1/systemone` | fallback, warning "Cloud only" |

## Rollout

1. **This design** (gradiated docs).
2. **grad**: shared policy fixtures, `RouterPolicy.decide`, `router.select` and
   `info` in the four SDKs, docs, CHANGELOG.
3. **gradiated contracts and publish**: `router_bundle` adapter schema and
   publish validation behind `GRAD_ROUTER_BACKBONES` (unset until the backbone is
   decided); models page.
4. **gradiated runtime**: `runtimes/router` and the `router-heads` bundle, CPU
   tests and the rendering-parity test. Built, not rolled out.
5. **gradiated website docs**: deploying, router recipe guide, SystemOne SDK page.
6. **Needs Josh** (labelled PRs, never deployed by an agent):
   gateway changes, catalog model, runtime pin in `runtimes.json`, pool.

**Backbone (decided 2026-12-03, grad #57):** the router recipe always trains a
linear head on frozen `qwen/qwen3-0.6b`, so every router bundle is just
`router_config.json` and `router_head.safetensors`. On public tau2/SWE traces and
RouterBench, a LoRA recovered no more of the oracle's routing gain, and a frozen
Qwen3-Embedding-0.6B gained on the traces but lost on RouterBench. The runtime's
`backbone.json` pins `Qwen/Qwen3-0.6B@c1899de2`, which is the gradiated catalog's
training revision and the revision #57's bundles record. A bundle trained with
#57's recipe loads in the runtime, and the parity fixture regenerated from #57's
code is identical.

## What needs Josh

- **Gateway** (Rust, labelled PR):
  - `AdapterFormat::RouterBundle` and `DecisionBundle`, valid without
    `num_tokens`, failing closed (no base-model or OpenRouter stand-in);
  - a `head_bundles_enabled` release flag (the release struct is strict and its
    serialization is the heartbeat digest, so the TypeScript digest and
    `release-digests.json` change with it);
  - for those formats, keep only deployments whose release is `system_one`
    with `head_bundles_enabled: true` and a matching base revision (today
    adapters are restricted to non-SystemOne releases), and send the adapter's
    runtime name in the SystemOne body;
  - skip the probability-sum check for router-bundle answers only;
  - tests showing Linden-1, Decider and Jeeves requests are unchanged.
- **Catalog**: `gradiated/router-heads` (type `decision`, input price to be
  set; the backbone is tiny, so cost is the host, not tokens), not advertised
  as a callable public model.
- **`runtimes.json`** pin for the built `router-heads` bundle, with
  `protocol: "system_one"` and `head_bundles_enabled: true`.
- **Pool**: two L4 replicas in us-east-1, which means new AWS GPU capacity
  (the existing L4 hosts are reserved for PostHog).
- **Pricing** for router calls.
- **Enabling publish**: setting `GRAD_ROUTER_BACKBONES` once the pool is qualified.
