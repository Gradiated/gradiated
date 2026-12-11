import type { BootstrapProof } from "./bootstrap.js";

const TAILSCALE_VERSION = "1.82.5";

export type RunPodEntrypointInput = {
  workerId: string;
  bootstrapUrl: string;
  gradServerUrl: string;
  workerKinds: readonly string[];
  maxVmAgeSeconds: number;
  modelsMirror?: string | undefined;
};

const shellQuote = (value: string): string =>
  `'${value.replaceAll("'", "'\\''")}'`;

/**
 * Renders the bash command passed to RunPod `dockerArgs` for a grad-trainer
 * container. Uses userspace Tailscale (`--outbound-http-proxy-listen`) with
 * `HTTP_PROXY` (leaving `HTTPS_PROXY` unset) so `http://` Tailscale traffic
 * (`grad-server`, `/v1/bootstrap`, `/hf`) routes over Tailscale while `https://`
 * S3 and Hugging Face Xet CDN transfers go direct over RunPod's NIC.
 */
export const renderRunPodDockerArgs = (
  input: RunPodEntrypointInput,
): string => {
  const bootstrapUrl = input.bootstrapUrl.replace(/\/$/, "");
  const kinds = input.workerKinds.join(",");
  const maxAge = Math.max(60, Math.floor(input.maxVmAgeSeconds));

  const script = [
    "set -euo pipefail",
    "mkdir -p /tmp/ts /tmp/grad /tmp/grad-cache /tmp/grad-scratch",
    // 1. Fetch static tailscale + tailscaled binaries if not baked into the image
    `if ! [ -x /tmp/ts/tailscaled ]; then`,
    `  python3 -c "import tarfile, urllib.request; url='https://pkgs.tailscale.com/stable/tailscale_${TAILSCALE_VERSION}_amd64.tgz'; req=urllib.request.urlopen(url, timeout=60); tf=tarfile.open(fileobj=req, mode='r|gz'); [open('/tmp/ts/'+m.name.split('/')[-1],'wb').write(tf.extractfile(m).read()) for m in tf if m.isfile() and m.name.endswith(('/tailscale','/tailscaled'))]"`,
    "  chmod +x /tmp/ts/tailscale /tmp/ts/tailscaled",
    "fi",
    // 2. Start userspace tailscaled with built-in HTTP proxy on localhost:1055
    "/tmp/ts/tailscaled --tun=userspace-networking --socket=/tmp/ts/tailscaled.sock --state=mem: --outbound-http-proxy-listen=127.0.0.1:1055 >/tmp/ts/tailscaled.log 2>&1 &",
    "for _ in $(seq 1 30); do [ -S /tmp/ts/tailscaled.sock ] && break; sleep 0.5; done",
    `/tmp/ts/tailscale --socket=/tmp/ts/tailscaled.sock up --authkey="$TS_AUTH_KEY" --hostname=${shellQuote(input.workerId)} --accept-dns=true`,
    "unset TS_AUTH_KEY",
    // 3. Route http:// Tailscale traffic via tailscaled; leave HTTPS_PROXY unset for direct S3/Xet
    "export HTTP_PROXY=http://127.0.0.1:1055 http_proxy=http://127.0.0.1:1055",
    "unset HTTPS_PROXY https_proxy ALL_PROXY all_proxy",
    // 4. Redeem single-use HMAC bootstrap proof for worker lease token
    `python3 -c "import json, os, time, urllib.request; url=${JSON.stringify(`${bootstrapUrl}/v1/bootstrap`)}; body=os.environ['GRAD_BOOTSTRAP_PROOF'].encode(); last=None\nfor _ in range(30):\n try:\n  req=urllib.request.Request(url, data=body, headers={'Content-Type':'application/json'})\n  tok=json.loads(urllib.request.urlopen(req, timeout=20).read())['token']\n  open('/tmp/grad/worker.token','w').write(tok); os.chmod('/tmp/grad/worker.token',0o600); break\n except Exception as e:\n  last=e; time.sleep(2)\nelse:\n raise SystemExit(f'bootstrap failed: {last}')"`,
    "unset GRAD_BOOTSTRAP_PROOF",
    // 5. Run grad-trainer loop with per-job scratch wipe and max-age cutoff
    `CLAIM_DEADLINE=$(( $(date +%s) + ${maxAge} ))`,
    `export GRAD_SERVER_URL=${shellQuote(input.gradServerUrl)}`,
    `export GRAD_WORKER_ID=${shellQuote(input.workerId)}`,
    `export GRAD_WORKER_KINDS=${shellQuote(kinds)}`,
    "export GRAD_WORKER_TOKEN_FILE=/tmp/grad/worker.token",
    "export GRAD_RECLAIM_GRACE_SECONDS=30",
    "export GRAD_MAX_JOBS=1",
    "export GRAD_WORKDIR=/tmp/grad-scratch",
    "export HF_HOME=/tmp/grad-cache",
    "export TRITON_CACHE_DIR=/tmp/grad-cache/triton",
    "export TMPDIR=/tmp/grad-scratch",
    "export HF_XET_HIGH_PERFORMANCE=1",
    `export HF_ENDPOINT=${shellQuote(`${bootstrapUrl}/hf`)}`,
    ...(input.modelsMirror
      ? [`export GRAD_MODELS_MIRROR=${shellQuote(input.modelsMirror)}`]
      : []),
    'while [ "$(date +%s)" -lt "$CLAIM_DEADLINE" ]; do',
    "  rm -rf /tmp/grad-scratch && mkdir -p /tmp/grad-scratch",
    "  grad-trainer || true",
    "  sleep 1",
    "done",
    "echo 'RunPod worker reached max claim age; waiting for autoscaler termination'",
    "sleep 3600",
  ].join("\n");

  return `bash -lc ${shellQuote(script)}`;
};

export const buildRunPodEnv = (input: {
  leaseId: string;
  gpuMemoryGb: number;
  platform: string;
  createdAtMs: number;
  tailscaleAuthKey: string;
  bootstrapProof: BootstrapProof;
}): Array<{ key: string; value: string }> => [
  { key: "GRAD_AUTOSCALER_MANAGED", value: "true" },
  { key: "GRAD_LEASE_ID", value: input.leaseId },
  { key: "GRAD_GPU_MEMORY_GB", value: String(input.gpuMemoryGb) },
  { key: "GRAD_PLATFORM", value: input.platform },
  { key: "GRAD_CREATED_AT_MS", value: String(input.createdAtMs) },
  { key: "TS_AUTH_KEY", value: input.tailscaleAuthKey },
  {
    key: "GRAD_BOOTSTRAP_PROOF",
    value: JSON.stringify({
      worker_id: input.bootstrapProof.workerId,
      lease_id: input.bootstrapProof.leaseId,
      expires_at_ms: input.bootstrapProof.expiresAtMs,
      signature: input.bootstrapProof.signature,
    }),
  },
];
