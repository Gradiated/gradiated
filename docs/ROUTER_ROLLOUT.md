# Router rollout through the existing GPU fleet

How the router runtime (`product/inference/runtimes/router`, bundle `router-1`)
reaches production on the GPU capacity we already run, and exactly what each step
restarts. The design is [ROUTER_SERVING.md](ROUTER_SERVING.md). Josh runs every
step that touches the gateway, the fleet or a pool.

The goal is that nothing existing restarts. One step cannot meet it: pinning any
new runtime restarts the gpu-controller (the control plane, not a GPU host). The
section on it explains why and what that does.

## What changes trigger what

The evidence is the repository at the time of writing:

- `tools/gpu/render-config.py`;
- `tools/virtual-kubelet/cmd/gpu-controller/main.go`;
- `product/inference/gpu/host-agent.py`;
- `tools/models/promote-host.mjs`;
- `.github/workflows/model-deployment.yml`;
- an actual render against infrastructure `main`.

| Change | Files it renders | What restarts |
| --- | --- | --- |
| Host image or host bundle (`pins.json`) | `gpu-fleet-pins.yaml`, RunPod template, ops-mcp | **Every host**: the gpu-fleet operator re-images one drained host at a time. Not needed here. A router change touches no host payload input, and model-deployment's host promotion has been failing closed since 12-01 anyway |
| A model bundle publish (merging the runtime) | none: S3 and ECR only | Nothing. A published bundle serves nothing until it is pinned |
| Pin a runtime in `runtimes.json` | `gpu-inference/controller.yaml` only: the `hosts.json` ConfigMap (hosts **and** runtime catalogue) and its `gradiated.com/host-inventory` pod-template hash | **The gpu-controller Deployment** (3 replicas, PDB `maxUnavailable: 1`). Each leader change restarts every host's virtual node loop, Kimi's included: node heartbeats pause about a minute. **No model process restarts:** the host agent's `create` is idempotent for running pods ("Controller, agent and proxy restarts retain model processes", `tools/virtual-kubelet/README.md`). Every eligible host, Kimi's and the AWS L4s included, then **downloads the new bundle** in the background into its `bundles/` directory, without touching running processes |
| Add or remove a `GpuHost` (`hosts.yaml`) | `controller.yaml`, `credentials.yaml`, `rbac.yaml` | The same controller restart, plus the new host's access |
| Add a pool (`models.json`) | a new `models/<pool>/` (Rollout, ScaledObject), one element in `platform/gpu-models.yaml`, three recording rules in `model-replica-rules.yaml` | **Nothing existing.** Argo creates one new Application. The ApplicationSet's other elements and the controller are untouched (verified by rendering) |
| Gateway release | `workloads/gateway.yaml` image | Gateway pods through the Argo canary: 10%, 25%, 50%, then 100%, with analysis at each step. `maxUnavailable: 0`, a 10 s preStop and a 670 s grace, so in-flight requests finish. No dropped traffic |
| API or worker release, API ConfigMap | `workloads/api.yaml`, … | API and worker pods roll (EKS, no GPU) |

`runtimes.json` has changed 33 times since 2026-11-03 (Kimi, GLM, DeepSeek, PostHog
pins), each time with this controller restart. Avoiding it would take a controller
that reloads its catalogue without restarting, which is a controller change and is
not part of this rollout.

## Placement

- **No US placement exists in the shared fleet today.** The shared RunPod hosts are
  all B300: five hosts and 20 GPUs, all in EUR-IS-1 or EU-NL-1 (RunPod API, read
  only). The one US host, `01a1f438` (US-WA-2, 1× B300), is reserved for and fully
  used by `linden-b300-us`.
- Pools carry no affinity of their own (the renderer rejects it), so "prefer US"
  can't be expressed without a host change.
- The plan therefore serves from the shared EU B300s. From the us-east-1 gateway
  that adds 90–130 ms per call.
- **Pool `router-1`:** 1 GPU, `gpu: B300`, no reservation, `max_replicas: 1`.
  - The `gradiated-gpu` scheduler packs it onto the fullest B300 host with a free GPU.
  - It tolerates only `gradiated.com/gpu`, so it never lands on Kimi's (`kimi-k31`)
    or Linden US's (`linden-us`) reserved hosts.
  - It has default model priority. It can preempt a *training* Job on shared
    capacity, never a model replica.
  - With no free B300 GPU it stays Pending (a warning after 20 minutes), displacing
    nothing.
  - It holds one of the 20 shared B300 GPUs, 8 CPUs and 48 GiB, headroom that GLM
    and DeepSeek autoscaling would otherwise use.
- **Optional US host:** one additional RunPod US GPU used only by this model. This
  means enrollment, a `GpuHost` with a `router` reservation, and the pool with
  `"reservation"` set. Put the `GpuHost` in the **same** render as the runtime pin,
  so the controller restarts once.

**Measured capacity, one H100, bf16, Qwen3.5-2B cut at layer 12, HTTP end to end:**
see #182 for the tables. A B300 is at least as fast.

| Prompt | Concurrency | p50 | p99 | Throughput |
| --- | --- | --- | --- | --- |
| 1k tokens | 1 | 23 ms | 27 ms | 40 req/s |
| 1k tokens | 8 | 85 ms | 136 ms | 86 req/s |
| 1k tokens | saturated | — | — | about 115 req/s |
| 4k tokens | 1 | 48 ms | 49 ms | — |
| 4k tokens | saturated | — | — | about 28 req/s |

## Decisions (Josh, 2026-12-03)

1. **The controller restart is accepted.** Step 3's runtime pin restarts the
   gpu-controller and every virtual node loop once, in a window; no model process
   restarts. No controller change is needed.
2. **Start on shared EU capacity.** The pool is one B300 replica on the shared fleet,
   with 90–130 ms extra per call from us-east-1.

**Later option: a US host.** One dedicated RunPod US GPU (US-GA-2, US-NC-1 or US-PA-1;
1× H100 or B300) used only by the router:

- Enroll it, then add a `GpuHost` with a `gradiated.com/reserved=router` taint.
- Give the pool `"reservation": "router"` and that host's `gpu`.
- The `GpuHost` restarts the controller once, like a pin. If it lands together with a
  runtime pin, put both in one render.

## Steps

Each step lists what it restarts. Keep the order: a later step depends on an
earlier one being fully live.

Routers and decision models (linden-1 heads) ship the same way. One generic path
serves a published head bundle as a SystemOne version, `<workspace>/<version>`, on
its backbone's pool. A deployment release lists the head-bundle formats its runtime
serves in `head_formats`, and the gateway and qualification use one predicate for
every format.

**The decision rollout goes first and is never blocked by the router:**

1. #178, publish `decision_bundle`;
2. #179, the linden-1 runtime with the shared `lora/head_bundles.py`;
3. #180, the gateway's `head_formats` dispatch;
4. #181, docs;
5. the linden rollout after #180's gateway release.

**The router's PRs follow, each once its base has merged:**

- #185 (publish) after #178;
- #182 (this runtime) after #179;
- #167 (gateway: `"router_bundle"` in the same `head_formats` predicate, plus the
  heads-only base-name rule and its platform-probe exception) after #180;
- #166, docs.

Nothing in the router PRs is a prerequisite for the decision rollout.

The router's steps below assume the earlier PRs are merged and released.

### 1. Merge the runtime (#182)

- **Merge:** the runtime, the bundle, the publish `layer` check and the extractor cap.
- **Restarts:** API and worker pods in the normal release.
- **Effects:**
  - model-deployment publishes `router-1`.
  - `lora/artifacts.py` changed, so the glm, deepseek and qwen3 SGLang bundles
    publish new digests, which are **not pinned**. Ignore them, or pin them later
    on their own.
  - With `GRAD_ROUTER_BACKBONES` unset, router publishing stays off.
- **Keep:** the job's `router-1-runtime-release` artifact (`release.json`).

### 2. Merge and release #167 (gateway, release contract, catalog row)

- **Restarts:** gateway pods through the canary, and API pods.
- **Effects:**
  - The catalog gains `gradiated/router-1`, `unavailable`.
  - Existing models are unchanged. The gateway's router rules apply only to
    `router_bundle` versions and to deployments whose `head_formats` lists
    `router_bundle`, and none exists yet.
- **Before step 3, confirm that the running gateway pods have this image:**

  ```sh
  kubectl -n gradiated get rollout gateway   # Healthy, not Degraded or aborted
  kubectl -n gradiated get pods -l app.kubernetes.io/name=gateway -o jsonpath='{..imageID}'
  ```

  The router release carries `head_formats: ["router_bundle"]`. A gateway that
  doesn't know `router_bundle` there would dispatch nothing to it. A gateway that
  can't parse a release field at all marks the whole model `malformed_record` (only
  `gradiated/router-1` here, but it's the 2026-11-23 DeepSeek outage pattern).
  The field itself ships with the decision rollout (#180), so check the image anyway.

### 3. Pin the runtime (one controller restart)

- **gradiated:** add this to `product/inference/gpu/runtimes.json`, keyed by the
  release digest, with `bundles` copied from `release.json`:

  ```json
  "<digest>": {
    "image": "gradiated/router-1-bundle@sha256:<digest>",
    "bundles": {"ubuntu24-cuda13-amd64-v3": "<bundle digest for that base>"},
    "model_id": "gradiated/router-1",
    "release": {
      "schema_version": 1, "protocol": "system_one", "head_formats": ["router_bundle"],
      "model_path": "Qwen/Qwen3.5-2B", "model_revision": "15852e8c16360a2fea060d615a32b45270f8a8fc",
      "tokenizer_path": "Qwen/Qwen3.5-2B", "tokenizer_revision": "15852e8c16360a2fea060d615a32b45270f8a8fc",
      "runtime_revision": "router-1-<digest12>"
    },
    "gpus": 1, "active_requests": 16, "cpu": "8", "memory": "48Gi", "request_memory": "48Gi",
    "startup_timeout": 1800,
    "environment": {
      "GRADIATED_API_BASE_URL": "http://127.0.0.1:3004",
      "LORA_DOWNLOAD_HOSTS": "gradiated-prod-model-artifacts-873716897517.s3.us-east-1.amazonaws.com,gradiated-prod-training-873716897517.s3.us-east-1.amazonaws.com"
    }
  }
  ```

  `active_requests` 16 keeps a replica's p99 well under the SDK's 300 ms timeout at
  1k tokens. Beyond that, the gateway refuses, and the SDK falls back at once instead
  of waiting.
- **infrastructure:** render from that checkout:

  ```sh
  gradctl gpu render-config --infra-root <infrastructure checkout>
  ```

  Only `gpu-inference/controller.yaml` should change. Merge it in a window.
- **Restarts:** the gpu-controller and every virtual node loop; no model process
  restarts. Every eligible host downloads the bundle.
- **Watch:**
  - every model keeps its Ready replicas;
  - `kubectl -n gpu-inference get pods` shows no restarts;
  - the controller logs show no `ProviderFailed`.

### 4. Add the pool (nothing existing restarts)

Wait until step 3's controller is Ready on the new catalogue. Pods created earlier
get 422 and end `ProviderFailed`; see the Linden-1 rollout notes.

Then, in infrastructure `models.json`:

```json
"gradiated/router-1": {
  "min_slots": 16,
  "pools": {
    "router-1": {"runtime": "<digest>", "gpu": "B300", "max_replicas": 1,
                     "progress_deadline_seconds": 1800, "max_surge": 0, "max_unavailable": 1,
                     "rolling_update": true}
  }
}
```

Render, and check that only the files in the table above change. Merge.

- **Restarts:** nothing. Argo creates `gpu-model-router-1`, and one replica is
  scheduled.
- **First start:** it downloads about 4.5 GB of weights, then warms its kernels: about
  2 minutes on a fresh host, seconds once cached.
- **Qualification:** the worker targets a specific pod from the verification
  workspace using `x-gradiated-deployment-id`. Only this targeted SystemOne
  canary can reach the base while the model is `unavailable` (#167).
- **Customers:** they can't reach it. The catalog row is `unavailable`, and a router
  version can't be published yet.

### 5. Turn on publishing and test end to end

**Gated on a grad release that contains `21fad672`** (feat/router-fixed-backbone: router
bundles carry `fingerprint`, which this runtime requires). Before pinning in step 3,
re-vendor the runtime at that release's tag with `python vendor.py --update <tag commit>`,
so the deployed runtime and the trainer that publishes bundles agree.

1. In infrastructure `workloads/api.yaml`, set:

   ```text
   GRAD_ROUTER_BACKBONES: '{"qwen/qwen3.5-2b":{"model_id":"gradiated/router-1","repository":"Qwen/Qwen3.5-2B","revision":"15852e8c16360a2fea060d615a32b45270f8a8fc","layer":12}}'
   ```

   It must equal `bundles/router-1/backbone.json`. **Restarts:** API pods.
2. In infrastructure `workloads/gateway.yaml`, set
   `GATEWAY_HEAD_PREVIEW_WORKSPACE_IDS` to the test workspace's UUID. That workspace's
   router versions are then served while `gradiated/router-1` is still `unavailable`.
   Everyone else still gets `model_unavailable`. **Restarts:** gateway pods, through the
   canary.
3. In that workspace, train a small router with the recipe and run `grad deploy`. The
   version qualifies through `/internal/adapters/probe` on the runtime.
4. From us-east-1, call the router with fail-open **off**, on a prompt whose right model
   is known:

   ```python
   pick = client.router("<org>/<router>").select(messages, strict=True)
   assert not pick.fallback and pick.model == "<expected candidate>"
   ```

   With `strict=True` an error raises instead of quietly returning the fallback, so
   a green check means the router itself answered. Expect the runtime's latency plus
   about 90–130 ms to Europe.

### 6. Open it up

Josh, 2026-12-04: routers are available in every workspace at $0.01 per 1M input
tokens, cached or not, and $0 output. The catalog flips `gradiated/router-1` to
`available` with that pricing. After that release, remove
`GATEWAY_HEAD_PREVIEW_WORKSPACE_IDS` from infrastructure `workloads/gateway.yaml`.

- **Restarts:** the API in its normal release, and gateway pods (canary) for the
  variable.

## Rename to `gradiated/router-1` (Josh, 2026-12-04)

The base was first rolled out as `gradiated/router-heads` (bundle `router-heads`, pool
`router-heads`). It is now `gradiated/router-1`, matching `gradiated/linden-1`, and the
bundle, pool and `runtime_revision` (`router-1-<digest12>`) follow it.

- **Customer access.** Customers call their own routers as `<workspace>/<router>`.
  Calling the base returns `model_unavailable`. Its only catalog use is `routing`.
  - `GET /api/v1/models` lists it with its prices, so the website's docs and pricing
    table shows it, with a Train button (the router recipe guide) in place of Copy ID.
  - The console's playground and Models page offer only `serving` models, so they
    never offer it. Its routers appear there as workspace models.
  - The gateway's provider listing (`/v1/models`, OpenRouter's and TypeSafe's feed)
    leaves out a model that only heads-only runtimes serve.
  - Publishing, the gateway (for router versions) and worker qualification read the
    catalog directly.
- **Platform probes.** Only the verification workspace can call the base.
  In addition to targeted qualification, the worker sends
  `x-gradiated-router-canary: 1` without a deployment ID to test normal routing
  to a ready replica once the model is available. Both probes exercise the
  shared backbone through `CanaryHead`. Neither evaluates a trained router head.
- **The catalog** retires `gradiated/router-heads` and writes `gradiated/router-1`
  `unavailable`. Router versions published onto `gradiated/router-heads` stay on the
  retired base and stop serving; republish them.
- **The runtime** answers only the new name, so infrastructure re-keys to the new
  bundle digest in one change: `runtimes.json` (one controller restart), the pool
  `router-heads` -> `router-1`, and `GRAD_ROUTER_BACKBONES`. Argo keeps the old pool's
  resources: `kubectl -n gpu-inference delete rollout,scaledobject,poddisruptionbudget router-heads`.

## Roll back

| To | Do | Restarts |
| --- | --- | --- |
| Stop new router publishes | Unset `GRAD_ROUTER_BACKBONES` | API pods |
| Stop serving | Catalog row `unavailable`. SDKs fail open to each router's fallback model | API release |
| Remove the pool | Delete it from `models.json` and `models/router-1/`, render, merge, then `kubectl -n gpu-inference delete rollout,scaledobject,poddisruptionbudget router-1` (Argo keeps them otherwise) | Nothing else |
| Unpin the runtime | Remove it from `runtimes.json` and render | The controller restarts once more; no model process restarts |

## Changing the backbone, the layer or the head later

- **The layer is part of the backbone:** heads trained at one layer don't run at
  another. The runtime refuses another layer's or another head type's bundles
  (`invalid_adapter` at qualification, `503` for that version), and publish refuses
  another layer up front.
- **A change ships as:**
  1. a new runtime digest, which is step 3: one controller restart;
  2. retrained routers;
  3. a new `GRAD_ROUTER_BACKBONES`.
