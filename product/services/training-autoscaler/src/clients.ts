export type DemandSnapshot = {
  queued: number;
  open: number;
  // Map of worker_id -> active phase ("idle", "running", "setup", etc.) when
  // per-worker labels are exported; empty when only aggregate gauges exist.
  workerPhases: Map<string, string>;
  // Active leased worker_ids from grad-server (/internal/v1/workers/active),
  // enabling exact per-worker idle scale-down when Prometheus only has aggregate gauges.
  activeWorkerIds?: ReadonlySet<string> | undefined;
  // Aggregate counts from grad_worker_phase{phase!="idle"} and grad_workers_online.
  busyWorkers?: number;
  onlineWorkers?: number;
};

export interface PrometheusClient {
  queryDemand(): Promise<DemandSnapshot>;
}

export interface GradInternalClient {
  mintWorkerToken(input: {
    hostId: string;
    leaseId: string;
    kinds: readonly string[];
    gpuMemoryGb: number;
    expiresAt: string;
  }): Promise<{ token: string }>;
  revokeWorkerToken(leaseId: string): Promise<void>;
  listActiveWorkerIds?: () => Promise<string[] | undefined>;
}

export interface TailscaleClient {
  mintEphemeralAuthKey(tags: readonly string[]): Promise<string>;
}

type PromVectorSample = {
  metric: Record<string, string>;
  value: [number, string];
};

type PromQueryResponse = {
  status: string;
  data?: {
    resultType?: string;
    result?: PromVectorSample[];
  };
};

const promQuery = async (
  fetchFn: typeof fetch,
  baseUrl: string,
  query: string,
): Promise<PromVectorSample[]> => {
  const url = `${baseUrl.replace(/\/$/, "")}/api/v1/query?query=${encodeURIComponent(query)}`;
  const res = await fetchFn(url, { signal: AbortSignal.timeout(10_000) });
  if (!res.ok) {
    throw new Error(`Prometheus query failed (${res.status}) for ${query}`);
  }
  const body = (await res.json()) as PromQueryResponse;
  if (body.status !== "success" || !body.data?.result) {
    throw new Error(
      `Prometheus query returned unexpected status: ${body.status}`,
    );
  }
  return body.data.result;
};

const parseScalar = (samples: PromVectorSample[]): number => {
  if (samples.length === 0) return 0;
  const value = Number(samples[0]?.value?.[1]);
  return Number.isFinite(value) && value >= 0 ? value : 0;
};

export const createPrometheusClient = (options: {
  baseUrl: string;
  namespace?: string;
  service?: string;
  kindsRegex?: string;
  fetchImpl?: typeof fetch;
}): PrometheusClient => {
  const fetchFn = options.fetchImpl ?? fetch;
  const ns = options.namespace ?? "training";
  const svc = options.service ?? "grad-server-api";
  const kinds = options.kindsRegex ?? "train|trainer";

  return {
    async queryDemand() {
      // Require grad-server-api scrape targets to be up; if no samples exist,
      // Prometheus or grad-server is unreachable and we must not scale down blind.
      const upSamples = await promQuery(
        fetchFn,
        options.baseUrl,
        `max(up{namespace="${ns}", service="${svc}"})`,
      );
      if (upSamples.length === 0 || parseScalar(upSamples) < 1) {
        throw new Error(
          `Prometheus reports no healthy ${ns}/${svc} scrape targets`,
        );
      }

      const [
        queuedSamples,
        openSamples,
        overLimitSamples,
        unfitSamples,
        phaseSamples,
        busySamples,
        onlineSamples,
      ] = await Promise.all([
        promQuery(
          fetchFn,
          options.baseUrl,
          `max(sum by (pod) (grad_jobs{namespace="${ns}", service="${svc}", kind=~"${kinds}", status="queued"}))`,
        ),
        promQuery(
          fetchFn,
          options.baseUrl,
          `max(sum by (pod) (grad_jobs_open{namespace="${ns}", service="${svc}", kind=~"${kinds}"}))`,
        ),
        promQuery(
          fetchFn,
          options.baseUrl,
          `max(sum by (pod) (grad_jobs_over_workspace_limit{namespace="${ns}", service="${svc}", kind=~"${kinds}"}))`,
        ).catch(() => []),
        promQuery(
          fetchFn,
          options.baseUrl,
          `max(sum by (pod) (grad_jobs_unfit{namespace="${ns}", service="${svc}", kind=~"${kinds}"}))`,
        ).catch(() => []),
        promQuery(
          fetchFn,
          options.baseUrl,
          `max by (worker_id, phase) (grad_worker_phase{namespace="${ns}", service="${svc}", kind=~"${kinds}"})`,
        ),
        promQuery(
          fetchFn,
          options.baseUrl,
          `max(sum by (pod) (grad_worker_phase{namespace="${ns}", service="${svc}", kind=~"${kinds}", phase!="idle"}))`,
        ),
        promQuery(
          fetchFn,
          options.baseUrl,
          `max(grad_workers_online{namespace="${ns}", service="${svc}", kind=~"${kinds}"})`,
        ),
      ]);

      const workerPhases = new Map<string, string>();
      for (const sample of phaseSamples) {
        const value = Number(sample.value?.[1]);
        const workerId = sample.metric.worker_id;
        const phase = sample.metric.phase;
        if (workerId && phase && Number.isFinite(value) && value > 0) {
          // Prefer non-idle phase if two pods briefly report different phases.
          const existing = workerPhases.get(workerId);
          if (!existing || existing === "idle") {
            workerPhases.set(workerId, phase);
          }
        }
      }

      const rawQueued = Math.round(parseScalar(queuedSamples));
      const rawOpen = Math.round(parseScalar(openSamples));
      const unclaimable =
        Math.round(parseScalar(overLimitSamples)) +
        Math.round(parseScalar(unfitSamples));

      return {
        queued: Math.max(0, rawQueued - unclaimable),
        open: Math.max(0, rawOpen - unclaimable),
        workerPhases,
        busyWorkers: Math.round(parseScalar(busySamples)),
        onlineWorkers: Math.round(parseScalar(onlineSamples)),
      };
    },
  };
};

export const createGradInternalClient = (options: {
  baseUrl: string;
  orchestratorKey: () => Promise<string>;
  fetchImpl?: typeof fetch;
}): GradInternalClient => {
  const fetchFn = options.fetchImpl ?? fetch;
  const base = options.baseUrl.replace(/\/$/, "");

  return {
    async mintWorkerToken(input) {
      const key = await options.orchestratorKey();
      const res = await fetchFn(`${base}/internal/v1/worker-tokens`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${key}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          host_id: input.hostId,
          lease_id: input.leaseId,
          kinds: input.kinds,
          gpu_memory_gb: input.gpuMemoryGb,
          expires_at: input.expiresAt,
        }),
        signal: AbortSignal.timeout(15_000),
      });
      const text = await res.text();
      if (!res.ok) {
        throw new Error(
          `grad mint worker token failed (${res.status}): ${text.slice(0, 300)}`,
        );
      }
      const data = JSON.parse(text) as { token?: string };
      if (!data.token) {
        throw new Error("grad mint worker token response missing token");
      }
      return { token: data.token };
    },

    async revokeWorkerToken(leaseId) {
      const key = await options.orchestratorKey();
      const res = await fetchFn(
        `${base}/internal/v1/worker-tokens/${encodeURIComponent(leaseId)}`,
        {
          method: "DELETE",
          headers: { Authorization: `Bearer ${key}` },
          signal: AbortSignal.timeout(15_000),
        },
      );
      if (res.status === 404) return;
      if (!res.ok) {
        const text = await res.text();
        throw new Error(
          `grad revoke worker token ${leaseId} failed (${res.status}): ${text.slice(0, 300)}`,
        );
      }
    },

    async listActiveWorkerIds() {
      const key = await options.orchestratorKey();
      const res = await fetchFn(`${base}/internal/v1/workers/active`, {
        method: "GET",
        headers: { Authorization: `Bearer ${key}` },
        signal: AbortSignal.timeout(10_000),
      });
      if (res.status === 404) return undefined;
      if (!res.ok) {
        const text = await res.text();
        throw new Error(
          `grad list active workers failed (${res.status}): ${text.slice(0, 300)}`,
        );
      }
      const data = (await res.json()) as { worker_ids?: unknown };
      if (!Array.isArray(data.worker_ids)) return undefined;
      return data.worker_ids.filter(
        (id): id is string => typeof id === "string",
      );
    },
  };
};

export const createTailscaleClient = (options: {
  oauthCredentials: () => Promise<{ clientId: string; clientSecret: string }>;
  fetchImpl?: typeof fetch;
}): TailscaleClient => {
  const fetchFn = options.fetchImpl ?? fetch;

  return {
    async mintEphemeralAuthKey(tags) {
      const { clientId, clientSecret } = await options.oauthCredentials();
      const tokenRes = await fetchFn(
        "https://api.tailscale.com/api/v2/oauth/token",
        {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({
            grant_type: "client_credentials",
            client_id: clientId,
            client_secret: clientSecret,
          }),
          signal: AbortSignal.timeout(15_000),
        },
      );
      const tokenText = await tokenRes.text();
      if (!tokenRes.ok) {
        throw new Error(
          `Tailscale OAuth token failed (${tokenRes.status}): ${tokenText.slice(0, 300)}`,
        );
      }
      const { access_token: accessToken } = JSON.parse(tokenText) as {
        access_token: string;
      };

      const keyRes = await fetchFn(
        "https://api.tailscale.com/api/v2/tailnet/-/keys",
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${accessToken}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            capabilities: {
              devices: {
                create: {
                  reusable: false,
                  ephemeral: true,
                  preauthorized: true,
                  tags: [...tags],
                },
              },
            },
            expirySeconds: 1800,
            description: "grad-training-autoscaler burst worker",
          }),
          signal: AbortSignal.timeout(15_000),
        },
      );
      const keyText = await keyRes.text();
      if (!keyRes.ok) {
        throw new Error(
          `Tailscale mint auth key failed (${keyRes.status}): ${keyText.slice(0, 300)}`,
        );
      }
      const data = JSON.parse(keyText) as { key?: string };
      if (!data.key) {
        throw new Error("Tailscale mint auth key response missing key");
      }
      return data.key;
    },
  };
};
