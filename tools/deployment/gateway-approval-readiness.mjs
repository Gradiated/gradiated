import { execFile, execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";

export const checkGatewayApprovalGate = (observations) => {
  if (!observations.length) throw new Error("No ready gateway pods discovered");

  for (const { pod, metrics } of observations) {
    if (!/^gradiated_gateway_cyber_access_gate_enabled 1$/m.test(metrics)) {
      throw new Error(
        `Gateway pod ${pod} does not report cyber access approval enforcement`,
      );
    }
  }
};

export const readGatewayMetrics = async (pods, read) => {
  if (!pods.length) throw new Error("No ready gateway pods discovered");

  return Promise.all(
    pods.map(async (pod) => {
      const container = pod.spec?.containers?.find(
        (entry) => entry.name === "gateway",
      );
      const port = container?.ports?.[0]?.containerPort ?? 8080;
      const path = `/api/v1/namespaces/gradiated/pods/http:${encodeURIComponent(pod.metadata.name)}:${port}/proxy/metrics`;

      return { pod: pod.metadata.name, metrics: await read(path) };
    }),
  );
};

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const kubectl = (...args) =>
    execFileSync(
      "kubectl",
      ["--request-timeout=20s", "-n", "gradiated", ...args],
      {
        encoding: "utf8",
        timeout: 25_000,
      },
    );
  const execute = promisify(execFile);
  const deadline = Date.now() + 120_000;
  let lastError;
  while (Date.now() < deadline) {
    try {
      const pods = JSON.parse(
        kubectl(
          "get",
          "pods",
          "-l",
          "app.kubernetes.io/name=gateway",
          "-o",
          "json",
        ),
      );
      const readyPods = pods.items.filter(
        (pod) =>
          !pod.metadata.deletionTimestamp &&
          pod.status?.containerStatuses?.some(
            (container) => container.name === "gateway" && container.ready,
          ),
      );
      const observations = await readGatewayMetrics(readyPods, async (path) => {
        const { stdout } = await execute(
          "kubectl",
          ["--request-timeout=20s", "-n", "gradiated", "get", "--raw", path],
          {
            encoding: "utf8",
            timeout: Math.max(1, Math.min(25_000, deadline - Date.now())),
          },
        );

        return stdout;
      });
      checkGatewayApprovalGate(observations);
      console.log(
        `Gateway approval gate verified on ${observations.length} ready pod(s)`,
      );
      process.exit(0);
    } catch (error) {
      lastError = error;
      console.error(
        error instanceof Error
          ? error.message
          : "Gateway approval gate check failed",
      );
    }
    await new Promise((resolve) => setTimeout(resolve, 5000));
  }
  throw (
    lastError ??
    new Error("Gateway approval gate did not verify within two minutes")
  );
}
