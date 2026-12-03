# Router pool in the US (`router-us`)

How to stand up the router runtime (`product/inference/runtimes/router`, bundle
`router-heads`) on a RunPod H100 in the US, what each step restarts, and how to
roll it back. The design is [ROUTER_SERVING.md](ROUTER_SERVING.md). The pool
mirrors `linden-b300-us`: one reserved RunPod host, one pool confined to it.

**Why the US:** the gateway runs in AWS us-east-1. The prod GPU hosts are in
Europe, which adds 90–130 ms per request (measured on Linden-1). A router call sits in front
of every LLM call the developer makes, so it belongs near the gateway.

**Placement:** RunPod, 1× H100 80GB (SXM preferred; NVL or PCIe works), on demand.
Pick the datacenter in this order: US-GA-2, US-NC-1, US-PA-1. Then US-MO-1 or
US-NE-1 if the east has no stock. Use an H200 if there is no H100. An A100 80GB
(US-MD-1) works only as a stopgap: it has no measurements and is about 2–3×
slower. The runtime needs about 12 GiB of GPU memory at the default batch
budget. It needs no more than 8 vCPU and 48 GiB of RAM, and the template's disk
is plenty: the weights are about 9 GB.

**Capacity, measured on one H100 (bf16, layer 16):** see the runtime README and
the PR for the full tables.

- A single request at 1k tokens takes 22 ms on the GPU. At 4k tokens it takes 49 ms.
- Throughput saturates at about 80k prompt tokens/s per GPU: about 75 requests/s at
  1k tokens, or about 19 requests/s at 4k.
- One host is enough to start. The SDK's `router.select()` fails open to the
  router's fallback model, so a down pool degrades routing quality, not the
  developer's LLM call.
- Add a second host, in another datacenter, before routers carry production
  traffic that matters.

## What restarts what

| Step | Touches | Restarts |
| --- | --- | --- |
| Merge the runtime PR | `runtimes/router`, `bundles/router-heads` | Nothing: model-deployment publishes the bundle to S3 and ECR, and nothing pins it yet |
| Merge and deploy #167 | gateway, contracts, control, catalog | Gateway pods roll (EKS). LoRA, cartridge and SystemOne dispatch are unchanged; router dispatch stays inert until a `head_bundles_enabled` deployment exists |
| Create and enroll the RunPod pod | RunPod, Tailscale, ops-mcp | Nothing in the cluster: the pod is not a `GpuHost` yet |
| Pin `router-heads` in `runtimes.json` | gradiated `product/inference/gpu/runtimes.json` | Nothing by itself: the catalogue reaches the cluster only through the infra render below |
| Infra PR: `GpuHost` + pool + render | infrastructure `hosts.yaml`, `models.json`, generated `controller.yaml`, `credentials.yaml`, `rbac.yaml`, `models/router-us/`, `platform/gpu-models.yaml` | **The gpu-controller Deployment rolls.** Its `hosts.json` holds the hosts *and* the runtime catalogue, behind a hash annotation. The leader steps down, and the next leader restarts **every host's virtual node, Kimi's included**. Heartbeats pause for about a minute; serving processes keep running. Argo creates `gpu-model-router-us`, whose Rollout schedules only on the reserved host. No other pool changes |
| Set `GRAD_ROUTER_BACKBONES` | infrastructure `workloads/api.yaml` ConfigMap | API pods roll (EKS). Router publishing turns on |
| Flip `gradiated/router-heads` to `available` | gradiated catalog | API/control deploy; no GPU effect |

Batch the `runtimes.json` pin and the `GpuHost` into **one** infra render and merge,
so the controller restarts once.

## Runbook

Prerequisites:

- The grad router recipe on Qwen3.5-4B (grad `feat/router-fixed-backbone`) is merged
  and released, with `layer` in `manifest.json`.
- The runtime PR is merged. Before merging it, re-pin `runtimes/router/vendor` to
  grad's merge commit with `python vendor.py --update <sha>`, and regenerate
  `fixtures/` with `make_parity_fixture.py`.

### 1. Publish the bundle and deploy the gateway (no GPU impact)

1. Merge the runtime PR. `model-deployment.yml` builds and publishes `router-heads`.
   Download the job's `router-heads-runtime-release` artifact (`release.json`). It
   holds the digest and the bundle per GPU base.
2. Merge #167 (gateway, release flag, catalog row `gradiated/router-heads` with
   status `unavailable`), and deploy the gateway as usual.

### 2. Create and enroll the US host (no cluster impact)

Follow [the RunPod README](https://github.com/Gradiated/infrastructure/blob/main/environments/prod/runpod/README.md#enrollment).
The generic v5 template already exists ("Gradiated GPU Base - CUDA 13 - v5"); run
`gradctl gpu create-runpod-template` only if it is missing from the account.

```sh
gradctl gpu mint-bootstrap-key --pod router-us-1   # planned pod ID or a lowercase placeholder; copies the key
```

1. In the RunPod console, under **Secrets**, set `gradiated_tailscale_bootstrap` to the key.
2. **Deploy** a pod from the v5 template: 1× H100, the datacenter from the
   placement order above, on demand, no exposed ports.
3. `tailscale status | grep gpu-bootstrap-<pod ID>` shows it online.
4. Through the private ops MCP, run
   `register_instance(provider: "runpod", instance_id: "<pod ID>")` with
   `reset_running_pod: false`. Then poll `instance_registration_status` until
   `prepared`. Record the returned instance UUID, the inventory, the secret reference
   and `tailscale_ip`, and check that `tailscale status` shows the same address.

The enrollment must be committed within 24 hours (step 3). After that, the operator
retires an `instances` row that has no `GpuHost`.

### 3. One change window: pin, reserve, pool (restarts every virtual node once)

**a. gradiated: pin the runtime.** Add this to `product/inference/gpu/runtimes.json`,
keyed by the release digest, with the `bundles` copied from `release.json`:

```json
"<digest>": {
  "image": "gradiated/router-heads-bundle@sha256:<digest>",
  "bundles": {"ubuntu24-cuda13-amd64-v3": "<digest for that base>"},
  "model_id": "gradiated/router-heads",
  "release": {
    "schema_version": 1,
    "protocol": "system_one",
    "head_bundles_enabled": true,
    "model_path": "Qwen/Qwen3.5-4B",
    "model_revision": "851bf6e806efd8d0a36b00ddf55e13ccb7b8cd0a",
    "tokenizer_path": "Qwen/Qwen3.5-4B",
    "tokenizer_revision": "851bf6e806efd8d0a36b00ddf55e13ccb7b8cd0a",
    "runtime_revision": "router-heads-<digest12>"
  },
  "gpus": 1,
  "active_requests": 128,
  "cpu": "8",
  "memory": "48Gi",
  "request_memory": "48Gi",
  "startup_timeout": 1800,
  "environment": {
    "GRADIATED_API_BASE_URL": "http://127.0.0.1:3004",
    "LORA_DOWNLOAD_HOSTS": "gradiated-prod-model-artifacts-873716897517.s3.us-east-1.amazonaws.com"
  }
}
```

Notes on these values:

- `active_requests` 128 is the gateway's concurrency per replica. The runtime admits
  256 and queues at most 192, at most 48 per workspace.
- `startup_timeout` covers a fresh host: about 9 GB of weights, the bundle, and about
  110 s of kernel warmup, which later starts take from the Triton cache on disk.
- Confirm that published router bundles are granted from the model-artifacts bucket,
  as LoRAs are. Otherwise, list the bucket host the grants name.

Merging this alone changes nothing in production.

**b. infrastructure: reserve the host and add the pool.** In
`environments/prod/us-east-1/kubernetes/gpu-inference/hosts.yaml`:

```yaml
---
apiVersion: fleet.gradiated.com/v1alpha1
kind: GpuHost
metadata:
  name: gpu-<instance UUID>
  annotations:
    argocd.argoproj.io/sync-options: Prune=false
  finalizers:
  - fleet.gradiated.com/drain
spec:
  instanceId: <instance UUID>
  extraTaints:
  - key: gradiated.com/reserved
    value: router-us
    effect: NoSchedule
  provider:
    name: runpod
    accountId: <RunPod account, as for linden-us>
    podId: <pod ID>
    machineId: <machine ID>
  inventory:
    gpuProduct: H100
    gpuCount: 1
    cpu: <measured>
    memoryGiB: <measured>
  managementSecret:
    key: gradiated/prod/platform/gpu-host/<instance UUID>
```

In `models.json`:

```json
"gradiated/router-heads": {
  "min_slots": 128,
  "pools": {
    "router-us": {
      "runtime": "<digest>",
      "gpu": "H100",
      "max_replicas": 1,
      "progress_deadline_seconds": 1800,
      "max_surge": 0,
      "max_unavailable": 1,
      "rolling_update": true,
      "reservation": "router-us"
    }
  }
}
```

Then, from the gradiated checkout that has the pin, render into the infrastructure
checkout and review:

```sh
gradctl gpu render-config --infra-root <infrastructure checkout>
gradctl gpu render-config --infra-root <infrastructure checkout> --check
```

The diff should be only:

- `hosts.yaml` and `models.json`;
- `controller.yaml`: the `hosts.json` data and its `gradiated.com/host-inventory` hash;
- `credentials.yaml` and `rbac.yaml`: the new host's key and Node/Lease names;
- `models/router-us/`;
- the `platform/gpu-models.yaml` element;
- `tools/gpu/render_config_test.py` in gradiated: its reservation expectations
  gain `router-us`.

Merge it in the window. Watch:

```sh
kubectl get node gpu-<instance UUID> -o wide                 # Ready, nvidia.com/gpu.product=H100
kubectl -n gpu-inference get gpuhost gpu-<instance UUID>     # Ready, not Degraded
kubectl argo rollouts get rollout router-us -n gpu-inference # Healthy after qualification
```

Confirm every other model still has its Ready replicas after the controller restart
(Kimi, GLM, DeepSeek, Linden, PostHog).

### 4. Turn on publishing, test, then open it up

1. In infrastructure `workloads/api.yaml`, set
   `GRAD_ROUTER_BACKBONES: '{"qwen/qwen3.5-4b":{"model_id":"gradiated/router-heads","repository":"Qwen/Qwen3.5-4B","revision":"851bf6e806efd8d0a36b00ddf55e13ccb7b8cd0a","layer":16}}'`.
   API pods roll. This must equal the bundle's `backbone.json`.
2. In the Gradiated workspace, train a small router with the recipe, run
   `grad deploy`, and check that the version qualifies. That probe exercises
   `/internal/adapters/probe` on the runtime.
3. Call `router.select()` from us-east-1 and record p50/p99 end to end. Expect the
   runtime's own latency plus the gateway hop.
4. Decide pricing; #167's placeholder is Decider's $0.02/M input tokens. Then flip
   `gradiated/router-heads` to `available`.

## Roll back

- **Stop new publishes:** unset `GRAD_ROUTER_BACKBONES`. Router publishes then
  answer `format_not_servable_yet`; published versions keep serving.
- **Stop serving:** set the catalog row to `unavailable`. SDKs fail open to each
  router's fallback.
- **Remove the pool:** delete it from `models.json` and its `models/router-us/`
  directory, and render. Argo keeps the Rollout serving, so then run
  `kubectl -n gpu-inference delete rollout,scaledobject,poddisruptionbudget router-us`.
- **Retire the host:** follow
  [INSTANCE_SETUP_PLAN.md](INSTANCE_SETUP_PLAN.md#enroll-a-host): remove it from
  `hosts.yaml`, run `kubectl delete gpuhost`, then `render-config --retire`.
  Each step restarts the virtual nodes again.

## Changing the cut layer later

The layer is part of the backbone, so heads trained at one layer do not run at
another. Changing it means:

1. Retrain or republish every router on the new layer.
2. Ship a runtime whose `backbone.json` names the new layer, as a new pool or
   runtime digest.
3. Update `GRAD_ROUTER_BACKBONES`.

Until all three happen, the runtime refuses old-layer bundles (`invalid_adapter`
at qualification, `503` for that version), and publish refuses them up front.
