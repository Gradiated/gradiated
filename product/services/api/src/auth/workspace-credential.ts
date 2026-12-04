import {
  OAUTH_ACCESS_TOKEN_PREFIX,
  type CredentialOwnerRecord,
  type WorkspaceApiKeyService,
} from "@gradiated/control";

import type { AuthService, SessionUser } from "../types.js";
import { looksLikeJwt } from "./training-tokens.js";

// Credentials cannot mint or revoke credentials, cannot manage integration
// credentials, and cannot change or delete their workspace.
const DENIED_WORKSPACE_PATHS =
  /^\/(api-keys|integrations|playground-credentials|training-tokens)(\/|$)/;

const CREDENTIAL = new RegExp(
  `^Bearer\\s+((?:grad_|${OAUTH_ACCESS_TOKEN_PREFIX})\\S+)$`,
  "i",
);

const BEARER = /^Bearer\s+(\S+)$/i;

// A workspace API key or an OAuth access token issued for one workspace.
export const bearerCredential = (headers: Headers): string | undefined =>
  headers.get("authorization")?.match(CREDENTIAL)?.[1] ??
  headers.get("x-api-key") ??
  undefined;

export type CredentialAuthenticationDependencies = {
  workspaces: Pick<
    WorkspaceApiKeyService,
    "authenticateCredential" | "authenticateTrainingToken"
  >;
  auth: Pick<AuthService, "verifyTrainingToken">;
};

// An API key, an MCP OAuth token, or the training token `grad login` holds:
// each belongs to one member in one workspace.
export const authenticateBearer = async (
  { workspaces, auth }: CredentialAuthenticationDependencies,
  headers: Headers,
): Promise<CredentialOwnerRecord | undefined> => {
  // Authorization wins over x-api-key, a login token included.
  const authorization = headers.get("authorization");
  const keyed = authorization?.match(CREDENTIAL)?.[1];
  if (keyed) return workspaces.authenticateCredential(keyed);

  const token = authorization?.match(BEARER)?.[1];
  if (token && looksLikeJwt(token)) {
    const owner = await auth.verifyTrainingToken(token);
    return owner ? workspaces.authenticateTrainingToken(owner) : undefined;
  }

  const apiKey = headers.get("x-api-key");
  return apiKey ? workspaces.authenticateCredential(apiKey) : undefined;
};

export const isCredentialAllowed = (
  workspaceId: string,
  path: string,
): boolean => {
  const prefix = `/api/v1/workspaces/${workspaceId}`;
  if (path === prefix || path === `${prefix}/`) return false;
  if (!path.startsWith(`${prefix}/`)) return false;

  return !DENIED_WORKSPACE_PATHS.test(path.slice(prefix.length));
};

// The credential acts as its member, the key's creator or the token's user, only inside its workspace.
export const resolveCredentialUser = async (
  dependencies: CredentialAuthenticationDependencies,
  request: { headers: Headers; path: string },
): Promise<SessionUser | null> => {
  const owner = await authenticateBearer(dependencies, request.headers);
  if (!owner || !isCredentialAllowed(owner.workspaceId, request.path))
    return null;

  return { ...owner.user, impersonatedBy: null, impersonationExpiresAt: null };
};
