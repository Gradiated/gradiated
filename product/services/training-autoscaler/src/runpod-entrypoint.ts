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
 * container.
 *
 * - Runs non-login `bash -c` so the image's `PATH` (`/opt/venv/bin`) stays intact.
 * - Starts userspace `tailscaled` with `--outbound-http-proxy-listen=127.0.0.1:1055`.
 * - Resolves `*.ts.net` peers via `tailscale ip -4` (MagicDNS is disabled
 *   tailnet-wide) and rewrites only the hostname in bootstrap / grad URLs.
 * - Sets `HTTP_PROXY=http://127.0.0.1:1055` while unsetting `HTTPS_PROXY`, so
 *   `http://` Tailscale traffic routes over WireGuard while `https://` S3 and
 *   Hugging Face Xet CDN transfers go direct over RunPod's NIC.
 */
export const renderRunPodDockerArgs = (
  input: RunPodEntrypointInput,
): string => {
  const bootstrapUrl = input.bootstrapUrl.replace(/\/$/, "");
  const kinds = input.workerKinds.join(",");
  const maxAge = Math.max(60, Math.floor(input.maxVmAgeSeconds));

  const fetchTailscalePy = [
    "import tarfile, urllib.request",
    `url = 'https://pkgs.tailscale.com/stable/tailscale_${TAILSCALE_VERSION}_amd64.tgz'`,
    "with urllib.request.urlopen(url, timeout=60) as resp:",
    "  with tarfile.open(fileobj=resp, mode='r|gz') as tf:",
    "    for m in tf:",
    "      if m.isfile() and m.name.endswith(('/tailscale', '/tailscaled')):",
    "        with open('/tmp/ts/' + m.name.split('/')[-1], 'wb') as out:",
    "          out.write(tf.extractfile(m).read())",
  ].join("\n");

  const rewriteHostPy = [
    "import sys, urllib.parse",
    "u = urllib.parse.urlsplit(sys.argv[1])",
    "ip = sys.argv[2]",
    "netloc = f'{ip}:{u.port}' if u.port else ip",
    "print(urllib.parse.urlunsplit((u.scheme, netloc, u.path, u.query, u.fragment)))",
  ].join("\n");

  const bootstrapRedeemPy = [
    "import json, os, sys, time, urllib.request",
    "url = sys.argv[1]",
    "body = os.environ['GRAD_BOOTSTRAP_PROOF'].encode()",
    "last = None",
    "for _ in range(30):",
    "  try:",
    "    req = urllib.request.Request(url, data=body, headers={'Content-Type': 'application/json'})",
    "    with urllib.request.urlopen(req, timeout=20) as resp:",
    "      tok = json.loads(resp.read())['token']",
    "    with open('/tmp/grad/worker.token', 'w') as f:",
    "      f.write(tok)",
    "    os.chmod('/tmp/grad/worker.token', 0o600)",
    "    break",
    "  except Exception as e:",
    "    last = e",
    "    time.sleep(2)",
    "else:",
    "  raise SystemExit(f'bootstrap failed: {last}')",
  ].join("\n");

  const script = [
    "set -euo pipefail",
    "mkdir -p /tmp/ts /tmp/grad /tmp/grad-cache /tmp/grad-scratch",
    // 1. Verify grad-trainer is available on PATH before doing any work
    "command -v grad-trainer >/dev/null 2>&1 || { echo 'grad-trainer not found on PATH' >&2; exit 1; }",
    // 2. Fetch static tailscale + tailscaled binaries if not already present
    "if ! [ -x /tmp/ts/tailscaled ]; then",
    `  python3 -c ${shellQuote(fetchTailscalePy)}`,
    "  chmod +x /tmp/ts/tailscale /tmp/ts/tailscaled",
    "fi",
    // 3. Start userspace tailscaled with persisted state under /tmp/ts and HTTP proxy on 127.0.0.1:1055
    "/tmp/ts/tailscaled --tun=userspace-networking --socket=/tmp/ts/tailscaled.sock --state=/tmp/ts/tailscaled.state --outbound-http-proxy-listen=127.0.0.1:1055 >/tmp/ts/tailscaled.log 2>&1 &",
    "for _ in $(seq 1 30); do [ -S /tmp/ts/tailscaled.sock ] && break; sleep 0.5; done",
    `if ! /tmp/ts/tailscale --socket=/tmp/ts/tailscaled.sock status >/dev/null 2>&1; then`,
    `  /tmp/ts/tailscale --socket=/tmp/ts/tailscaled.sock up --authkey="$TS_AUTH_KEY" --hostname=${shellQuote(input.workerId)} --accept-dns=false`,
    "fi",
    "unset TS_AUTH_KEY",
    // 4. Resolve *.ts.net peer IPs via tailscale ip -4 (MagicDNS is disabled tailnet-wide)
    "resolve_ts_url() {",
    '  local raw="$1"',
    '  local host=$(python3 -c "import sys, urllib.parse; print(urllib.parse.urlsplit(sys.argv[1]).hostname or \'\')" "$raw")',
    '  if [[ "$host" == *.ts.net ]]; then',
    '    local peer="${host%%.*}"',
    '    local ip=""',
    "    for _ in $(seq 1 30); do",
    '      ip=$(/tmp/ts/tailscale --socket=/tmp/ts/tailscaled.sock ip -4 "$peer" 2>/dev/null | head -n1 || true)',
    '      [ -n "$ip" ] && break',
    "      sleep 1",
    "    done",
    '    if [ -z "$ip" ]; then echo "failed to resolve tailscale peer $peer" >&2; return 1; fi',
    `    python3 -c ${shellQuote(rewriteHostPy)} "$raw" "$ip"`,
    "  else",
    '    printf "%s" "$raw"',
    "  fi",
    "}",
    `BOOTSTRAP_URL=$(resolve_ts_url ${shellQuote(bootstrapUrl)})`,
    `SERVER_URL=$(resolve_ts_url ${shellQuote(input.gradServerUrl)})`,
    // 5. Route http:// Tailscale traffic via tailscaled; leave HTTPS_PROXY unset for direct S3/Xet
    "export HTTP_PROXY=http://127.0.0.1:1055 http_proxy=http://127.0.0.1:1055",
    "unset HTTPS_PROXY https_proxy ALL_PROXY all_proxy",
    // 6. Redeem single-use HMAC bootstrap proof if token not already saved
    "if ! [ -s /tmp/grad/worker.token ]; then",
    `  python3 -c ${shellQuote(bootstrapRedeemPy)} "\${BOOTSTRAP_URL}/v1/bootstrap"`,
    "fi",
    "unset GRAD_BOOTSTRAP_PROOF",
    // 7. Run grad-trainer loop with per-job scratch wipe and max-age cutoff
    `CLAIM_DEADLINE=$(( $(date +%s) + ${maxAge} ))`,
    'export GRAD_SERVER_URL="$SERVER_URL"',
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
    'export HF_ENDPOINT="${BOOTSTRAP_URL}/hf"',
    ...(input.modelsMirror
      ? [`export GRAD_MODELS_MIRROR=${shellQuote(input.modelsMirror)}`]
      : []),
    'while [ "$(date +%s)" -lt "$CLAIM_DEADLINE" ]; do',
    "  rm -rf /tmp/grad-scratch && mkdir -p /tmp/grad-scratch",
    "  grad-trainer || true",
    "  rm -rf /tmp/grad-scratch",
    "  sleep 1",
    "done",
    "rm -rf /tmp/grad-scratch",
    "echo 'RunPod worker reached max claim age; waiting for autoscaler termination'",
    "sleep 3600",
  ].join("\n");

  return `bash -c ${shellQuote(script)}`;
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
