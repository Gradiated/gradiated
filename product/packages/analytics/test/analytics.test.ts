import { describe, expect, it, vi } from "vitest";
import { createAnalytics, groupsFor } from "../src/index.js";
import { createPostHogServer } from "../src/server.js";

describe("analytics event contract", () => {
  it("attaches both groups for workspace actions and only the organization for billing", () => {
    const capture = vi.fn();
    const analytics = createAnalytics("api", capture);
    analytics.track("api_key_created", {
      organization_id: "org",
      workspace_id: "ws",
      api_key_id: "key",
      has_expiry: false,
    });
    expect(capture).toHaveBeenLastCalledWith(
      "api_key_created",
      expect.objectContaining({
        $groups: { organization: "org", workspace: "ws" },
        source: "api",
        schema_version: 1,
      }),
    );
    analytics.track("billing_checkout_started", {
      organization_id: "other-org",
      amount_nano_usd: "50000000000",
      currency: "USD",
    });
    expect(capture).toHaveBeenLastCalledWith(
      "billing_checkout_started",
      expect.objectContaining({ $groups: { organization: "other-org" } }),
    );
    expect(groupsFor({})).toEqual({});
  });

  it("rejects unknown properties and events emitted by the wrong source", () => {
    const capture = vi.fn();
    const api = createAnalytics("api", capture);
    const payload = {
      organization_id: "org",
      workspace_id: "ws",
      api_key_id: "key",
      has_expiry: false,
      secret: "must-not-leave",
    };
    expect(api.track("api_key_created", payload)).toBe(false);
    expect(
      createAnalytics("console", capture).track("api_key_created", payload),
    ).toBe(false);
    expect(api.track("sign_in_started", { method: "google" })).toBe(false);
    expect(capture).not.toHaveBeenCalled();
  });

  it("contains transport failures", () => {
    const analytics = createAnalytics("console", () => {
      throw new Error("blocked");
    });
    expect(analytics.track("sign_in_started", { method: "google" })).toBe(
      false,
    );
  });
});

describe("server PostHog delivery", () => {
  it("does not send when unconfigured", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>();
    const analytics = createPostHogServer({ fetch });
    analytics.track("user", "user_signed_in", {
      user_id: "user",
      session_id: "session",
    });
    await analytics.flush();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("retries transient failures with the same event UUID and scoped actor", async () => {
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(new Response(null, { status: 503 }))
      .mockResolvedValueOnce(new Response(null, { status: 200 }));
    const onError = vi.fn();
    const analytics = createPostHogServer({ key: "test", fetch, onError });
    analytics.track(
      "user",
      "user_signed_up",
      { user_id: "user", organization_id: "org", workspace_id: "ws" },
      "signup-id",
    );
    await analytics.flush();
    expect(fetch).toHaveBeenCalledTimes(2);
    const payload = JSON.parse(String(fetch.mock.calls[0]![1]!.body));
    expect(payload).toMatchObject({
      distinct_id: "user",
      uuid: "signup-id",
      event: "user_signed_up",
      properties: { $groups: { organization: "org", workspace: "ws" } },
    });
    expect(fetch.mock.calls[1]![1]!.body).toBe(fetch.mock.calls[0]![1]!.body);
    expect(onError).not.toHaveBeenCalled();
  });

  it("reports permanent failure without rejecting flush", async () => {
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockRejectedValue(new Error("offline"));
    const onError = vi.fn();
    const analytics = createPostHogServer({ key: "test", fetch, onError });
    analytics.track("user", "user_signed_in", {
      user_id: "user",
      session_id: "session",
    });
    await expect(analytics.flush()).resolves.toBeUndefined();
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(onError).toHaveBeenCalledOnce();
  });

  it("sends anonymous CLI telemetry with namespaced distinct_id, no person profiles, and GeoIP disabled", async () => {
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(new Response(null, { status: 200 }));
    const analytics = createPostHogServer({ key: "test", fetch });
    const accepted = analytics.trackAnonymous(
      "550e8400-e29b-41d4-a716-446655440000",
      "cli_command",
      {
        command: "train",
        command_group: "train",
        cli_version: "0.3.0",
        os: "macos",
        arch: "aarch64",
        install_method: "homebrew",
        target_mode: "cloud",
        is_ci: false,
        is_tty: true,
        is_first_run: false,
        output_format: "human",
        duration_ms: 93_600_000,
        exit_code: 0,
        outcome: "ok",
        error_kind: null,
        recipe: "router",
        wait: true,
        has_max_cost: true,
      },
    );
    expect(accepted).toBe(true);
    await analytics.flush();

    expect(fetch).toHaveBeenCalledOnce();
    const payload = JSON.parse(String(fetch.mock.calls[0]![1]!.body));
    expect(payload).toMatchObject({
      distinct_id: "cli:550e8400-e29b-41d4-a716-446655440000",
      event: "cli_command",
      properties: {
        $process_person_profile: false,
        $ip: null,
        $geoip_disable: true,
        source: "cli",
        schema_version: 1,
        command: "train",
        duration_ms: 93_600_000,
        recipe: "router",
        wait: true,
        has_max_cost: true,
      },
    });
    expect(payload.properties.$set).toBeUndefined();
    expect(payload.properties.$groups).toBeUndefined();
  });

  it("strips unknown fields and normalizes unknown commands/enums to safe fallbacks", async () => {
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(new Response(null, { status: 200 }));
    const analytics = createPostHogServer({ key: "test", fetch });
    const accepted = analytics.trackAnonymous(
      "550e8400-e29b-41d4-a716-446655440000",
      "cli_command",
      {
        command: "datasets get secret-customer-name",
        command_group: "future-group",
        cli_version: "0.4.0",
        os: "linux",
        arch: "x86_64",
        install_method: "nix",
        target_mode: "local",
        is_ci: true,
        is_tty: false,
        is_first_run: true,
        output_format: "json",
        duration_ms: 999_999_999,
        exit_code: -15,
        outcome: "error",
        error_kind: "future_error",
        email: "must-not-leave@example.com",
      } as never,
    );
    expect(accepted).toBe(true);
    await analytics.flush();

    expect(fetch).toHaveBeenCalledOnce();
    const payload = JSON.parse(String(fetch.mock.calls[0]![1]!.body));
    expect(payload.properties).toMatchObject({
      command: "other",
      command_group: "other",
      install_method: "unknown",
      duration_ms: 604_800_000,
      exit_code: -15,
      error_kind: "other",
    });
    expect(JSON.stringify(payload)).not.toContain("secret-customer-name");
    expect(JSON.stringify(payload)).not.toContain("must-not-leave");
  });
});
