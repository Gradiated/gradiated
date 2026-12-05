import { readLegacyOAuthAccessToken } from "@gradiated/contracts";
import {
  OAUTH_WORKSPACE_SCOPE,
  type AccessTokenOwner,
  type WorkspaceApiKeyService,
} from "@gradiated/control";

import type { SessionUser } from "../types.js";
import {
  readBearer,
  userPrincipal,
  type VerifyAccessToken,
} from "./credentials.js";
import { RefreshTokenAsBearer } from "./errors.js";

// Credentials cannot mint or revoke credentials, cannot manage integration
// credentials, and cannot change or delete their workspace.
const DENIED_WORKSPACE_PATHS =
  /^\/(api-keys|integrations|playground-credentials|training-tokens)(\/|$)/;

export interface WorkspaceCredentials {
  workspaces: Pick<
    WorkspaceApiKeyService,
    | "authenticateCredential"
    | "authenticateAccessToken"
    | "describeCredential"
    | "describeAccessToken"
    | "readLegacyAccessToken"
  >;
  verifyAccessToken: VerifyAccessToken;
  // The product API's own audience (its MCP resource).
  audience: string;
}

type ReadCredential =
  | { kind: "api_key"; secret: string }
  | { kind: "access_token"; owner: AccessTokenOwner; expiresAt: Date };

// A workspace API key, or a member's access token for this API with the mcp scope.
export const readCredential = async (
  credentials: WorkspaceCredentials,
  headers: Headers,
): Promise<ReadCredential | undefined> => {
  const legacyToken = readLegacyOAuthAccessToken(headers);
  if (legacyToken) {
    const owner =
      await credentials.workspaces.readLegacyAccessToken(legacyToken);
    return owner
      ? { kind: "access_token", owner, expiresAt: owner.expiresAt }
      : undefined;
  }

  const bearer = readBearer(headers);
  if (!bearer) return undefined;
  if (bearer.kind === "refresh_token") throw new RefreshTokenAsBearer();
  if (bearer.kind === "api_key")
    return { kind: "api_key", secret: bearer.value };
  if (bearer.kind !== "access_token") return undefined;

  const claims = await credentials.verifyAccessToken(
    bearer.value,
    credentials.audience,
  );
  const member = claims && userPrincipal(claims, OAUTH_WORKSPACE_SCOPE);

  return member
    ? {
        kind: "access_token",
        owner: {
          userId: member.userId,
          workspaceId: member.workspaceId,
          clientId: member.clientId,
        },
        expiresAt: new Date(claims.expiresAt * 1000),
      }
    : undefined;
};

export const authenticateCredential = async (
  credentials: WorkspaceCredentials,
  headers: Headers,
) => {
  const credential = await readCredential(credentials, headers);
  if (!credential) return undefined;

  return credential.kind === "api_key"
    ? credentials.workspaces.authenticateCredential(credential.secret)
    : credentials.workspaces.authenticateAccessToken(credential.owner);
};

export const describeCredential = async (
  credentials: WorkspaceCredentials,
  headers: Headers,
) => {
  const credential = await readCredential(credentials, headers);
  if (!credential) return undefined;

  if (credential.kind === "api_key") {
    const owner = await credentials.workspaces.describeCredential(
      credential.secret,
    );

    return owner && { ...owner, expiresAt: null };
  }

  const owner = await credentials.workspaces.describeAccessToken(
    credential.owner,
  );

  return owner && { ...owner, expiresAt: credential.expiresAt };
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
  credentials: WorkspaceCredentials,
  request: { headers: Headers; path: string },
): Promise<SessionUser | null> => {
  const owner = await authenticateCredential(credentials, request.headers);
  if (!owner || !isCredentialAllowed(owner.workspaceId, request.path))
    return null;

  return { ...owner.user, impersonatedBy: null, impersonationExpiresAt: null };
};
