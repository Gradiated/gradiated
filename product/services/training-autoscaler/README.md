# Training Autoscaler (`@gradiated/training-autoscaler`)

Standalone autoscaler for the `grad` GPU training pool on Nebius on-demand 1× H200 SXM VMs. Runs in the `training` namespace and is completely decoupled from the inference `gpu-fleet`.

## Behavior

- **Floor (`min=1`):** `grad-worker-us-h200-1` (`purpose=prod-training`) is never touched by the autoscaler.
- **Scale up:** Watches Prometheus (`grad_jobs{kind=~"train|trainer", status="queued"}` and `grad_jobs_open{kind=~"train|trainer"}`). When jobs are queued and open jobs exceed `STANDING_WORKERS + activeBurstVms`, launches on-demand `gpu-h200-sxm` / `1gpu-16vcpu-200gb` VMs (labeled `purpose=grad-autoscale-worker`) up to `MAX_BURST_WORKERS` (default `100`), trying `NEBIUS_REGIONS` in order (`us-central1,eu-west1,eu-north1`) on capacity/quota exhaustion.
- **Scale down:** When `queued == 0` and a burst VM has been in Prometheus `idle` phase for `IDLE_COOLDOWN_SECONDS` (default `300`), revokes its `gradwt_` lease token on `grad-server-internal` first, then deletes the Nebius VM and its boot disk.
- **Isolation & model cache:** Base model weights are downloaded on demand to local NVMe/SSD (`/var/cache/grad-models`, never baked into the image). Job scratch lives in `/var/tmp/grad-scratch` and is wiped on every run exit, with `--rm` containers and full VM/disk deletion on scale-down.
- **Fail-safe:** If Prometheus is unreachable or `grad-server-api` scrape targets are down, no scale actions are taken.

## Running in Kubernetes (`training` namespace)

Built into the `product` container image (`node services/training-autoscaler/dist/main.js`). Required env vars:

- `GRAD_ORCHESTRATOR_KEY_FILE` — path to the `grad-server` orchestrator bearer key (for `/internal/v1/worker-tokens`)
- `NEBIUS_CREDENTIALS_FILE` — path to Nebius service account JSON (raw or base64)
- `NEBIUS_PROJECTS_JSON` — JSON map of region → Nebius project ID (e.g. `{"us-central1":"project-..."}`)
- `TAILSCALE_OAUTH_FILE` — path to `{ "client_id": "...", "client_secret": "..." }` with `tag:grad-worker` scope
- `GRAD_TRAINER_IMAGE` — pinned `docker.io/gradiated/grad-trainer:<tag>-gpu` image
- `AUTOSCALER_BOOTSTRAP_URL` — Tailscale Service URL reaching this pod's HTTP server (maps port 80 → `METRICS_PORT`, default `http://training-autoscaler.tail186117.ts.net`)

Use `strategy: { type: Recreate }` on the 1-replica Deployment so rolling updates never run two reconcilers at once. Metrics are exposed on `METRICS_PORT` (`9090`) at `/metrics`, `/healthz`, and `POST /v1/bootstrap`.
