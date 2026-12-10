export type CloudInitInput = {
  workerId: string;
  tailscaleAuthKey: string;
  bootstrapUrl: string;
  bootstrapNonce: string;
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
 *   Instead, cloud-init holds only a single-use 15m bootstrap nonce and fetches
 *   the lease token over Tailscale from the autoscaler's /v1/bootstrap endpoint
 *   (which consumes and invalidates the nonce immediately).
 * - Non-root processes (including the UID 10001 trainer container) are blocked
 *   from reaching the cloud metadata service (169.254.169.254).
 * - Base model weights are cached on local NVMe/SSD (/var/cache/grad-models)
 *   and downloaded on-demand from HF/S3 if missing; never baked into the image.
 * - Job scratch lives in /var/tmp/grad-scratch and is wiped after every job
 *   via GRAD_MAX_JOBS=1 + --rm container + wrapper EXIT trap.
 * - New jobs stop being claimed once maxVmAgeSeconds is reached so active jobs
 *   always finish well before lease-token expiry.
 */
export const renderCloudInit = (input: CloudInitInput): string => {
  const kinds = input.workerKinds.join(",");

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
    "# 2. Redeem single-use bootstrap nonce over Tailscale for scoped lease token",
    "install -d -m 0755 /run/grad",
    `BOOTSTRAP_URL=${shellQuote(input.bootstrapUrl)}`,
    `WORKER_ID=${shellQuote(input.workerId)}`,
    `BOOTSTRAP_NONCE=${shellQuote(input.bootstrapNonce)}`,
    "TOKEN=''",
    "for attempt in $(seq 1 20); do",
    '  RESP=$(curl -fsS --max-time 15 -X POST "${BOOTSTRAP_URL}/v1/bootstrap" \\',
    "    -H 'Content-Type: application/json' \\",
    '    -d "{\\"worker_id\\":\\"${WORKER_ID}\\",\\"nonce\\":\\"${BOOTSTRAP_NONCE}\\"}" 2>/dev/null || true)',
    '  TOKEN=$(printf \'%s\' "$RESP" | python3 -c \'import json,sys; d=json.loads(sys.stdin.read() or "{}"); print(d.get("token",""))\' 2>/dev/null || true)',
    '  if [ -n "$TOKEN" ]; then break; fi',
    "  sleep 3",
    "done",
    'if [ -z "$TOKEN" ]; then',
    "  echo 'Failed to redeem bootstrap token from training-autoscaler' >&2",
    "  exit 1",
    "fi",
    "printf '%s' \"$TOKEN\" > /run/grad/worker.token",
    "chown 10001:10001 /run/grad/worker.token",
    "chmod 0400 /run/grad/worker.token",
    "unset TOKEN RESP BOOTSTRAP_NONCE",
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
    "printf '%s' \"$CLAIM_DEADLINE\" > /run/grad/claim-deadline",
    "cat <<'EOF' > /usr/local/bin/grad-trainer-run.sh",
    "#!/usr/bin/env bash",
    "set -euo pipefail",
    "DEADLINE=$(cat /run/grad/claim-deadline 2>/dev/null || echo 0)",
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
    "  -e GRAD_WORKER_TOKEN_FILE=/run/grad/worker.token \\",
    "  -e GRAD_RECLAIM_GRACE_SECONDS=30 \\",
    "  -e GRAD_MAX_JOBS=1 \\",
    "  -e GRAD_WORKDIR=/var/tmp/grad-scratch \\",
    "  -e HF_HOME=/var/cache/grad-models \\",
    "  -e TMPDIR=/var/tmp/grad-scratch \\",
    ...(input.modelsMirror
      ? [`  -e GRAD_MODELS_MIRROR=${shellQuote(input.modelsMirror)} \\`]
      : []),
    "  -v /run/grad/worker.token:/run/grad/worker.token:ro \\",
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
