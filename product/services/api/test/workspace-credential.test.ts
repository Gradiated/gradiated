import { ControlServiceError } from "@gradiated/control";
import { describe, expect, it, vi } from "vitest";

import type { AccessTokenOwner } from "@gradiated/control";

import {
  AccessTokenKeysUnavailable,
  type AccessTokenClaims,
} from "../src/auth/credentials.js";
import {
  anonymous,
  apiKeyId,
  apiKeySecret,
  authenticated,
  createTestApp,
  organizationId,
  user,
  workspaceId,
} from "./support.js";

const otherWorkspaceId = "0198ae5a-2529-7c1a-801b-dc9d5f876a95";
const mcpAudience = "https://mcp.gradiated.com/mcp";
const accessToken = `grada_${"a".repeat(20)}.${"b".repeat(20)}.${"c".repeat(20)}`;

const claims = (
  overrides: Partial<AccessTokenClaims> = {},
): AccessTokenClaims => ({
  subject: user.id,
  clientId: "mcp-client",
  workspaceId,
  organizationId,
  scopes: ["mcp", "offline_access"],
  actor: undefined,
  tokenId: "jti",
  issuedAt: 1_764_849_000,
  expiresAt: 1_764_849_600,
  ...overrides,
});

// Tokens the fake verifier knows, by the claims it returns for the API audience.
const tokens: Record<string, AccessTokenClaims> = {
  [accessToken]: claims(),
  grada_training: claims({ scopes: ["training"] }),
  grada_delegated: claims({ actor: { sub: "service:grad" } }),
  grada_service: claims({
    subject: "service:grad",
    workspaceId: undefined,
    organizationId: undefined,
  }),
  grada_no_workspace: claims({ workspaceId: undefined }),
};

const appWithCredentials = () => {
  const verifyAccessToken = vi.fn(async (token: string, audience: string) =>
    audience === mcpAudience ? tokens[token] : undefined,
  );
  const authenticateAccessToken = vi.fn(async (owner: AccessTokenOwner) =>
    owner.userId === user.id && owner.workspaceId === workspaceId
      ? {
          credential: "oauth_token" as const,
          credentialId: null,
          organizationId,
          workspaceId,
          ...(owner.clientId ? { oauthClientId: owner.clientId } : {}),
          user,
        }
      : undefined,
  );
  const describeAccessToken = vi.fn(
    async (owner: Parameters<typeof authenticateAccessToken>[0]) => {
      const found = await authenticateAccessToken(owner);

      return (
        found && {
          ...found,
          workspaceName: "Default",
          organizationName: "Acme",
          organizationSlug: "acme",
        }
      );
    },
  );
  const createOAuthInferenceCredential = vi.fn(async () => ({
    apiKeyId: "0198ae6f-68b0-7644-812d-c4bf16a926e6",
    secret: `grad_${"m".repeat(43)}`,
    expiresAt: new Date("2026-11-13T13:00:00.000Z"),
  }));
  const authenticateCredential = vi.fn(async (secret: string) => {
    if (secret === apiKeySecret)
      return {
        credential: "api_key" as const,
        credentialId: apiKeyId,
        organizationId,
        workspaceId,
        user,
      };

    return undefined;
  });
  const describeCredential = vi.fn(async (secret: string) => {
    const owner = await authenticateCredential(secret);

    return (
      owner && {
        ...owner,
        workspaceName: "Default",
        organizationName: "Acme",
        organizationSlug: "acme",
      }
    );
  });
  const listTasks = vi.fn(async () => []);
  const listApiKeys = vi.fn(async () => []);
  const app = createTestApp({
    auth: { ...anonymous, verifyAccessToken },
    services: {
      workspaces: {
        authenticateCredential,
        describeCredential,
        authenticateAccessToken,
        describeAccessToken,
        createOAuthInferenceCredential,
        listApiKeys,
      },
      training: { listTasks },
    },
  });

  return {
    app,
    listTasks,
    listApiKeys,
    verifyAccessToken,
    authenticateAccessToken,
    createOAuthInferenceCredential,
  };
};

const bearer = (secret: string) => ({
  headers: { Authorization: `Bearer ${secret}` },
});

describe.each([
  ["API key", apiKeySecret],
  ["access token", accessToken],
])("a workspace %s on management routes", (_name, secret) => {
  it("acts as its member inside its workspace", async () => {
    const { app, listTasks } = appWithCredentials();

    const response = await app.request(
      `/api/v1/workspaces/${workspaceId}/tasks`,
      bearer(secret),
    );

    expect(response.status).toBe(200);
    expect(listTasks).toHaveBeenCalledWith(user.id, workspaceId);
  });

  it.each([
    ["GET", `/api/v1/workspaces/${otherWorkspaceId}/tasks`],
    ["GET", `/api/v1/workspaces/${workspaceId}/api-keys`],
    ["POST", `/api/v1/workspaces/${workspaceId}/playground-credentials`],
    ["GET", `/api/v1/workspaces/${workspaceId}/integrations`],
    ["PATCH", `/api/v1/workspaces/${workspaceId}/integrations/langfuse`],
    ["DELETE", `/api/v1/workspaces/${workspaceId}`],
    ["GET", "/api/v1/me"],
  ])("does not authorize %s %s", async (method, path) => {
    const { app, listTasks, listApiKeys } = appWithCredentials();

    const response = await app.request(path, { method, ...bearer(secret) });

    expect(response.status).toBe(401);
    expect(listTasks).not.toHaveBeenCalled();
    expect(listApiKeys).not.toHaveBeenCalled();
  });
});

describe("workspace credentials", () => {
  it("accept an API key in the x-api-key header", async () => {
    const { app } = appWithCredentials();

    const response = await app.request(
      `/api/v1/workspaces/${workspaceId}/tasks`,
      { headers: { "x-api-key": apiKeySecret } },
    );

    expect(response.status).toBe(200);
  });

  it.each([
    `grad_${"b".repeat(43)}`,
    `grado_${"b".repeat(32)}`,
    `gradr_${"b".repeat(43)}`,
  ])("reject unknown credential %s", async (secret) => {
    const { app } = appWithCredentials();

    const response = await app.request(
      `/api/v1/workspaces/${workspaceId}/tasks`,
      bearer(secret),
    );

    expect(response.status).toBe(401);
  });
});

describe("GET /api/v1/credentials/current", () => {
  it.each([
    [apiKeySecret, "api_key", apiKeyId, null, null],
    [
      accessToken,
      "oauth_token",
      null,
      "mcp-client",
      new Date(1_764_849_600 * 1000).toISOString(),
    ],
  ])(
    "identifies the workspace of %s",
    async (secret, type, id, clientId, expiresAt) => {
      const { app } = appWithCredentials();

      const response = await app.request(
        "/api/v1/credentials/current",
        bearer(secret),
      );

      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({
        type,
        id,
        client_id: clientId,
        expires_at: expiresAt,
        organization_id: organizationId,
        workspace_id: workspaceId,
        workspace_name: "Default",
        organization_name: "Acme",
        organization_slug: "acme",
        user: { id: user.id, name: user.name, email: user.email },
      });
    },
  );

  it("rejects a missing or unknown credential", async () => {
    const { app } = appWithCredentials();

    expect((await app.request("/api/v1/credentials/current")).status).toBe(401);
    expect(
      (
        await app.request(
          "/api/v1/credentials/current",
          bearer(`grad_${"b".repeat(43)}`),
        )
      ).status,
    ).toBe(401);
  });
});

describe("POST /api/v1/credentials/current/inference-keys", () => {
  it("gives a member's access token an inference key of its own client", async () => {
    const { app, createOAuthInferenceCredential } = appWithCredentials();

    const response = await app.request(
      "/api/v1/credentials/current/inference-keys",
      { method: "POST", ...bearer(accessToken) },
    );

    expect(response.status).toBe(201);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(createOAuthInferenceCredential).toHaveBeenCalledWith({
      userId: user.id,
      workspaceId,
      clientId: "mcp-client",
      expiresAt: new Date(1_764_849_600 * 1000),
    });
  });

  it("refuses API keys, legacy grado_ tokens and missing credentials", async () => {
    const post = (secret?: string) =>
      appWithCredentials().app.request(
        "/api/v1/credentials/current/inference-keys",
        { method: "POST", ...(secret ? bearer(secret) : {}) },
      );

    expect((await post(apiKeySecret)).status).toBe(403);
    expect((await post(`grado_${"u".repeat(32)}`)).status).toBe(401);
    expect((await post()).status).toBe(401);
  });
});

describe("access tokens", () => {
  it.each([
    ["a training token (no mcp scope)", "grada_training"],
    ["a delegated token", "grada_delegated"],
    ["a service token", "grada_service"],
    ["a token without a workspace", "grada_no_workspace"],
    ["a token the verifier refuses", "grada_unknown.x.y"],
    ["a bare JWT", "eyJhbGciOiJFUzI1NiJ9.e30.sig"],
  ])("refuses %s", async (_name, token) => {
    const { app, listTasks } = appWithCredentials();

    const response = await app.request(
      `/api/v1/workspaces/${workspaceId}/tasks`,
      bearer(token),
    );

    expect(response.status).toBe(401);
    expect(listTasks).not.toHaveBeenCalled();
  });

  it("checks the member's access on every request", async () => {
    const { app, authenticateAccessToken, listTasks } = appWithCredentials();
    authenticateAccessToken.mockResolvedValueOnce(undefined);

    const response = await app.request(
      `/api/v1/workspaces/${workspaceId}/tasks`,
      bearer(accessToken),
    );

    expect(response.status).toBe(401);
    expect(listTasks).not.toHaveBeenCalled();
  });

  it("verifies tokens for the API's own audience", async () => {
    const { app, verifyAccessToken } = appWithCredentials();

    await app.request(
      `/api/v1/workspaces/${workspaceId}/tasks`,
      bearer(accessToken),
    );

    expect(verifyAccessToken).toHaveBeenCalledWith(accessToken, mcpAudience);
  });

  it("refuses a gradr_ refresh token as a bearer with a clear detail", async () => {
    const { app, verifyAccessToken } = appWithCredentials();

    for (const path of [
      `/api/v1/workspaces/${workspaceId}/tasks`,
      "/api/v1/credentials/current",
    ]) {
      const response = await app.request(
        path,
        bearer(`gradr_${"r".repeat(43)}`),
      );

      expect(response.status, path).toBe(401);
      expect((await response.json()).detail, path).toMatch(
        /Refresh tokens are not bearer credentials/,
      );
    }
    expect(verifyAccessToken).not.toHaveBeenCalled();
  });
});

describe("signing key outages", () => {
  it("answer 503 on the credential routes", async () => {
    const app = createTestApp({
      auth: {
        ...anonymous,
        verifyAccessToken: async () => {
          throw new AccessTokenKeysUnavailable("down");
        },
      },
    });

    for (const [method, path] of [
      ["GET", "/api/v1/credentials/current"],
      ["POST", "/api/v1/credentials/current/inference-keys"],
    ] as const) {
      const response = await app.request(path, {
        method,
        ...bearer(accessToken),
      });

      expect(response.status, path).toBe(503);
    }
  });
});

describe("credential precedence", () => {
  it("lets an Authorization bearer decide over x-api-key", async () => {
    const { app, listTasks } = appWithCredentials();

    const unknownToken = await app.request(
      `/api/v1/workspaces/${workspaceId}/tasks`,
      {
        headers: {
          Authorization: "Bearer grada_unknown.x.y",
          "x-api-key": apiKeySecret,
        },
      },
    );
    expect(unknownToken.status).toBe(401);

    const token = await app.request(`/api/v1/workspaces/${workspaceId}/tasks`, {
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "x-api-key": "grad_x",
      },
    });
    expect(token.status).toBe(200);
    expect(listTasks).toHaveBeenCalledTimes(1);
  });
});

describe("PUT /api/v1/me/oauth-workspace", () => {
  const sessionId = "0198ae6f-68b0-7644-812d-c4bf16a926e5";

  const select = (
    resolveSession: () => Promise<typeof user | null>,
    selectOAuthWorkspace = vi.fn(async () => undefined),
    body: unknown = { workspace_id: workspaceId },
  ) =>
    createTestApp({
      auth: { ...authenticated, resolveSession },
      services: { workspaces: { selectOAuthWorkspace } },
    }).request("/api/v1/me/oauth-workspace", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });

  it("selects the workspace for the browser session", async () => {
    const selectOAuthWorkspace = vi.fn(async () => undefined);

    const response = await select(
      async () => ({ ...user, sessionId }),
      selectOAuthWorkspace,
    );

    expect(response.status).toBe(204);
    expect(selectOAuthWorkspace).toHaveBeenCalledWith(
      user.id,
      sessionId,
      workspaceId,
    );
  });

  it("requires a browser session, not a workspace credential", async () => {
    const selectOAuthWorkspace = vi.fn(async () => undefined);

    expect((await select(async () => null, selectOAuthWorkspace)).status).toBe(
      401,
    );
    expect((await select(async () => user, selectOAuthWorkspace)).status).toBe(
      401,
    );
    expect(selectOAuthWorkspace).not.toHaveBeenCalled();
  });

  it("reports a workspace the member cannot use", async () => {
    const response = await select(
      async () => ({ ...user, sessionId }),
      vi.fn(async () => {
        throw new ControlServiceError("not_found", "Workspace not found.");
      }),
    );

    expect(response.status).toBe(404);
  });

  it("rejects a malformed workspace ID", async () => {
    const response = await select(
      async () => ({ ...user, sessionId }),
      vi.fn(async () => undefined),
      { workspace_id: "default" },
    );

    expect(response.status).toBe(422);
  });
});
