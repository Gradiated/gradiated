# Router serving

Gradiated Cloud serves routers trained with grad's router recipe (`router_bundle`)
and, through the same runtime, decision models (`decision_bundle`). A developer
asks the router which model to call, then calls that model with their own
client, keys and billing:

```python
from grad import Grad

router = Grad().router("acme/support-router", fallback="openai/gpt-5.5")
pick = router.select(messages)            # never raises on router failure
resp = openai.chat.completions.create(model=pick.model, messages=messages)
router.feedback(pick.decision_id, score=1.0)   # optional: becomes a training label
```

The router never sits in the path of the developer's LLM call. This document is
the contract for the wire mapping, runtime, policy, SDKs, feedback, publishing,
placement and rollout. Status: design, with implementation PRs listed in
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
  subset of the bundle's trained `candidates`. An option the bundle was not
  trained on is `422` with a message naming the unknown option and the trained
  candidates. Sending a subset restricts this call, for example while a
  provider is down (see [Policy](#policy)).
- The answer is `{type: "choice", choice, confidence, probabilities}`:
  - `choice`: the model the bundle's policy selected;
  - `confidence`: the calibrated probability that `choice` succeeds
    (`probabilities[choice]`);
  - `probabilities`: each offered candidate's calibrated success probability.
    These are **independent** estimates, one sigmoid per candidate, **not a
    distribution**. They need not sum to one; two candidates can both be 0.9.
- The decision ID is the generation ID the gateway already assigns and returns
  in `x-gradiated-generation-id`. Feedback is keyed on it.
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
one frozen backbone, the one the router recipe is locked to, and serves every
published router and decision version on it.

- **Backbone.** Loaded once at startup at a pinned repository and revision, in
  BF16, without the LM head. The decoder's final hidden state of the prompt's
  last token is the feature (`pooling: last_token`), exactly as
  `PooledLMTask.pooled` computes it in training.
- **Heads.** Each version adds only its head (`router_head.safetensors`:
  `weight [C, hidden]`, `bias [C]`, a few KB per candidate) and its config.
  Heads load lazily on first use and stay in an in-process LRU (4,096 entries,
  far below one GB). Bundles come through the existing adapter grant path: the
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

Text only in v1: image, audio or file content parts are `422`.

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

**Subsets.** When the request offers a subset `S` of the candidates:

1. the policy's pool becomes `route_order ∩ S`, in trained order;
2. the fallback stays `fallback_model` if it is in `S`; otherwise it becomes the
   member of `S` with the highest calibrated success probability (ties: lower
   price, then trained candidate order), and is removed from the pool;
3. the trained `lambda` or `threshold` is applied unchanged over that pool;
4. `probabilities` covers exactly `S`.

A single offered candidate is returned as is. The full set behaves exactly as
the trained policy.

## SDKs

All four grad SDKs (Python, TypeScript, Go, Rust) gain the same surface. A
router handle needs no network call to create:

| | Python | TypeScript | Go | Rust |
| --- | --- | --- | --- | --- |
| handle | `client.router(name, fallback=..., timeout=0.3)` | `client.router(name, {fallback, timeoutMs: 300})` | `client.Router(name, grad.RouterOptions{Fallback: ...})` | `client.router(name, RouterOptions::new(fallback))` |
| select | `router.select(messages, candidates=None, timeout=None, strict=False)` | `await router.select(messages, {candidates, timeoutMs, strict})` | `router.Select(ctx, messages, &grad.SelectOptions{...})` | `router.select(&messages, SelectOptions::default()).await` |
| feedback | `router.feedback(decision_id, score=1.0, model=None)` | `await router.feedback(decisionId, {score, model})` | `router.Feedback(ctx, id, grad.FeedbackParams{...})` | `router.feedback(&id, FeedbackParams::score(1.0)).await` |

`select` returns `{model, confidence, probabilities, decision_id,
router_version, fallback}`:

- `router_version` is the served model ID the gateway answered with;
- on any failure (timeout, connection error, `429`, `5xx`, `4xx`, an invalid
  answer, or a non-Cloud server) it returns the configured fallback model with
  `fallback = true`, `decision_id = null`, empty probabilities, and logs one
  warning naming the cause. It raises only with `strict=True`.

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

**Candidates.** SystemOne requires the options in the request. `candidates=None`
offers every trained candidate: the handle uses the list passed when it was
created, or else fetches the router's metadata once (`info()`, cached for the
handle's lifetime) inside the same timeout. If that fetch fails, `select` falls
back like any other failure. A per-call `candidates=` restricts that call.

**Self-hosted grad.** v1 is Cloud only. On a self-hosted base URL `select`
falls back with the warning "routers are served on Gradiated Cloud only" (or
raises with `strict=True`). The documented local alternative is
`RouterPolicy.from_config(bundle_dir)` with the artifact format's reference
loader.

## Feedback

No outcome API exists today: grad removed `/v1/feedback` (G1), and the gateway
feedback task (P10 in [TRAINING_CLOUD_INTEGRATION.md](TRAINING_CLOUD_INTEGRATION.md))
has not started. The smallest useful endpoint is on the product API, which
already accepts workspace `grad_` keys:

```
POST /api/v1/workspaces/{workspace_id}/generations/{generation_id}/feedback
{"score": 1.0, "model": "openai/gpt-5.5", "metadata": {"ticket": "T-17"}}
→ 202 {"generation_id": "...", "score": 1.0, "updated_at": "..."}
```

- `score` is required, in [0, 1] (the recipe's label range). `model` is the
  model the developer actually called (the SDK fills in the selected model).
  `metadata` is at most 4 KB of JSON.
- One row per `(workspace_id, generation_id)` in a new Postgres table
  `generation_feedback`; a repeat replaces the score (last write wins), so
  retries are safe.
- The generation must exist: the endpoint validates the ID is a UUIDv7 and that
  it is younger than the capture retention window; it does not read ClickHouse
  on the hot path. Unknown IDs are accepted but never joined (documented).
- Retraining: each feedback row is one observed score for one candidate on one
  prompt, which is what the router recipe's masked loss already trains on
  (`observed` mask). The `gradiated` source's `training/traces:pull` (P10) joins
  feedback to the captured SystemOne request (`state` = messages) and emits
  router records `{messages, scores: {model: score}}`. That pull is the
  follow-up; this design only fixes where outcomes are stored and how they key.

SDK: `router.feedback(decision_id, score=..., model=None, metadata=None)`. The
workspace ID comes from the API key (`whoami`, cached once per client).

## Publishing

`POST /api/v1/workspaces/{ws}/tasks/{task}/versions` with a `router_bundle`
artifact creates a Version served by the router runtime under SystemOne:

1. `router_bundle` moves from planned to deployable formats only when a router
   backbone is configured (`ROUTER_BACKBONES`, below). Without it, publish keeps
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

`ROUTER_BACKBONES` is a contracts constant keyed by Hugging Face repository:
`{repository, revision, serving_model_id}`. It is filled in from the backbone
decision (below) in the same PR that adds the catalog model.

The models page shows router versions like other versions, with the format and
the candidate list. No other console change.

## Placement and latency

`select` adds one round trip before every LLM call, so the runtime should not
cross the Atlantic. Production GPU hosts are in Europe; the gateway is in
us-east-1, and each request to a European host pays 90–130 ms (measured
2026-11-18).

| Placement | Forward pass (0.6B, ~500 tokens) | Gateway hop | Server total |
| --- | --- | --- | --- |
| L4 in us-east-1 (AWS `g6.xlarge`) | measured below | ~1 ms | measured below |
| European GPU host | same | 90–130 ms | +90–130 ms |
| CPU (8 vCPU) | measured below | ~1 ms | measured below |

Measurements (dev GPU, `gradctl compute`) are recorded in the implementation
PR and copied here. **Recommendation**, to be confirmed by them: one dedicated
pool of two L4 replicas in us-east-1 (two for availability; one L4 is far more
than one router's traffic), on the AWS GPU account that already runs the
PostHog L4 hosts. CPU serving is only viable if the measured CPU forward pass
stays under ~100 ms at typical prompt lengths, which is not expected for 0.6B.

## Failure modes

| Failure | Server behavior | SDK behavior |
| --- | --- | --- |
| Router pool down or no fresh deployment | gateway `503` | fallback, warning |
| All replicas busy | `429` | fallback, warning |
| Slow (cold head load, long prompt) | answers late | fallback after the timeout; the generation may still complete and bill |
| Unknown candidate in request | runtime `422` naming it | fallback + warning; raises with `strict=True` |
| Bundle backbone ≠ served backbone | publish `422`; runtime refuses at load | fallback |
| LoRA router bundle | publish `422 format_not_servable` | n/a |
| Corrupt or tampered bundle | runtime refuses at load (checksum) | fallback |
| Cold head load | first call per version per replica downloads a few KB; qualification and startup preload warm production versions | may fall back once |
| Self-hosted grad | no `/v1/systemone` | fallback, warning "Cloud only" |

## Rollout

1. **This design** (gradiated docs).
2. **grad**: shared policy fixtures, `RouterPolicy.decide`, `router.select` /
   `feedback` / `info` in the four SDKs, docs, CHANGELOG.
3. **gradiated contracts and publish**: `router_bundle` adapter schema and
   publish validation behind `ROUTER_BACKBONES` (empty until the backbone is
   decided); models page.
4. **gradiated runtime**: `runtimes/router` and the `router-heads` bundle, CPU
   tests and the rendering-parity test. Built, not rolled out.
5. **gradiated feedback**: `generation_feedback` table and endpoint.
6. **gradiated website docs**: deploying, router recipe guide, SystemOne SDK page.
7. **Needs Josh** (labelled PRs, never deployed by an agent):
   gateway changes, catalog model, runtime pin in `runtimes.json`, pool.

The backbone is whatever the router recipe is locked to (grad
`feat/router-fixed-backbone`). This design assumes a frozen backbone with
per-router heads. If the recipe were locked to per-router LoRA instead, every
router would carry its own adapter: the runtime would become a LoRA-serving
SystemOne runtime (adapter slots, per-request adapter switching, no batching
across routers), and the backbone-sharing argument above would not hold.

## What needs Josh

- **Gateway** (Rust, labelled PR):
  - `AdapterFormat::RouterBundle` and `DecisionBundle`, valid without
    `num_tokens`, failing closed (no base-model or OpenRouter stand-in);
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
- **Enabling publish**: setting `ROUTER_BACKBONES` once the pool is qualified.
