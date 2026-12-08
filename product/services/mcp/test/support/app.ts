import { AuthError, type Principal, type Verifier } from "@gradiated/auth";
import { vi } from "vitest";

import { createApiClient } from "../../src/api-client.js";
import { createApp } from "../../src/app.js";
import { createCredentialCache, type CacheStore } from "../../src/cache.js";
import { createCredentials } from "../../src/credentials.js";
import { createMcpMetrics } from "../../src/metrics.js";
import { loadApiDocument } from "../../src/openapi.js";
import { buildTools } from "../../src/tools/definitions.js";
import { trainingTools } from "../../src/tools/training.js";

export const workspaceId = "0198ae5a-2529-7c1a-801b-dc9d5f876a94";
export const apiKey = `grad_${"a".repeat(43)}`;
export const oauthToken = `grada_${"t".repeat(32)}`;
// The same member's next access token after a refresh.
export const rolledOverToken = `grada_${"n".repeat(32)}`;
// The same member's token from another OAuth client.
export const otherClientToken = `grada_${"o".repeat(32)}`;
// Another encoding of oauthToken (the high-S form of its signature): the
// verifier finds the same claims in it.
export const reencodedToken = `grada_${"r".repeat(32)}`;
export const delegatedToken = `grada_${"d".repeat(32)}`;
let tokenLifetimeMs = 600_000;
export const setTokenLifetime = (milliseconds: number) => {
  tokenLifetimeMs = milliseconds;
};

const principal = (overrides: Partial<Principal> = {}): Principal => ({
  kind: "user",
  sub: "0198ae5a-2529-7c1a-801b-dc9d5f876a95",
  ws: workspaceId,
  org: "0198ae59-294a-73a9-9d2f-962449d34226",
  scopes: ["mcp"],
  clientId: "client-a",
  act: null,
  jti: "jti-t",
  iat: 1_764_849_000,
  exp: 1_764_849_600,
  ...overrides,
});

// Stands in for @gradiated/auth's verifier over the API's keys.
const verified: Record<string, Principal> = {
  [oauthToken]: principal(),
  [reencodedToken]: principal(),
  [rolledOverToken]: principal({ jti: "jti-n" }),
  [otherClientToken]: principal({ clientId: "client-b", jti: "jti-o" }),
  [delegatedToken]: principal({ act: { sub: "service:grad" } }),
};
export const fakeVerifier = (
  verify: (token: string) => Promise<Principal> = async (token) => {
    const found = verified[token];
    if (!found) throw new AuthError("invalid_token", "signature", "refused");
    return found;
  },
): Verifier => ({ verify });
export const tools = [...buildTools(loadApiDocument()), ...trainingTools];
export const legacyToken = `grado_${"o".repeat(32)}`;

const identity = (type: "api_key" | "oauth_token", authorization = "") => ({
  type,
  id: type === "api_key" ? "0198ae6f-68b0-7644-812d-c4bf16a926e3" : null,
  client_id:
    type === "api_key"
      ? null
      : authorization.includes(otherClientToken)
        ? "client-b"
        : "client-a",
  expires_at:
    type === "api_key"
      ? null
      : new Date(Date.now() + tokenLifetimeMs).toISOString(),
  organization_id: "0198ae59-294a-73a9-9d2f-962449d34226",
  workspace_id: workspaceId,
  workspace_name: "Default",
  organization_name: "Acme",
  organization_slug: "acme",
  user: {
    id: "0198ae50-94d8-7d4d-a8be-9f9b44b8c774",
    name: "Ada Lovelace",
    email: "ada@example.com",
  },
});

type Handler = (
  url: URL,
  init: RequestInit | undefined,
) => Response | Promise<Response>;

// Expires entries as Valkey's SET EX does, on the (fakeable) Date clock.
const memoryStore = () => {
  const entries = new Map<string, string>();
  const expiry = new Map<string, number>();
  const store: CacheStore = {
    get: async (key) =>
      (expiry.get(key) ?? Infinity) > Date.now()
        ? (entries.get(key) ?? null)
        : null,
    set: async (key, value, ttlSeconds) => {
      entries.set(key, value);
      expiry.set(key, Date.now() + ttlSeconds * 1000);
    },
    delete: async (key) => {
      entries.delete(key);
      expiry.delete(key);
    },
  };

  return { entries, store };
};

export const delegatedTrainingToken = `grada_${"g".repeat(32)}`;

export const testApp = ({
  api = () => undefined,
  inference = () => Response.json({ id: "chatcmpl-1" }),
  credentialStatus = 200,
  accessTokens = fakeVerifier(),
  exchangeTrainingToken,
}: {
  api?: (url: URL, init: RequestInit | undefined) => Response | undefined;
  inference?: Handler;
  credentialStatus?: number;
  accessTokens?: Verifier;
  exchangeTrainingToken?: (subject: string) => Promise<string>;
} = {}) => {
  let inferenceKeys = 0;
  const fetchApi = vi.fn(
    async (input: URL | RequestInfo, init?: RequestInit) => {
      const url = new URL(String(input));
      const authorization = new Headers(init?.headers).get("authorization");

      if (url.host === "inference.internal") return inference(url, init);

      if (
        !(
          url.host === "training.internal" &&
          authorization === `Bearer ${delegatedTrainingToken}`
        ) &&
        authorization !== `Bearer ${apiKey}` &&
        authorization !== `Bearer ${oauthToken}` &&
        authorization !== `Bearer ${rolledOverToken}` &&
        authorization !== `Bearer ${otherClientToken}` &&
        authorization !== `Bearer ${legacyToken}` &&
        authorization !== `Bearer ${reencodedToken}`
      )
        return Response.json({ code: "unauthenticated" }, { status: 401 });

      if (credentialStatus !== 200)
        return new Response(null, { status: credentialStatus });
      if (url.pathname === "/api/v1/credentials/current")
        return Response.json(
          identity(
            /^Bearer grad[ao]_/.test(authorization) ? "oauth_token" : "api_key",
            authorization,
          ),
        );
      if (url.pathname === "/api/v1/credentials/current/inference-keys")
        return Response.json(
          {
            secret: `grad_${String(++inferenceKeys).repeat(43)}`,
            expires_at: new Date(Date.now() + 3_600_000).toISOString(),
          },
          { status: 201 },
        );

      return (
        api(url, init) ??
        Response.json({
          path: url.pathname,
          query: url.search,
          body: init?.body ?? null,
        })
      );
    },
  );
  const { entries, store } = memoryStore();
  const metrics = createMcpMetrics({ collectProcessMetrics: false });
  const client = createApiClient(
    "http://api.internal",
    "http://inference.internal",
    fetchApi as typeof fetch,
    "http://training.internal",
    exchangeTrainingToken,
  );
  const app = createApp({
    api: client,
    tools,
    credentials: createCredentials(
      client,
      createCredentialCache(store, metrics.cache),
      metrics,
    ),
    metrics,
    publicUrl: "https://mcp.gradiated.com",
    consoleUrl: "https://console.gradiated.com",
    authorizationServer: "https://api.gradiated.com/api/auth",
    accessTokens,
  });

  return { app, fetchApi, entries, metrics };
};

type App = ReturnType<typeof testApp>["app"];

export const rpc = (
  app: App,
  method: string,
  params: unknown = {},
  headers: Record<string, string> = { Authorization: `Bearer ${apiKey}` },
) =>
  app.request("/mcp", {
    method: "POST",
    headers: {
      Accept: "application/json, text/event-stream",
      "Content-Type": "application/json",
      "Mcp-Protocol-Version": "2025-06-18",
      "X-Forwarded-For": "203.0.113.9",
      ...headers,
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });

export const callTool = async (
  app: App,
  name: string,
  args: Record<string, unknown> = {},
  credential = apiKey,
) =>
  (
    await (
      await rpc(
        app,
        "tools/call",
        { name, arguments: args },
        { Authorization: `Bearer ${credential}` },
      )
    ).json()
  ).result;

export const echoed = (result: { content: { text: string }[] }) =>
  JSON.parse(result.content[0]!.text) as {
    path: string;
    query: string;
    body: string | null;
  };

export const calls = (
  fetchApi: ReturnType<typeof testApp>["fetchApi"],
  path: string,
) =>
  fetchApi.mock.calls.filter(
    ([input]) => new URL(String(input)).pathname === path,
  );
