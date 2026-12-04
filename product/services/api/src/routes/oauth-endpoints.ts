import {
  OAUTH_ACCESS_TOKEN_PREFIX,
  OAUTH_DEFAULT_CLI_CLIENT_ID,
  OAUTH_REFRESH_TOKEN_PREFIX,
  OAUTH_TRAINING_SCOPE,
  OAUTH_WORKSPACE_SCOPE,
  type OAuthDeviceService,
} from "@gradiated/control";
import type { OpenAPIHono } from "@hono/zod-openapi";

import {
  prefixAccessToken,
  stripAccessTokenPrefix,
  type OAuthResources,
} from "../auth/access-tokens.js";
import { readBearer } from "../auth/credentials.js";
import { hasMixedScopes, TOKEN_EXCHANGE_GRANT_TYPE } from "../auth/oauth.js";

// docs/AUTH_TOKENS.md §5: grad's CLI is the only OAuth client that holds
// training tokens (the console's are signed from its session). This also
// refuses clients registered before registration was limited to MCP.
const mayHoldTraining = (clientId: string | undefined) =>
  clientId === OAUTH_DEFAULT_CLI_CLIENT_ID;
const trainingRefused = () =>
  oauthError(
    "invalid_target",
    "Training tokens are only for grad's CLI and the console.",
  );
import type { ApiEnvironment, AuthService } from "../types.js";

export interface OAuthEndpointDependencies {
  auth: Pick<AuthService, "handler">;
  consoleUrl: string;
  resources: OAuthResources;
  oauthDevice: Pick<
    OAuthDeviceService,
    "findPublicClient" | "clientResources" | "createDeviceAuthorization"
  >;
}

// Token requests that issue a token for one audience. The device-code grant
// checks its own code's resources.
const SINGLE_RESOURCE_GRANTS = new Set([
  "authorization_code",
  "refresh_token",
  "client_credentials",
]);

const NO_STORE_HEADERS = {
  "Content-Type": "application/json",
  "Cache-Control": "no-store",
  Pragma: "no-cache",
} as const;

const oauthJson = (body: Record<string, unknown>, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: NO_STORE_HEADERS });

const oauthError = (error: string, description: string, status = 400) =>
  oauthJson({ error, error_description: description }, status);

type OAuthParams = Record<string, string[]>;

// RFC 8707 repeats `resource`; any other repeated parameter is malformed.
const parseOAuthBody = (
  contentType: string | null,
  rawBody: string,
): OAuthParams | null => {
  const normalized = contentType?.split(";")[0]?.trim().toLowerCase() ?? "";
  const result: OAuthParams = {};
  const add = (key: string, value: string) => {
    if (key in result && key !== "resource") return false;

    (result[key] ??= []).push(value);

    return true;
  };

  if (normalized === "application/json") {
    let parsed: unknown;
    try {
      parsed = JSON.parse(rawBody || "{}");
    } catch {
      return null;
    }
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed))
      return null;

    for (const [key, value] of Object.entries(parsed)) {
      const values =
        key === "resource" && Array.isArray(value) ? value : [value];
      for (const entry of values) {
        if (entry === undefined || entry === null) continue;
        if (typeof entry !== "string" || !add(key, entry)) return null;
      }
    }

    return result;
  }

  for (const [key, value] of new URLSearchParams(rawBody).entries())
    if (!add(key, value)) return null;

  return result;
};

const first = (params: OAuthParams, key: string) => params[key]?.[0]?.trim();

const splitScope = (scope: string | null | undefined): string[] =>
  scope ? scope.split(/\s+/).filter(Boolean) : [];

const encodeOAuthBody = (contentType: string | null, params: OAuthParams) => {
  const isJson = contentType?.toLowerCase().includes("application/json");
  if (isJson)
    return JSON.stringify(
      Object.fromEntries(
        Object.entries(params).map(([key, values]) => [
          key,
          key === "resource" && values.length > 1 ? values : values[0],
        ]),
      ),
    );

  const form = new URLSearchParams();
  for (const [key, values] of Object.entries(params))
    for (const value of values) form.append(key, value);

  return form.toString();
};

const basicClientId = (authorization: string | undefined) => {
  const match = authorization?.match(/^Basic\s+(\S+)$/i);
  if (!match?.[1]) return undefined;

  const decoded = Buffer.from(match[1], "base64").toString("utf8");
  const separator = decoded.indexOf(":");
  if (separator <= 0) return undefined;

  try {
    return decodeURIComponent(decoded.slice(0, separator));
  } catch {
    return undefined;
  }
};

const forwardToBetterAuth = (
  auth: Pick<AuthService, "handler">,
  original: Request,
  init: { body?: string; headers?: Headers; url?: string } = {},
) => {
  const headers = new Headers(init.headers ?? original.headers);
  headers.delete("content-length");

  return auth.handler(
    new Request(init.url ?? original.url, {
      method: original.method,
      headers,
      ...(original.method === "GET" || original.method === "HEAD"
        ? {}
        : { body: init.body ?? "" }),
    }),
  );
};

// The provider signs a JWT access token; clients receive it as grada_ + JWT.
const prefixTokenResponse = async (response: Response) => {
  if (response.status !== 200) return response;

  let body: Record<string, unknown>;
  try {
    const parsed: unknown = await response.clone().json();
    if (typeof parsed !== "object" || parsed === null) return response;
    body = parsed as Record<string, unknown>;
  } catch {
    return response;
  }

  const token = body.access_token;
  if (typeof token !== "string" || token.startsWith(OAUTH_ACCESS_TOKEN_PREFIX))
    return response;

  const headers = new Headers(response.headers);
  headers.delete("content-length");

  return new Response(
    JSON.stringify({ ...body, access_token: prefixAccessToken(token) }),
    { status: response.status, headers },
  );
};

const isGradScope = (scope: string) => scope === OAUTH_TRAINING_SCOPE;

export const registerOAuthEndpointRoutes = (
  app: OpenAPIHono<ApiEnvironment>,
  { auth, consoleUrl, resources, oauthDevice }: OAuthEndpointDependencies,
): void => {
  const gradResources = new Set([resources.training]);

  // A client registered for one resource may omit it; one registered for several must name it.
  const resolveResource = async (
    params: OAuthParams,
    clientId: string | undefined,
  ): Promise<
    | { resource: string; error?: undefined }
    | { resource?: undefined; error: Response }
  > => {
    const named = params.resource ?? [];
    if (named.length > 1)
      return {
        error: oauthError(
          "invalid_target",
          "Name one resource per token request.",
        ),
      };

    if (named[0]) return { resource: named[0] };

    const registered = clientId
      ? await oauthDevice.clientResources(clientId)
      : undefined;
    if (registered?.length === 1 && registered[0])
      return { resource: registered[0] };

    return {
      error: oauthError(
        "invalid_target",
        "Name the resource (RFC 8707) this token is for: the client is registered for several.",
      ),
    };
  };

  app.on(["GET", "POST"], "/api/auth/oauth2/authorize", async (context) => {
    if (context.req.method === "GET") {
      const url = new URL(context.req.url);
      if (
        splitScope(url.searchParams.get("scope")).includes(
          OAUTH_TRAINING_SCOPE,
        ) ||
        url.searchParams.getAll("resource").includes(resources.training)
      )
        return trainingRefused();
      if (hasMixedScopes(splitScope(url.searchParams.get("scope"))))
        return oauthError(
          "invalid_scope",
          "Cannot combine the mcp scope with training in one request.",
        );

      if (!url.searchParams.has("resource")) {
        const clientId = url.searchParams.get("client_id") ?? undefined;
        const registered = clientId
          ? await oauthDevice.clientResources(clientId)
          : undefined;
        if (registered?.length === 1) {
          url.searchParams.set("resource", registered[0]!);

          return forwardToBetterAuth(auth, context.req.raw, {
            url: url.toString(),
          });
        }
      }

      return auth.handler(context.req.raw);
    }

    const rawBody = await context.req.raw.text();
    const params = parseOAuthBody(
      context.req.header("content-type") ?? null,
      rawBody,
    );
    if (
      params &&
      (splitScope(first(params, "scope")).includes(OAUTH_TRAINING_SCOPE) ||
        (params.resource ?? []).includes(resources.training))
    )
      return trainingRefused();
    if (params && hasMixedScopes(splitScope(first(params, "scope"))))
      return oauthError(
        "invalid_scope",
        "Cannot combine the mcp scope with training in one request.",
      );

    // As on GET: a client registered for one resource may omit it.
    if (params && !params.resource?.length) {
      const clientId = first(params, "client_id");
      const registered = clientId
        ? await oauthDevice.clientResources(clientId)
        : undefined;
      if (registered?.length === 1) {
        params.resource = [registered[0]!];

        return forwardToBetterAuth(auth, context.req.raw, {
          body: encodeOAuthBody(
            context.req.header("content-type") ?? null,
            params,
          ),
        });
      }
    }

    return forwardToBetterAuth(auth, context.req.raw, { body: rawBody });
  });

  app.post("/api/auth/oauth2/device/code", async (context) => {
    const params = parseOAuthBody(
      context.req.header("content-type") ?? null,
      await context.req.raw.text(),
    );
    if (!params)
      return oauthError("invalid_request", "Malformed device code request.");

    const clientId = first(params, "client_id");
    if (!clientId)
      return oauthError("invalid_request", "client_id is required.");

    const client = await oauthDevice.findPublicClient(clientId);
    if (!client)
      return oauthError(
        "invalid_client",
        "Unknown or unauthorized public client.",
      );

    const requested = (params.resource ?? []).map((entry) => entry.trim());
    const targets = requested.length > 0 ? requested : client.resources;
    if (targets.includes(resources.training) && !mayHoldTraining(clientId))
      return trainingRefused();
    if (targets.length === 0 || targets.some((target) => !target))
      return oauthError("invalid_target", "Name at least one resource.");

    if (targets.some((target) => !client.resources.includes(target)))
      return oauthError(
        "invalid_target",
        "This client is not registered for the requested resource.",
      );

    const forGrad = targets.every((target) => gradResources.has(target));
    const forMcp = targets.every((target) => target === resources.mcp);
    if (!forGrad && !forMcp)
      return oauthError(
        "invalid_target",
        "Cannot combine the MCP resource with grad's resources in one request.",
      );

    const requestedScopes = splitScope(first(params, "scope"));
    const scopes =
      requestedScopes.length > 0 ? requestedScopes : (client.scopes ?? []);
    const accessScopes = scopes.filter((scope) => scope !== "offline_access");
    const scopesFit = forGrad
      ? accessScopes.every(isGradScope)
      : accessScopes.every((scope) => scope === OAUTH_WORKSPACE_SCOPE);
    if (
      accessScopes.length === 0 ||
      !scopesFit ||
      !scopes.every((scope) => client.scopes?.includes(scope))
    )
      return oauthError(
        "invalid_scope",
        "Requested scope is not registered for this client or resource.",
      );

    const created = await oauthDevice.createDeviceAuthorization({
      clientId: client.clientId,
      clientName: client.clientName,
      scopes: [...new Set(scopes)],
      resources: [...new Set(targets)],
    });
    const verificationUri = new URL("/oauth/device", consoleUrl);
    const completeUri = new URL("/oauth/device", consoleUrl);
    completeUri.searchParams.set("user_code", created.userCode);

    return oauthJson({
      device_code: created.deviceCode,
      user_code: created.userCode,
      verification_uri: verificationUri.href,
      verification_uri_complete: completeUri.href,
      expires_in: created.expiresIn,
      interval: created.interval,
    });
  });

  // Token exchange is for the API's own service clients (docs/AUTH_TOKENS.md
  // §5); a dynamically registered client may not declare it.
  app.post("/api/auth/oauth2/register", async (context) => {
    const rawBody = await context.req.raw.text();
    let metadata: unknown;
    try {
      metadata = JSON.parse(rawBody || "{}");
    } catch {
      return oauthError(
        "invalid_client_metadata",
        "Malformed client metadata.",
      );
    }
    const grantTypes =
      metadata && typeof metadata === "object"
        ? Reflect.get(metadata, "grant_types")
        : undefined;
    if (
      Array.isArray(grantTypes) &&
      grantTypes.includes(TOKEN_EXCHANGE_GRANT_TYPE)
    )
      return oauthError(
        "invalid_client_metadata",
        "Token exchange is not available to registered clients.",
      );

    return forwardToBetterAuth(auth, context.req.raw, { body: rawBody });
  });

  app.post("/api/auth/oauth2/token", async (context) => {
    const contentType = context.req.header("content-type") ?? null;
    const params = parseOAuthBody(contentType, await context.req.raw.text());
    if (!params)
      return oauthError("invalid_request", "Malformed token request.");

    const grantType = first(params, "grant_type") ?? "";
    const clientId =
      first(params, "client_id") ??
      basicClientId(context.req.header("authorization"));
    if (SINGLE_RESOURCE_GRANTS.has(grantType)) {
      const { resource, error } = await resolveResource(params, clientId);
      if (error) return error;

      params.resource = [resource];
    }
    if (
      (params.resource ?? []).includes(resources.training) &&
      !mayHoldTraining(clientId)
    )
      return trainingRefused();

    // A service names the one channel it needs (docs/AUTH_TOKENS.md §5): no
    // token carries several, and a scope is never dropped silently.
    if (
      grantType === "client_credentials" &&
      splitScope(first(params, "scope")).length !== 1
    )
      return oauthError(
        "invalid_scope",
        "Client credentials take exactly one scope: the one the channel needs.",
      );

    if (hasMixedScopes(splitScope(first(params, "scope"))))
      return oauthError(
        "invalid_scope",
        "Cannot combine the mcp scope with training in one request.",
      );

    return prefixTokenResponse(
      await forwardToBetterAuth(auth, context.req.raw, {
        body: encodeOAuthBody(contentType, params),
      }),
    );
  });

  // The provider validates the JWT itself; it only needs the prefix removed.
  for (const path of ["/api/auth/oauth2/introspect", "/api/auth/oauth2/revoke"])
    app.post(path, async (context) => {
      const contentType = context.req.header("content-type") ?? null;
      const rawBody = await context.req.raw.text();
      const params = parseOAuthBody(contentType, rawBody);
      // A duplicated key is refused, never forwarded: the provider would read
      // the last value, past the prefix rule below.
      if (!params) return oauthError("invalid_request", "Malformed request.");
      if (!params.token?.[0])
        return forwardToBetterAuth(auth, context.req.raw, {
          body: encodeOAuthBody(contentType, params),
        });

      // A bare JWT is not a Gradiated access token (§3): the provider still
      // authenticates the client, and reports the token inactive.
      const presented = params.token[0];
      params.token = [
        presented.startsWith(OAUTH_ACCESS_TOKEN_PREFIX)
          ? stripAccessTokenPrefix(presented)
          : presented.startsWith(OAUTH_REFRESH_TOKEN_PREFIX)
            ? presented
            : "not-a-gradiated-token",
      ];

      return forwardToBetterAuth(auth, context.req.raw, {
        body: encodeOAuthBody(contentType, params),
      });
    });

  app.on(["GET", "POST"], "/api/auth/oauth2/userinfo", async (context) => {
    // Only a grada_ bearer in the Authorization header: the provider also reads
    // a body access_token, which would skip the prefix rule.
    const bearer = context.req.header("authorization")
      ? readBearer(context.req.raw.headers)
      : undefined;
    if (bearer?.kind !== "access_token")
      return context.json(
        {
          error: "invalid_token",
          error_description:
            "userinfo takes a grada_ access token in the Authorization header.",
        },
        401,
        { "WWW-Authenticate": 'Bearer error="invalid_token"' },
      );

    const headers = new Headers(context.req.raw.headers);
    headers.set(
      "authorization",
      `Bearer ${stripAccessTokenPrefix(bearer.value)}`,
    );

    return forwardToBetterAuth(auth, context.req.raw, {
      headers,
      body: await context.req.raw.text(),
    });
  });
};
