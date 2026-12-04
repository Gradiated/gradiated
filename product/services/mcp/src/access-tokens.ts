import {
  createJwksCache,
  createVerifier,
  type JwksCache,
  type Verifier,
} from "@gradiated/auth";

import type { McpEnvironment } from "./environment.js";

// The verifier for grada_ tokens at MCP (docs/AUTH_TOKENS.md §4): the API's
// issuer, this service's resource (`/mcp` on its public URL, the API's
// MCP_RESOURCE_URL) and the API's signing keys from its in-cluster URL.
export const mcpAccessTokens = (
  environment: Pick<
    McpEnvironment,
    "AUTHORIZATION_SERVER_URL" | "MCP_PUBLIC_URL" | "GRADIATED_API_URL"
  >,
  jwks: JwksCache = createJwksCache({
    url: new URL("/api/auth/jwks", environment.GRADIATED_API_URL).href,
  }),
): { verifier: Verifier; jwks: JwksCache } => ({
  verifier: createVerifier({
    issuer: environment.AUTHORIZATION_SERVER_URL,
    audience: new URL("/mcp", environment.MCP_PUBLIC_URL).href,
    jwks,
  }),
  jwks,
});
