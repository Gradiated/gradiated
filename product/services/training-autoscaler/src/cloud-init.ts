export type CloudInitInput = {
  workerId: string;
  tailscaleAuthKey: string;
  workerToken: string;
  gradServerUrl: string;
  trainerImage: string;
  workerKinds: readonly string[];
  modelsMirror?: string | undefined;
};

const shellQuote = (value: string): string =>
  `'${value.replaceAll("'", "'\\''")}'`;

/**
 * Cloud-init script for an ephemeral Nebius H200 training burst VM.
 *
 * Isolation & caching properties:
 * - Base model weights are cached on local NVMe/SSD (/var/cache/grad-models)
 *   and downloaded on-demand from S3/HF if missing; never baked into the image.
 * - Job scratch lives in a dedicated ephemeral directory (/var/tmp/grad-scratch)
 *   that is wiped before and after every container run.
 * - Each container invocation runs with --rm so host RAM, GPU VRAM, and rootfs
 *   state are fully reclaimed by the OS/driver when the process exits.
 */
export const renderCloudInit = (input: CloudInitInput): string => {
  const kinds = input.workerKinds.join(",");

  return [
    "#!/usr/bin/env bash",
    "set -euo pipefail",
    "",
    "# 1. Join tailnet as an ephemeral grad-worker node",
    "if ! command -v tailscale >/dev/null 2>&1; then",
    "  curl -fsSL https://tailscale.com/install.sh | sh",
    "fi",
    "systemctl enable --now tailscaled",
    `tailscale up --hostname=${shellQuote(input.workerId)} --authkey=${shellQuote(input.tailscaleAuthKey)} --accept-dns=true`,
    "",
    "# 2. Write scoped per-VM lease token readable only by grad-trainer UID 10001",
    "install -d -m 0755 /run/grad",
    `printf '%s' ${shellQuote(input.workerToken)} > /run/grad/worker.token`,
    "chown 10001:10001 /run/grad/worker.token",
    "chmod 0400 /run/grad/worker.token",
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
    "# 5. Run grad-trainer with wiped per-run ephemeral scratch",
    "cat <<'EOF' > /usr/local/bin/grad-trainer-run.sh",
    "#!/usr/bin/env bash",
    "set -euo pipefail",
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
