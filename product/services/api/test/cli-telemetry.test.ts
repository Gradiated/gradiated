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
    local_dev_models: true,
    local_gpu: false,
  },
};

describe("CLI telemetry route", () => {
  it("accepts anonymous CLI command telemetry without auth and forwards without person profiles or IP", async () => {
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
      distinct_id: validPayload.install_id,
      uuid: validPayload.event_id,
      event: "cli_command",
      properties: {
        $process_person_profile: false,
        $ip: null,
        source: "cli",
        schema_version: 1,
        command: "local up",
        command_group: "local",
        is_first_run: true,
        local_dev_models: true,
        local_gpu: false,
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

  it("accepts telemetry cleanly even when analytics is not configured", async () => {
    const app = createTestApp();
    const response = await postJson(app, "/api/v1/cli/telemetry", validPayload);
    expect(response.status).toBe(202);
    await expect(response.json()).resolves.toEqual({ status: "accepted" });
  });

  it("rejects payloads with unexpected fields or non-UUID install_id", async () => {
    const app = createTestApp();

    const withExtraField = await postJson(app, "/api/v1/cli/telemetry", {
      ...validPayload,
      properties: {
        ...validPayload.properties,
        argv: ["grad", "train", "--dataset", "secret"],
      },
    });
    expect(withExtraField.status).toBe(422);

    const withBadInstallId = await postJson(app, "/api/v1/cli/telemetry", {
      ...validPayload,
      install_id: "not-a-uuid",
    });
    expect(withBadInstallId.status).toBe(422);

    const withBadCommand = await postJson(app, "/api/v1/cli/telemetry", {
      ...validPayload,
      properties: {
        ...validPayload.properties,
        command: "train --dataset /secret/path",
      },
    });
    expect(withBadCommand.status).toBe(422);
  });
});
