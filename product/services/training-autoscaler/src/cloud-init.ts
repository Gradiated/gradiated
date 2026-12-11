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

const tailscalePeerName = (rawUrl: string): string | null => {
  try {
    const host = new URL(rawUrl).hostname;
    if (!host.endsWith(".ts.net")) return null;
    const label = host.split(".")[0];
    return label && /^[a-z0-9-]+$/i.test(label) ? label : null;
  } catch {
    return null;
  }
};

/**
 * Cloud-init (#cloud-config) for an ephemeral Nebius H200 training burst VM.
 *
 * Security & isolation properties:
 * - No long-lived gradwt_ lease token is embedded in cloud-init user-data.
 *   Instead, cloud-init holds only a short-lived 15m HMAC bootstrap proof and
 *   fetches the lease token over Tailscale from /v1/bootstrap.
 * - Tailscale peers are resolved via `tailscale ip -4 <name>` because MagicDNS
 *   is disabled tailnet-wide.
 * - Non-root processes (including the UID 10001 trainer container) are blocked
 *   from reaching the cloud metadata service (169.254.169.254), both on boot
 *   and before every container launch.
 * - Token and claim deadline are stored on persistent disk (/var/lib/grad,
 *   mode 0400, UID 10001) so a VM reboot does not break grad-trainer.service.
 * - Base model weights and compiled GPU kernel caches (Triton, vLLM,
 *   FlashInfer, TorchInductor) are cached on local NVMe/SSD
 *   (/var/cache/grad-models) and populated on-demand if missing; never baked
 *   with customer data. grad-trainer executes only Gradiated's pinned trainer
 *   code on catalog models (never untrusted tenant code). Persisting
 *   TRITON_CACHE_DIR here avoids ~2 min cold fla-core kernel recompilation on
 *   every GRAD_MAX_JOBS=1 container restart for Qwen3.5+.
 * - Customer job scratch (datasets, checkpoints, temp files) lives in
 *   /var/tmp/grad-scratch and is wiped after every job via GRAD_MAX_JOBS=1 +
 *   --rm container + wrapper EXIT trap.
 */
export const renderCloudInit = (input: CloudInitInput): string => {
  const kinds = input.workerKinds.join(",");
  const proofPayload = JSON.stringify({
    worker_id: input.bootstrapProof.workerId,
    lease_id: input.bootstrapProof.leaseId,
    expires_at_ms: input.bootstrapProof.expiresAtMs,
    signature: input.bootstrapProof.signature,
  });
  const bootstrapPeer = tailscalePeerName(input.bootstrapUrl);
  const gradPeer = tailscalePeerName(input.gradServerUrl);

  const scriptLines = [
    "#!/usr/bin/env bash",
    "set -euo pipefail",
    "export DEBIAN_FRONTEND=noninteractive",
    "",
    "# 0. Block cloud metadata service (169.254.169.254) for non-root UIDs",
    "if command -v iptables >/dev/null 2>&1; then",
    "  iptables -C OUTPUT -d 169.254.169.254 -m owner ! --uid-owner 0 -j REJECT 2>/dev/null || \\",
    "    iptables -I OUTPUT 1 -d 169.254.169.254 -m owner ! --uid-owner 0 -j REJECT",
    "fi",
    "",
    "# 1. Join tailnet as an ephemeral grad-worker node (single-use key from 0600 file)",
    "if ! command -v tailscale >/dev/null 2>&1; then",
    "  curl -fsSL https://tailscale.com/install.sh | sh",
    "fi",
    "systemctl enable --now tailscaled",
    `tailscale up --auth-key=file:/run/gradiated/tailscale-auth-key --hostname=${shellQuote(input.workerId)}`,
    "rm -f /run/gradiated/tailscale-auth-key",
    "",
    "# 2. Resolve Tailscale peer IPs (MagicDNS is disabled tailnet-wide)",
    `BOOTSTRAP_URL=${shellQuote(input.bootstrapUrl)}`,
    ...(bootstrapPeer
      ? [
          "AUTOSCALER_IP=''",
          "for _ in $(seq 1 30); do",
          `  AUTOSCALER_IP=$(tailscale ip -4 ${shellQuote(bootstrapPeer)} 2>/dev/null | head -n1 || true)`,
          '  if [ -n "$AUTOSCALER_IP" ] && curl -fsS --max-time 3 "http://${AUTOSCALER_IP}/healthz" >/dev/null 2>&1; then break; fi',
          "  sleep 2",
          "done",
          'if [ -n "$AUTOSCALER_IP" ]; then BOOTSTRAP_URL="http://${AUTOSCALER_IP}"; fi',
        ]
      : []),
    `RESOLVED_GRAD_URL=${shellQuote(input.gradServerUrl)}`,
    ...(gradPeer
      ? [
          "GRAD_IP=''",
          "for _ in $(seq 1 30); do",
          `  GRAD_IP=$(tailscale ip -4 ${shellQuote(gradPeer)} 2>/dev/null | head -n1 || true)`,
          '  if [ -n "$GRAD_IP" ] && curl -fsS --max-time 3 "http://${GRAD_IP}/health/live" >/dev/null 2>&1; then break; fi',
          "  sleep 2",
          "done",
          'if [ -n "$GRAD_IP" ]; then RESOLVED_GRAD_URL="http://${GRAD_IP}"; fi',
        ]
      : []),
    "",
    "# 3. Redeem short-lived bootstrap proof over Tailscale for scoped lease token",
    "install -d -m 0755 /var/lib/grad",
    "printf '%s' \"$RESOLVED_GRAD_URL\" > /var/lib/grad/server-url",
    "printf '%s' \"${BOOTSTRAP_URL%/}/hf\" > /var/lib/grad/hf-endpoint",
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
    "(umask 077 && printf '%s' \"$TOKEN\" > /var/lib/grad/worker.token)",
    "chown 10001:10001 /var/lib/grad/worker.token",
    "chmod 0400 /var/lib/grad/worker.token",
    "unset TOKEN RESP BOOTSTRAP_PAYLOAD",
    "",
    "# 4. Ensure Docker + NVIDIA Container Toolkit are installed and configured",
    "NEED_DOCKER_RESTART=0",
    "if ! command -v docker >/dev/null 2>&1; then",
    "  apt-get update -qq",
    "  apt-get install -y -qq docker.io",
    "  NEED_DOCKER_RESTART=1",
    "fi",
    "if ! command -v nvidia-ctk >/dev/null 2>&1; then",
    "  apt-get update -qq",
    "  apt-get install -y -qq gnupg curl",
    "  curl -fsSL https://nvidia.github.io/libnvidia-container/gpgkey | gpg --batch --yes --dearmor -o /usr/share/keyrings/nvidia-container-toolkit-keyring.gpg",
    "  curl -fsSL https://nvidia.github.io/libnvidia-container/stable/deb/nvidia-container-toolkit.list | \\",
    "    sed 's#deb https://#deb [signed-by=/usr/share/keyrings/nvidia-container-toolkit-keyring.gpg] https://#g' > /etc/apt/sources.list.d/nvidia-container-toolkit.list",
    "  apt-get update -qq",
    "  apt-get install -y -qq nvidia-container-toolkit",
    "  NEED_DOCKER_RESTART=1",
    "fi",
    "if [ ! -f /etc/docker/daemon.json ] || ! grep -q nvidia /etc/docker/daemon.json; then",
    "  nvidia-ctk runtime configure --runtime=docker",
    "  NEED_DOCKER_RESTART=1",
    "fi",
    "systemctl enable --now docker",
    'if [ "$NEED_DOCKER_RESTART" = "1" ]; then systemctl restart docker; fi',
    "",
    "# 5. Prepare local NVMe/SSD base-model & compiled kernel cache (preserve pre-warmed weights if present)",
    "install -d -m 0755 /var/cache/grad-models",
    'if [ -z "$(ls -A /var/cache/grad-models 2>/dev/null)" ]; then',
    '  NVME_DEV=$(lsblk -dpno NAME,TYPE,MOUNTPOINT | awk \'$2=="disk" && $3=="" && $1 ~ /nvme/ {print $1; exit}\' || true)',
    '  if [ -n "$NVME_DEV" ] && ! blkid "$NVME_DEV" >/dev/null 2>&1; then',
    '    mkfs.ext4 -F "$NVME_DEV"',
    '    mount "$NVME_DEV" /var/cache/grad-models',
    "  fi",
    "fi",
    "install -d -m 0755 /var/cache/grad-models/triton /var/cache/grad-models/vllm /var/cache/grad-models/flashinfer /var/cache/grad-models/inductor",
    "chown -R 10001:10001 /var/cache/grad-models || chmod -R a+rwX /var/cache/grad-models",
    "",
    "# 6. Pull pinned grad-trainer GPU image only if not already baked into the image",
    `if ! docker image inspect ${shellQuote(input.trainerImage)} >/dev/null 2>&1; then`,
    `  docker pull ${shellQuote(input.trainerImage)}`,
    "fi",
    "",
    "# 7. Run grad-trainer with wiped per-job ephemeral scratch and max-age claim cutoff",
    `CLAIM_DEADLINE=$(( $(date +%s) + ${Math.max(60, Math.floor(input.maxVmAgeSeconds))} ))`,
    "printf '%s' \"$CLAIM_DEADLINE\" > /var/lib/grad/claim-deadline",
    "cat <<'EOF' > /usr/local/bin/grad-trainer-run.sh",
    "#!/usr/bin/env bash",
    "set -euo pipefail",
    "if command -v iptables >/dev/null 2>&1; then",
    "  iptables -C OUTPUT -d 169.254.169.254 -m owner ! --uid-owner 0 -j REJECT 2>/dev/null || \\",
    "    iptables -I OUTPUT 1 -d 169.254.169.254 -m owner ! --uid-owner 0 -j REJECT",
    "fi",
    "DEADLINE=$(cat /var/lib/grad/claim-deadline 2>/dev/null || echo 0)",
    'if [ "$DEADLINE" -gt 0 ] && [ "$(date +%s)" -ge "$DEADLINE" ]; then',
    "  echo 'VM reached max claim age; pausing for autoscaler retirement'",
    "  sleep 60",
    "  exit 0",
    "fi",
    `SERVER_URL=$(cat /var/lib/grad/server-url 2>/dev/null || printf '%s' ${shellQuote(input.gradServerUrl)})`,
    "SCRATCH=/var/tmp/grad-scratch",
    'cleanup() { rm -rf "$SCRATCH"; }',
    "trap cleanup EXIT",
    'rm -rf "$SCRATCH" && mkdir -p "$SCRATCH" && chmod 0777 "$SCRATCH"',
    "HF_ARGS=(-e HF_XET_HIGH_PERFORMANCE=1)",
    "HF_EP=$(cat /var/lib/grad/hf-endpoint 2>/dev/null || true)",
    'if [ -n "$HF_EP" ]; then',
    '  HF_ARGS+=(-e "HF_ENDPOINT=${HF_EP}")',
    "fi",
    "install -d -m 0755 -o 10001 -g 10001 /var/cache/grad-models/triton /var/cache/grad-models/vllm /var/cache/grad-models/flashinfer /var/cache/grad-models/inductor",
    "docker run --rm --gpus all --ipc=host --network=host --shm-size=32g \\",
    '  -e "GRAD_SERVER_URL=${SERVER_URL}" \\',
    `  -e GRAD_WORKER_ID=${shellQuote(input.workerId)} \\`,
    `  -e GRAD_WORKER_KINDS=${shellQuote(kinds)} \\`,
    "  -e GRAD_WORKER_TOKEN_FILE=/var/lib/grad/worker.token \\",
    "  -e GRAD_RECLAIM_GRACE_SECONDS=30 \\",
    "  -e GRAD_MAX_JOBS=1 \\",
    "  -e GRAD_WORKDIR=/var/tmp/grad-scratch \\",
    "  -e HF_HOME=/var/cache/grad-models \\",
    "  -e TRITON_CACHE_DIR=/var/cache/grad-models/triton \\",
    "  -e VLLM_CACHE_ROOT=/var/cache/grad-models/vllm \\",
    "  -e FLASHINFER_WORKSPACE_BASE=/var/cache/grad-models/flashinfer \\",
    "  -e TORCHINDUCTOR_CACHE_DIR=/var/cache/grad-models/inductor \\",
    "  -e TMPDIR=/var/tmp/grad-scratch \\",
    '  "${HF_ARGS[@]}" \\',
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
  ];

  const indentedScript = scriptLines
    .map((line) => (line.length > 0 ? `      ${line}` : ""))
    .join("\n");

  return [
    "#cloud-config",
    "write_files:",
    "  - path: /run/gradiated/tailscale-auth-key",
    "    permissions: '0600'",
    `    content: ${JSON.stringify(input.tailscaleAuthKey)}`,
    "  - path: /usr/local/sbin/bootstrap-grad-burst.sh",
    "    permissions: '0700'",
    "    content: |",
    indentedScript,
    "runcmd:",
    "  - /usr/local/sbin/bootstrap-grad-burst.sh",
    "",
  ].join("\n");
};
