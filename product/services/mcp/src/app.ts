import { readLegacyOAuthAccessToken } from "@gradiated/contracts";
import type { HttpBindings } from "@hono/node-server";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { Hono, type Context } from "hono";
import { bodyLimit } from "hono/body-limit";
import { cors } from "hono/cors";

import {
  ACCESS_TOKEN_PREFIX,
  AuthError,
  parseBearer,
  type Verifier,
} from "@gradiated/auth";

import type { Caller } from "./api-client.js";
import { renderIndexPage } from "./index-page.js";
import { MAX_MCP_REQUEST_BYTES, MCP_REQUEST_LIMIT } from "./request-limits.js";
import { createMcpServer, type ServerContext } from "./server.js";

type Environment = { Bindings: Partial<HttpBindings> };

export interface AppOptions extends ServerContext {
  publicUrl: string;
  consoleUrl: string;
  authorizationServer: string;
  // Verifies a grada_ token for this resource (issuer, audience and JWKS of
  // the API) before the API is asked who it names.
  accessTokens: Verifier;
}

const SCOPES = ["mcp", "offline_access"];

// docs/AUTH_TOKENS.md §4 step 1, by @gradiated/auth: an Authorization header
// decides, even one that is not a bearer; x-api-key is read only without one.
// A workspace API key, or a grada_ access token for this resource.
const credential = (
  context: Context,
):
  | { kind: "api_key" | "legacy_access_token" | "access_token"; value: string }
  | undefined => {
  const legacyToken = readLegacyOAuthAccessToken(context.req.raw.headers);
  if (legacyToken) return { kind: "legacy_access_token", value: legacyToken };

  const bearer = parseBearer(context.req.raw.headers);
  if (bearer.kind === "api_key")
    return { kind: "api_key", value: bearer.secret };
  if (bearer.kind === "access")
    return {
      kind: "access_token",
      value: `${ACCESS_TOKEN_PREFIX}${bearer.secret}`,
    };

  return undefined;
};

// The load balancer appends the address it saw after any client-supplied ones.
const clientAddress = (context: Context<Environment>) =>
  context.req.header("x-forwarded-for")?.split(",").at(-1)?.trim() ||
  context.env?.incoming?.socket?.remoteAddress;

const unauthorized = (
  context: Context,
  resourceMetadata: string,
  message: string,
) =>
  context.json(
    { jsonrpc: "2.0", error: { code: -32001, message }, id: null },
    401,
    {
      "WWW-Authenticate": `Bearer resource_metadata="${resourceMetadata}", scope="${SCOPES.join(" ")}"`,
    },
  );

const unavailable = (context: Context) =>
  context.json(
    {
      jsonrpc: "2.0",
      error: {
        code: -32603,
        message: "The credential could not be checked. Try again shortly.",
      },
      id: null,
    },
    503,
  );

export const createApp = ({
  publicUrl,
  consoleUrl,
  authorizationServer,
  accessTokens,
  ...serverContext
}: AppOptions) => {
  const { tools, credentials, metrics } = serverContext;
  const app = new Hono<Environment>();
  if (metrics) app.use("*", metrics.middleware);

  const mcpUrl = new URL("/mcp", publicUrl).href;
  const resourceMetadataUrl = new URL(
    "/.well-known/oauth-protected-resource/mcp",
    publicUrl,
  ).href;
  const indexPage = renderIndexPage({ mcpUrl, consoleUrl, tools });
  const resourceMetadata = {
    resource: mcpUrl,
    resource_name: "Gradiated",
    resource_documentation: new URL("/", publicUrl).href,
    authorization_servers: [authorizationServer],
    scopes_supported: SCOPES,
    bearer_methods_supported: ["header"],
  };

  app.get("/", (context) => context.html(indexPage));
  app.get("/health/live", (context) => context.text("ok"));

  // RFC 9728 metadata, at the path-suffixed location and the root one clients also try.
  app.use("/.well-known/*", cors({ origin: "*", allowMethods: ["GET"] }));
  for (const path of [
    "/.well-known/oauth-protected-resource/mcp",
    "/.well-known/oauth-protected-resource",
  ])
    app.get(path, (context) => context.json(resourceMetadata));

  // Callers authenticate with a bearer credential, never cookies, so any origin may call.
  app.use(
    "/mcp",
    cors({
      origin: "*",
      allowMethods: ["GET", "POST", "DELETE", "OPTIONS"],
      allowHeaders: [
        "Authorization",
        "Content-Type",
        "Mcp-Protocol-Version",
        "Mcp-Session-Id",
        "X-Api-Key",
      ],
      exposeHeaders: ["Mcp-Session-Id", "WWW-Authenticate"],
    }),
  );
  app.use(
    "/mcp",
    bodyLimit({
      maxSize: MAX_MCP_REQUEST_BYTES,
      onError: (context) =>
        context.json(
          {
            jsonrpc: "2.0",
            error: {
              code: -32600,
              message: `${MCP_REQUEST_LIMIT} Send a smaller batch or use the Grad CLI for larger training inputs.`,
            },
            id: null,
          },
          413,
        ),
    }),
  );

  app.all("/mcp", async (context) => {
    const presented = credential(context);
    if (!presented) {
      metrics?.authentication("missing");
      return unauthorized(
        context,
        resourceMetadataUrl,
        "Sign in with OAuth or send a workspace API key as a bearer token.",
      );
    }

    // An access token is verified here, and its identity is cached under its
    // verified claims, never its text (an ECDSA signature has two forms).
    let cacheKey: string | undefined;
    if (presented.kind === "access_token") {
      let principal;
      try {
        principal = await accessTokens.verify(presented.value);
      } catch (error) {
        if (error instanceof AuthError && error.code === "keys_unavailable")
          return unavailable(context);
        metrics?.authentication("rejected");
        return unauthorized(
          context,
          resourceMetadataUrl,
          "The credential is unknown, expired or revoked.",
        );
      }
      if (principal.kind !== "user" || principal.act) {
        metrics?.authentication("rejected");
        return unauthorized(
          context,
          resourceMetadataUrl,
          "MCP takes a member's own access token.",
        );
      }
      cacheKey = [
        "access",
        principal.clientId,
        principal.sub,
        principal.ws,
        principal.iat,
        principal.exp,
        principal.jti ?? "",
      ].join(":");
    }

    const caller: Caller = {
      credential: presented.value,
      ...(cacheKey ? { cacheKey } : {}),
      forwardedFor: clientAddress(context),
    };
    const principal = await credentials
      .authenticate(caller)
      .catch(() => undefined);
    if (principal === undefined) return unavailable(context);
    if (!principal)
      return unauthorized(
        context,
        resourceMetadataUrl,
        "The credential is unknown, expired or revoked.",
      );

    const server = createMcpServer(serverContext, principal);
    // Without a session ID generator the transport is stateless, one request at a time.
    const transport = new WebStandardStreamableHTTPServerTransport({
      enableJsonResponse: true,
    });

    try {
      await server.connect(transport);

      return await transport.handleRequest(context.req.raw);
    } finally {
      await server.close();
    }
  });

  return app;
};
