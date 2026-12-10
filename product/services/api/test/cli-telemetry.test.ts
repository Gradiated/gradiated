import { createPostHogServer } from "@gradiated/analytics/server";
import { describe, expect, it, vi } from "vitest";

import { createApiAnalytics } from "../src/analytics.js";
import { createTestApp, postJson } from "./support.js";

const validPayload = {
  install_id: "550e8400-e29b-41d4-a716-446655440000",
  event_id: "9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d",
  event: "cli_command" as const,
  properties: {
    command: "local up",
    command_group: "local" as const,
    cli_version: "0.3.0",
    os: "macos" as const,
    arch: "aarch64" as const,
    install_method: "homebrew" as const,
    target_mode: "local" as const,
    is_ci: false,
    is_tty: true,
    is_first_run: true,
    output_format: "human" as const,
    duration_ms: 812,
    exit_code: 0,
    outcome: "ok" as const,
    error_kind: null,
    local_detach: true,
    local_build: false,
  },
};

describe("CLI telemetry route", () => {
  it("accepts anonymous CLI command telemetry without auth and forwards namespaced without person profiles or IP", async () => {
    const events: Record<string, unknown>[] = [];
    const fetch = vi.fn<typeof globalThis.fetch>(async (_input, init) => {
      events.push(JSON.parse(String(init?.body)));
      return new Response(null, { status: 200 });
    });
    const client = createPostHogServer({ key: "test", fetch });
    const analytics = createApiAnalytics(
      client,
      async () => undefined,
      vi.fn(),
    );
    const app = createTestApp({ analytics });

    const response = await postJson(
      app,
      "/api/v1/cli/telemetry",
      validPayload,
      {
        "X-Forwarded-For": "203.0.113.42",
      },
    );

    expect(response.status).toBe(202);
    await expect(response.json()).resolves.toEqual({ status: "accepted" });

    await analytics.flush();
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      distinct_id: `cli:${validPayload.install_id}`,
      event: "cli_command",
      properties: {
        $process_person_profile: false,
        $ip: null,
        $geoip_disable: true,
        source: "cli",
        schema_version: 1,
        command: "local up",
        command_group: "local",
        is_first_run: true,
        local_detach: true,
        local_build: false,
      },
    });
    expect(JSON.stringify(events)).not.toContain("203.0.113.42");
    expect(
      (events[0] as { properties: Record<string, unknown> }).properties.$set,
    ).toBeUndefined();
    expect(
      (events[0] as { properties: Record<string, unknown> }).properties.$groups,
    ).toBeUndefined();
  });

  it("strips extra fields and normalizes unknown command names instead of forwarding arbitrary text", async () => {
    const events: Record<string, unknown>[] = [];
    const fetch = vi.fn<typeof globalThis.fetch>(async (_input, init) => {
      events.push(JSON.parse(String(init?.body)));
      return new Response(null, { status: 200 });
    });
    const client = createPostHogServer({ key: "test", fetch });
    const analytics = createApiAnalytics(
      client,
      async () => undefined,
      vi.fn(),
    );
    const app = createTestApp({ analytics });

    const response = await postJson(app, "/api/v1/cli/telemetry", {
      ...validPayload,
      properties: {
        ...validPayload.properties,
        command: "datasets get secret-customer-dataset",
        argv: ["grad", "train", "--dataset", "secret"],
      },
    });

    expect(response.status).toBe(202);
    await analytics.flush();
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      properties: { command: "other" },
    });
    expect(JSON.stringify(events)).not.toContain("secret-customer-dataset");
    expect(JSON.stringify(events)).not.toContain("argv");
  });

  it("accepts telemetry cleanly even when analytics is not configured", async () => {
    const app = createTestApp();
    const response = await postJson(app, "/api/v1/cli/telemetry", validPayload);
    expect(response.status).toBe(202);
    await expect(response.json()).resolves.toEqual({ status: "accepted" });
  });

  it("rejects non-UUID install_id and invalid event names", async () => {
    const app = createTestApp();

    const withBadInstallId = await postJson(app, "/api/v1/cli/telemetry", {
      ...validPayload,
      install_id: "not-a-uuid",
    });
    expect(withBadInstallId.status).toBe(422);

    const withBadEvent = await postJson(app, "/api/v1/cli/telemetry", {
      ...validPayload,
      event: "user_signed_up",
    });
    expect(withBadEvent.status).toBe(422);
  });

  it("isolates telemetry rate limiting from the shared management API quota", async () => {
    const app = createTestApp();
    const headers = { "X-Forwarded-For": "198.51.100.7" };

    for (let i = 0; i < 120; i++) {
      const res = await postJson(
        app,
        "/api/v1/cli/telemetry",
        validPayload,
        headers,
      );
      expect(res.status).toBe(202);
    }

    const limited = await postJson(
      app,
      "/api/v1/cli/telemetry",
      validPayload,
      headers,
    );
    expect(limited.status).toBe(429);

    // Management routes for the same IP are unaffected by exhausted telemetry quota.
    const mgmt = await app.request("/api/v1/models", { headers });
    expect(mgmt.status).not.toBe(429);
    expect(mgmt.headers.get("RateLimit-Remaining")).toBe("299");
  });

  it("derives a stable, namespaced PostHog UUID when event_id is retried", async () => {
    const events: Array<{ uuid: string }> = [];
    const fetch = vi.fn<typeof globalThis.fetch>(async (_input, init) => {
      events.push(JSON.parse(String(init?.body)));
      return new Response(null, { status: 200 });
    });
    const client = createPostHogServer({ key: "test", fetch });
    const analytics = createApiAnalytics(
      client,
      async () => undefined,
      vi.fn(),
    );
    const app = createTestApp({ analytics });

    expect(
      (await postJson(app, "/api/v1/cli/telemetry", validPayload)).status,
    ).toBe(202);
    expect(
      (await postJson(app, "/api/v1/cli/telemetry", validPayload)).status,
    ).toBe(202);
    await analytics.flush();

    expect(events).toHaveLength(2);
    expect(events[0]!.uuid).toBe(events[1]!.uuid);
    expect(events[0]!.uuid).not.toBe(validPayload.event_id);
  });
});
