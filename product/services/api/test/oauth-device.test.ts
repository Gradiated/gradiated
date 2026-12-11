import { ControlServiceError } from "@gradiated/control";
import { describe, expect, it, vi } from "vitest";

import {
  anonymous,
  authenticated,
  createTestApp,
  expectProblem,
  now,
  organizationId,
  postJson,
  unauthenticatedProblem,
  user,
  validationProblem,
  workspaceId,
} from "./support.js";

describe("GET /api/v1/me/oauth-device", () => {
  it("requires a signed-in user", async () => {
    const app = createTestApp({ auth: anonymous });
    const response = await app.request(
      "/api/v1/me/oauth-device?user_code=BCDF-GHJK",
    );

    await expectProblem(response, unauthenticatedProblem);
  });

  it("returns pending device metadata without leaking device_code", async () => {
    const expiresAt = new Date(now.getTime() + 600_000);
    const lookupPendingDeviceCode = vi.fn(async () => ({
      clientId: "grad-cli",
      clientName: "grad CLI",
      scopes: ["training", "offline_access"],
      resources: ["https://api.gradiated.com"],
      expiresAt,
    }));
    const app = createTestApp({
      auth: authenticated,
      services: { oauthDevice: { lookupPendingDeviceCode } },
    });

    const response = await app.request(
      "/api/v1/me/oauth-device?user_code=BCDF-GHJK",
    );

    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(lookupPendingDeviceCode).toHaveBeenCalledWith("BCDF-GHJK");
    await expect(response.json()).resolves.toEqual({
      client_id: "grad-cli",
      client_name: "grad CLI",
      scopes: ["training", "offline_access"],
      resources: ["https://api.gradiated.com"],
      expires_at: expiresAt.toISOString(),
    });
  });

  it("returns 404 when the device code is unknown or expired", async () => {
    const app = createTestApp({
      auth: authenticated,
      services: {
        oauthDevice: { lookupPendingDeviceCode: async () => undefined },
      },
    });

    const response = await app.request(
      "/api/v1/me/oauth-device?user_code=BCDF-GHJK",
    );

    await expectProblem(response, {
      status: 404,
      code: "not_found",
      type: "not-found",
    });
  });
});

describe("POST /api/v1/me/oauth-device", () => {
  it("requires workspace_id when accept is true", async () => {
    const app = createTestApp({ auth: authenticated });
    const response = await postJson(app, "/api/v1/me/oauth-device", {
      user_code: "BCDF-GHJK",
      accept: true,
    });

    await expectProblem(response, validationProblem);
  });

  it("verifies workspace training access before approving and records cli_login for grad-cli", async () => {
    const describeTrainingMember = vi.fn(async () => ({
      organizationId,
      workspaceId,
      role: "admin" as const,
    }));
    const decideDeviceCode = vi.fn(async () => ({
      status: "approved" as const,
      clientId: "grad-cli",
    }));
    const recordAction = vi.fn(async () => undefined);
    const app = createTestApp({
      auth: authenticated,
      services: {
        workspaces: { describeTrainingMember },
        oauthDevice: { decideDeviceCode },
        organizations: { recordAction },
      },
    });

    const response = await postJson(app, "/api/v1/me/oauth-device", {
      user_code: "BCDF-GHJK",
      accept: true,
      workspace_id: workspaceId,
    });

    expect(response.status).toBe(200);
    expect(describeTrainingMember).toHaveBeenCalledWith(user.id, workspaceId);
    expect(decideDeviceCode).toHaveBeenCalledWith({
      userCode: "BCDF-GHJK",
      accept: true,
      userId: user.id,
      workspaceId,
    });
    expect(recordAction).toHaveBeenCalledWith(organizationId, "cli_login");
    await expect(response.json()).resolves.toEqual({ status: "approved" });
  });

  it("does not record cli_login for non-grad device clients", async () => {
    const describeTrainingMember = vi.fn(async () => ({
      organizationId,
      workspaceId,
      role: "admin" as const,
    }));
    const decideDeviceCode = vi.fn(async () => ({
      status: "approved" as const,
      clientId: "other-client",
    }));
    const recordAction = vi.fn(async () => undefined);
    const app = createTestApp({
      auth: authenticated,
      services: {
        workspaces: { describeTrainingMember },
        oauthDevice: { decideDeviceCode },
        organizations: { recordAction },
      },
    });

    const response = await postJson(app, "/api/v1/me/oauth-device", {
      user_code: "BCDF-GHJK",
      accept: true,
      workspace_id: workspaceId,
    });

    expect(response.status).toBe(200);
    expect(recordAction).not.toHaveBeenCalled();
  });

  it("still returns 200 when recording cli_login fails after approval", async () => {
    const describeTrainingMember = vi.fn(async () => ({
      organizationId,
      workspaceId,
      role: "admin" as const,
    }));
    const decideDeviceCode = vi.fn(async () => ({
      status: "approved" as const,
      clientId: "grad-cli",
    }));
    const recordAction = vi.fn(async () => {
      throw new Error("db blip");
    });
    const app = createTestApp({
      auth: authenticated,
      services: {
        workspaces: { describeTrainingMember },
        oauthDevice: { decideDeviceCode },
        organizations: { recordAction },
      },
    });

    const response = await postJson(app, "/api/v1/me/oauth-device", {
      user_code: "BCDF-GHJK",
      accept: true,
      workspace_id: workspaceId,
    });

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ status: "approved" });
  });

  it("denies without requiring workspace_id", async () => {
    const decideDeviceCode = vi.fn(async () => ({
      status: "denied" as const,
    }));
    const app = createTestApp({
      auth: authenticated,
      services: { oauthDevice: { decideDeviceCode } },
    });

    const response = await postJson(app, "/api/v1/me/oauth-device", {
      user_code: "BCDF-GHJK",
      accept: false,
    });

    expect(response.status).toBe(200);
    expect(decideDeviceCode).toHaveBeenCalledWith({
      userCode: "BCDF-GHJK",
      accept: false,
      userId: user.id,
    });
    await expect(response.json()).resolves.toEqual({ status: "denied" });
  });

  it("returns 409 when a device code was already resolved", async () => {
    const app = createTestApp({
      auth: authenticated,
      services: {
        oauthDevice: {
          decideDeviceCode: async () => {
            throw new ControlServiceError(
              "conflict",
              "This device authorization code has already been used.",
            );
          },
        },
      },
    });

    const response = await postJson(app, "/api/v1/me/oauth-device", {
      user_code: "BCDF-GHJK",
      accept: false,
    });

    await expectProblem(response, {
      status: 409,
      code: "conflict",
      type: "conflict",
    });
  });
});
