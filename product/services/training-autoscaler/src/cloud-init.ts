import type { BootstrapProof } from "./bootstrap.js";

export type CloudInitInput = {
  workerId: string;
  tailscaleAuthKey: string;
  bootstrapUrl: string;
  bootstrapProof: BootstrapProof;
  gradServerUrl: string;
  trainerImage: string;
  workerKinds: readonly string[];
  maxVmAgeSeconds: number;
  modelsMirror?: string | undefined;
};

const shellQuote = (value: string): string =>
  `'${value.replaceAll("'", "'\\''")}'`;

/**
 * Cloud-init script for an ephemeral Nebius H200 training burst VM.
 *
 * Security & isolation properties:
 * - No long-lived gradwt_ lease token is embedded in cloud-init user-data.
 *   Instead, cloud-init holds only a short-lived 15m HMAC bootstrap proof and
 *   fetches the lease token over Tailscale from /v1/bootstrap.
 * - Non-root processes (including the UID 10001 trainer container) are blocked
 *   from reaching the cloud metadata service (169.254.169.254).
 * - Token and claim deadline are stored on persistent disk (/var/lib/grad,
 *   mode 0400, UID 10001) so a VM reboot does not break grad-trainer.service.
 * - Base model weights are cached on local NVMe/SSD (/var/cache/grad-models)
 *   and downloaded on-demand from HF/S3 if missing; never baked into the image.
 * - Job scratch lives in /var/tmp/grad-scratch and is wiped after every job
 *   via GRAD_MAX_JOBS=1 + --rm container + wrapper EXIT trap.
 */
export const renderCloudInit = (input: CloudInitInput): string => {
  const kinds = input.workerKinds.join(",");
  const proofPayload = JSON.stringify({
    worker_id: input.bootstrapProof.workerId,
    lease_id: input.bootstrapProof.leaseId,
    expires_at_ms: input.bootstrapProof.expiresAtMs,
    signature: input.bootstrapProof.signature,
  });

  return [
    "#!/usr/bin/env bash",
    "set -euo pipefail",
    "",
    "# 0. Block cloud metadata service (169.254.169.254) for non-root UIDs",
    "if command -v iptables >/dev/null 2>&1; then",
    "  iptables -C OUTPUT -d 169.254.169.254 -m owner ! --uid-owner 0 -j REJECT 2>/dev/null || \\",
    "    iptables -I OUTPUT 1 -d 169.254.169.254 -m owner ! --uid-owner 0 -j REJECT",
    "fi",
    "",
    "# 1. Join tailnet as an ephemeral grad-worker node (single-use key)",
    "if ! command -v tailscale >/dev/null 2>&1; then",
    "  curl -fsSL https://tailscale.com/install.sh | sh",
    "fi",
    "systemctl enable --now tailscaled",
    `tailscale up --hostname=${shellQuote(input.workerId)} --authkey=${shellQuote(input.tailscaleAuthKey)} --accept-dns=true`,
    "",
    "# 2. Redeem short-lived bootstrap proof over Tailscale for scoped lease token",
    "install -d -m 0755 /var/lib/grad",
    `BOOTSTRAP_URL=${shellQuote(input.bootstrapUrl)}`,
    `BOOTSTRAP_PAYLOAD=${shellQuote(proofPayload)}`,
    "TOKEN=''",
    "for attempt in $(seq 1 20); do",
    '  RESP=$(curl -fsS --max-time 20 -X POST "${BOOTSTRAP_URL}/v1/bootstrap" \\',
    "    -H 'Content-Type: application/json' \\",
    '    -d "$BOOTSTRAP_PAYLOAD" 2>/dev/null || true)',
    '  TOKEN=$(printf \'%s\' "$RESP" | python3 -c \'import json,sys; d=json.loads(sys.stdin.read() or "{}"); print(d.get("token",""))\' 2>/dev/null || true)',
    '  if [ -n "$TOKEN" ]; then break; fi',
    "  sleep 3",
    "done",
    'if [ -z "$TOKEN" ]; then',
    "  echo 'Failed to redeem bootstrap token from training-autoscaler' >&2",
    "  exit 1",
    "fi",
    "printf '%s' \"$TOKEN\" > /var/lib/grad/worker.token",
    "chown 10001:10001 /var/lib/grad/worker.token",
    "chmod 0400 /var/lib/grad/worker.token",
    "unset TOKEN RESP BOOTSTRAP_PAYLOAD",
    "",
    "# 3. Prepare local NVMe/SSD base-model cache (downloaded on demand, never customer data)",
    "install -d -m 0755 /var/cache/grad-models",
    'NVME_DEV=$(lsblk -dpno NAME,TYPE,MOUNTPOINT | awk \'$2=="disk" && $3=="" && $1 ~ /nvme/ {print $1; exit}\' || true)',
    'if [ -n "$NVME_DEV" ] && ! blkid "$NVME_DEV" >/dev/null 2>&1; then',
    '  mkfs.ext4 -F "$NVME_DEV"',
    '  mount "$NVME_DEV" /var/cache/grad-models',
    "fi",
    "chown -R 10001:10001 /var/cache/grad-models || chmod 0777 /var/cache/grad-models",
    "",
    "# 4. Pull pinned grad-trainer GPU image",
    `docker pull ${shellQuote(input.trainerImage)}`,
    "",
    "# 5. Run grad-trainer with wiped per-job ephemeral scratch and max-age claim cutoff",
    `CLAIM_DEADLINE=$(( $(date +%s) + ${Math.max(60, Math.floor(input.maxVmAgeSeconds))} ))`,
    "printf '%s' \"$CLAIM_DEADLINE\" > /var/lib/grad/claim-deadline",
    "cat <<'EOF' > /usr/local/bin/grad-trainer-run.sh",
    "#!/usr/bin/env bash",
    "set -euo pipefail",
    "DEADLINE=$(cat /var/lib/grad/claim-deadline 2>/dev/null || echo 0)",
    'if [ "$DEADLINE" -gt 0 ] && [ "$(date +%s)" -ge "$DEADLINE" ]; then',
    "  echo 'VM reached max claim age; pausing for autoscaler retirement'",
    "  sleep 60",
    "  exit 0",
    "fi",
    "SCRATCH=/var/tmp/grad-scratch",
    'cleanup() { rm -rf "$SCRATCH"; }',
    "trap cleanup EXIT",
    'rm -rf "$SCRATCH" && mkdir -p "$SCRATCH" && chmod 0777 "$SCRATCH"',
    "docker run --rm --gpus all --ipc=host --network=host \\",
    `  -e GRAD_SERVER_URL=${shellQuote(input.gradServerUrl)} \\`,
    `  -e GRAD_WORKER_ID=${shellQuote(input.workerId)} \\`,
    `  -e GRAD_WORKER_KINDS=${shellQuote(kinds)} \\`,
    "  -e GRAD_WORKER_TOKEN_FILE=/var/lib/grad/worker.token \\",
    "  -e GRAD_RECLAIM_GRACE_SECONDS=30 \\",
    "  -e GRAD_MAX_JOBS=1 \\",
    "  -e GRAD_WORKDIR=/var/tmp/grad-scratch \\",
    "  -e HF_HOME=/var/cache/grad-models \\",
    "  -e TMPDIR=/var/tmp/grad-scratch \\",
    ...(input.modelsMirror
      ? [`  -e GRAD_MODELS_MIRROR=${shellQuote(input.modelsMirror)} \\`]
      : []),
    "  -v /var/lib/grad/worker.token:/var/lib/grad/worker.token:ro \\",
    "  -v /var/cache/grad-models:/var/cache/grad-models:rw \\",
    "  -v /var/tmp/grad-scratch:/var/tmp/grad-scratch:rw \\",
    `  ${shellQuote(input.trainerImage)}`,
    "EOF",
    "chmod 0755 /usr/local/bin/grad-trainer-run.sh",
    "",
    "cat <<'EOF' > /etc/systemd/system/grad-trainer.service",
    "[Unit]",
    "Description=Grad GPU Training Burst Worker",
    "After=docker.service tailscaled.service network-online.target",
    "Wants=network-online.target",
    "StartLimitIntervalSec=0",
    "",
    "[Service]",
    "Type=simple",
    "ExecStart=/usr/local/bin/grad-trainer-run.sh",
    "Restart=always",
    "RestartSec=1",
    "",
    "[Install]",
    "WantedBy=multi-user.target",
    "EOF",
    "",
    "systemctl daemon-reload",
    "systemctl enable --now grad-trainer.service",
    "",
  ].join("\n");
};
