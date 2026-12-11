import { describe, expect, it } from "vitest";

import { parseApiEnvironment } from "../src/environment.js";

const baseEnvironment = {
  BETTER_AUTH_SECRET: "local-only-not-secret-change-in-production-0001",
  BETTER_AUTH_URL: "http://localhost:3001",
  DATABASE_URL: "postgres://localhost:5432/gradiated",
  VALKEY_URL: "redis://localhost:6379",
  AUTH_EMAIL_FROM: "Gradiated <auth@example.com>",
  RESEND_API_KEY: "re_test",
};

describe("API environment", () => {
  it("treats blank provider secrets as unset", () => {
    expect(
      parseApiEnvironment({
        ...baseEnvironment,
        PANDADOC_API_KEY: "",
        SLACK_BOT_TOKEN: " ",
      }),
    ).toMatchObject({
      PANDADOC_API_KEY: undefined,
      SLACK_BOT_TOKEN: undefined,
    });
  });
  it("applies the API-only defaults", () => {
    expect(parseApiEnvironment(baseEnvironment)).toMatchObject({
      METRICS_PORT: 9_464,
      PROFILING_HOST: "0.0.0.0",
      PROFILING_PORT: 3_003,
    });
  });

  it("closes old-stack uploads unless explicitly reopened", () => {
    expect(parseApiEnvironment(baseEnvironment)).toMatchObject({
      MODEL_UPLOADS_CLOSED: true,
    });
    expect(
      parseApiEnvironment({ ...baseEnvironment, MODEL_UPLOADS_CLOSED: "" }),
    ).toMatchObject({ MODEL_UPLOADS_CLOSED: true });
    expect(
      parseApiEnvironment({
        ...baseEnvironment,
        MODEL_UPLOADS_CLOSED: "false",
      }),
    ).toMatchObject({ MODEL_UPLOADS_CLOSED: false });
    expect(() =>
      parseApiEnvironment({ ...baseEnvironment, MODEL_UPLOADS_CLOSED: "1" }),
    ).toThrow();
  });

  it("binds local private control independently of the public listener", () => {
    expect(
      parseApiEnvironment({
        ...baseEnvironment,
        HOST: "0.0.0.0",
        GPU_CONTROL_HOST: "127.0.0.1",
        GPU_CONTROL_PORT: "3005",
      }),
    ).toMatchObject({
      HOST: "0.0.0.0",
      GPU_CONTROL_HOST: "127.0.0.1",
      GPU_CONTROL_PORT: 3005,
    });
  });

  it("keeps the playground MCP proxy off private networks in production", () => {
    expect(
      parseApiEnvironment({
        ...baseEnvironment,
        MCP_PROXY_ALLOW_PRIVATE_NETWORKS: "true",
      }).MCP_PROXY_ALLOW_PRIVATE_NETWORKS,
    ).toBe(true);
    expect(() =>
      parseApiEnvironment({
        ...baseEnvironment,
        NODE_ENV: "production",
        MCP_PROXY_ALLOW_PRIVATE_NETWORKS: "true",
      }),
    ).toThrow("cannot be enabled in production");
  });

  it("serves the training listener on 3005 only with a token", () => {
    const environment = parseApiEnvironment(baseEnvironment);
    expect(environment.TRAINING_INTERNAL_PORT).toBe(3_005);
    expect(environment.TRAINING_INTERNAL_TOKEN).toBeUndefined();
    expect(() =>
      parseApiEnvironment({
        ...baseEnvironment,
        TRAINING_INTERNAL_TOKEN: "short",
      }),
    ).toThrow();
    expect(() =>
      parseApiEnvironment({
        ...baseEnvironment,
        TRAINING_INTERNAL_TOKEN_PREVIOUS: "x".repeat(32),
      }),
    ).toThrow(
      "TRAINING_INTERNAL_TOKEN_PREVIOUS needs TRAINING_INTERNAL_TOKEN.",
    );
  });

  it("requires the mapped grad service and JWT issuance before retiring static channels", () => {
    const retirement = {
      ...baseEnvironment,
      TRAINING_INTERNAL_TOKEN: "x".repeat(32),
      TRAINING_INTERNAL_STATIC_CHANNELS: "prices",
    };
    expect(() => parseApiEnvironment(retirement)).toThrow(
      "requires service:grad",
    );
    const mapped = {
      ...retirement,
      SERVICE_ACCOUNT_ISSUER: "https://issuer.example",
      SERVICE_ACCOUNT_JWKS_URL: "https://issuer.example/keys",
      OAUTH_SERVICE_CLIENTS: JSON.stringify({
        "system:serviceaccount:training:grad-server": "service:grad",
      }),
    };
    expect(() => parseApiEnvironment(mapped)).toThrow(
      "OAUTH_LEGACY_TOKEN_ISSUANCE=false",
    );
    expect(
      parseApiEnvironment({ ...mapped, OAUTH_LEGACY_TOKEN_ISSUANCE: "false" }),
    ).toMatchObject({ TRAINING_INTERNAL_STATIC_CHANNELS: "prices" });
  });

  it("keeps existing four-channel static configs bootable without service tokens", () => {
    expect(
      parseApiEnvironment({
        ...baseEnvironment,
        TRAINING_INTERNAL_TOKEN: "x".repeat(32),
        TRAINING_INTERNAL_STATIC_CHANNELS:
          "prices,billing-check,usage-events,integrations",
      }),
    ).toMatchObject({
      TRAINING_INTERNAL_STATIC_CHANNELS:
        "prices,billing-check,usage-events,integrations",
    });
  });

  it("requires a working service-token path when no static token is configured", () => {
    const serviceOnly = {
      ...baseEnvironment,
      SERVICE_ACCOUNT_ISSUER: "https://issuer.example",
      SERVICE_ACCOUNT_JWKS_URL: "https://issuer.example/keys",
      OAUTH_SERVICE_CLIENTS: JSON.stringify({
        "system:serviceaccount:training:grad-server": "service:grad",
      }),
    };

    expect(() => parseApiEnvironment(serviceOnly)).toThrow(
      "OAUTH_LEGACY_TOKEN_ISSUANCE=false",
    );
    expect(() =>
      parseApiEnvironment({
        ...serviceOnly,
        OAUTH_LEGACY_TOKEN_ISSUANCE: "false",
        OAUTH_SERVICE_CLIENTS: JSON.stringify({
          "system:serviceaccount:training:other": "service:other",
        }),
      }),
    ).toThrow("requires service:grad");
    const configured = parseApiEnvironment({
      ...serviceOnly,
      OAUTH_LEGACY_TOKEN_ISSUANCE: "false",
    });
    expect(configured.TRAINING_INTERNAL_TOKEN).toBeUndefined();
  });

  it("rejects a profiling token shorter than 32 characters", () => {
    expect(() =>
      parseApiEnvironment({
        ...baseEnvironment,
        PROFILING_INGEST_TOKEN: "short",
      }),
    ).toThrow();
  });

  it("sends email through Resend outside test mode", () => {
    expect(parseApiEnvironment(baseEnvironment).authEmail).toEqual({
      kind: "resend",
      from: "Gradiated <auth@example.com>",
      apiKey: "re_test",
    });
  });

  it.each(["AUTH_EMAIL_FROM", "RESEND_API_KEY"] as const)(
    "requires %s outside test mode",
    (name) => {
      const { [name]: _omitted, ...environment } = baseEnvironment;

      expect(() => parseApiEnvironment(environment)).toThrow(
        "AUTH_EMAIL_FROM and RESEND_API_KEY are required when AUTH_TEST_MODE is disabled.",
      );
    },
  );

  it("captures email in test mode", () => {
    const environment = parseApiEnvironment({
      BETTER_AUTH_SECRET: baseEnvironment.BETTER_AUTH_SECRET,
      BETTER_AUTH_URL: baseEnvironment.BETTER_AUTH_URL,
      DATABASE_URL: baseEnvironment.DATABASE_URL,
      VALKEY_URL: baseEnvironment.VALKEY_URL,
      AUTH_TEST_MODE: "true",
    });

    expect(environment.authEmail).toEqual({ kind: "test" });
  });
});
