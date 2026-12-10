import assert from "node:assert/strict";
import test from "node:test";

import {
  checkGatewayApprovalGate,
  readGatewayMetrics,
} from "./gateway-approval-readiness.mjs";

test("passes when every ready gateway pod reports cyber access gate enabled", () => {
  assert.doesNotThrow(() =>
    checkGatewayApprovalGate([
      {
        pod: "gateway-abc",
        metrics: "# TYPE gradiated_gateway_cyber_access_gate_enabled gauge\ngradiated_gateway_cyber_access_gate_enabled 1\n",
      },
      {
        pod: "gateway-def",
        metrics: "gradiated_gateway_cyber_access_gate_enabled 1\n",
      },
    ]),
  );
});

test("fails when no ready pods exist or any pod runs a pre-approval image", () => {
  assert.throws(
    () => checkGatewayApprovalGate([]),
    /No ready gateway pods discovered/,
  );
  assert.throws(
    () =>
      checkGatewayApprovalGate([
        {
          pod: "gateway-new",
          metrics: "gradiated_gateway_cyber_access_gate_enabled 1\n",
        },
        {
          pod: "gateway-pinned-old",
          metrics: "gradiated_gateway_dependency_ready{dependency=\"valkey\"} 1\n",
        },
      ]),
    /gateway-pinned-old/,
  );
});

test("reads /metrics from each gateway pod container port", async () => {
  const paths = [];
  const observations = await readGatewayMetrics(
    [
      {
        metadata: { name: "gateway-1" },
        spec: { containers: [{ name: "gateway", ports: [{ containerPort: 9090 }] }] },
      },
      { metadata: { name: "gateway-2" }, spec: { containers: [] } },
    ],
    async (path) => {
      paths.push(path);
      return "gradiated_gateway_cyber_access_gate_enabled 1\n";
    },
  );

  assert.deepEqual(paths, [
    "/api/v1/namespaces/gradiated/pods/http:gateway-1:9090/proxy/metrics",
    "/api/v1/namespaces/gradiated/pods/http:gateway-2:8080/proxy/metrics",
  ]);
  assert.equal(observations.length, 2);
});
