import { createHash } from "node:crypto";

import {
  createWorkspaceStore,
  OAUTH_TRAINING_SCOPE,
  OAUTH_WORKSPACE_SCOPE,
  type CredentialOwnerRecord,
} from "./store.js";
import {
  DEFAULT_EVALUATION_JUDGE,
  LEGACY_OAUTH_ACCESS_TOKEN_PREFIX,
  type UpdateWorkspace,
} from "@gradiated/contracts";
import { and, asc, eq, getTableColumns, isNull, sql } from "drizzle-orm";
import { v7 as uuidv7 } from "uuid";

import {
  findMembership,
  isAdmin,
  requireOrganizationAdmin,
  requireWritableWorkspace,
  requireWorkspaceEditor,
  requireWorkspaceMembership,
} from "../access.js";
import type { ControlDatabase } from "../db/client.js";
import {
  apiKeys,
  workspaces,
  type OrganizationRole,
} from "../db/schema/index.js";
import { ControlServiceError } from "../errors.js";
import { requireRow } from "../require-row.js";
import { deleteWorkspaceIntegrations } from "../workspace-integrations/store.js";
import { apiKeyDigest, generateApiKeySecret } from "./api-key-secret.js";

export type WorkspaceRecord = typeof workspaces.$inferSelect;

export type ApiKeyRecord = Omit<typeof apiKeys.$inferSelect, "digest">;

const PLAYGROUND_CREDENTIAL_NAME = "Playground";
const mcpCredentialName = (clientId: string) => `MCP ${clientId}`;

const PLAYGROUND_CREDENTIAL_LIFETIME_MS = 60 * 60 * 1000;

export interface CreatedApiKey {
  apiKey: ApiKeyRecord;
  secret: string;
}

export interface AccessTokenOwner {
  userId: string;
  workspaceId: string;
  clientId: string | undefined;
}

export interface AccessTokenInferenceOwner extends AccessTokenOwner {
  // The access token's expiry: the derived key never outlives it.
  expiresAt: Date;
}

export interface TrainingMemberRecord {
  organizationId: string;
  workspaceId: string;
  role: OrganizationRole;
}

export interface PlaygroundCredentialRecord {
  apiKeyId: string;
  secret: string;
  expiresAt: Date;
}

export interface WorkspaceApiKeyService {
  listWorkspaces(
    userId: string,
    organizationId: string,
    includeArchived: boolean,
  ): Promise<WorkspaceRecord[]>;
  createWorkspace(
    userId: string,
    organizationId: string,
    input: { name: string },
  ): Promise<WorkspaceRecord>;
  updateWorkspace(
    userId: string,
    workspaceId: string,
    input: UpdateWorkspace,
  ): Promise<WorkspaceRecord>;
  archiveWorkspace(userId: string, workspaceId: string): Promise<void>;
  listApiKeys(userId: string, workspaceId: string): Promise<ApiKeyRecord[]>;
  createApiKey(
    userId: string,
    workspaceId: string,
    input: { name: string; expiresAt: Date | null },
  ): Promise<CreatedApiKey>;
  createPlaygroundCredential(
    userId: string,
    workspaceId: string,
  ): Promise<PlaygroundCredentialRecord>;
  createOAuthInferenceCredential(
    owner: AccessTokenInferenceOwner,
  ): Promise<PlaygroundCredentialRecord | undefined>;
  revokeApiKey(
    userId: string,
    workspaceId: string,
    apiKeyId: string,
  ): Promise<void>;
  readLegacyAccessToken(
    secret: string,
    scope?: typeof OAUTH_WORKSPACE_SCOPE | typeof OAUTH_TRAINING_SCOPE,
  ): Promise<AccessTokenInferenceOwner | undefined>;
  authenticateCredential(
    secret: string,
  ): Promise<CredentialOwnerRecord | undefined>;
  // The member a verified access token names, while they may use its workspace.
  authenticateAccessToken(
    owner: AccessTokenOwner,
  ): Promise<CredentialOwnerRecord | undefined>;
  describeAccessToken(owner: AccessTokenOwner): Promise<
    | (CredentialOwnerRecord & {
        workspaceName: string;
        organizationName: string;
        organizationSlug: string;
      })
    | undefined
  >;
  describeCredential(secret: string): Promise<
    | (CredentialOwnerRecord & {
        workspaceName: string;
        organizationName: string;
        organizationSlug: string;
      })
    | undefined
  >;
  selectOAuthWorkspace(
    userId: string,
    sessionId: string,
    workspaceId: string,
  ): Promise<void>;
  requirePlaygroundAccess(userId: string, workspaceId: string): Promise<void>;
  describeTrainingMember(
    userId: string,
    workspaceId: string,
  ): Promise<TrainingMemberRecord>;
  describeMemberWorkspace(
    userId: string,
    workspaceId: string,
  ): Promise<
    TrainingMemberRecord & {
      workspaceName: string;
      organizationName: string;
      organizationSlug: string;
    }
  >;
}

const { digest: _digest, ...apiKeyColumns } = getTableColumns(apiKeys);

const requirePlayground = async (
  database: ControlDatabase,
  userId: string,
  workspaceId: string,
) => {
  const { workspace } = await requireWritableWorkspace(database, {
    userId,
    workspaceId,
  }).catch((error: unknown) => {
    if (error instanceof ControlServiceError && error.code === "forbidden")
      throw new ControlServiceError(
        "forbidden",
        "The playground is unavailable in an archived workspace or a suspended organization.",
      );
    throw error;
  });

  return workspace;
};

export const createWorkspaceApiKeyService = (
  database: ControlDatabase,
  validateEvaluationModel?: (
    id: string,
    options?: { cyberAccess?: boolean },
  ) => Promise<void>,
): WorkspaceApiKeyService => {
  const records = createWorkspaceStore(database);

  // A member's hidden key for one purpose; every call rotates its secret and expiry.
  const createHiddenCredential = async (
    userId: string,
    workspaceId: string,
    name: string,
    notAfter?: Date,
  ): Promise<PlaygroundCredentialRecord> => {
    const workspace = await requirePlayground(database, userId, workspaceId);

    const now = new Date();
    const expiresAt = new Date(
      Math.min(
        now.getTime() + PLAYGROUND_CREDENTIAL_LIFETIME_MS,
        notAfter?.getTime() ?? Infinity,
      ),
    );
    const secret = generateApiKeySecret();
    const digest = apiKeyDigest(secret);

    const apiKey = requireRow(
      await database
        .insert(apiKeys)
        .values({
          id: uuidv7(),
          organizationId: workspace.organizationId,
          workspaceId,
          name,
          digest,
          expiresAt,
          hidden: true,
          createdBy: userId,
          createdAt: now,
          updatedAt: now,
        })
        .onConflictDoUpdate({
          target: [apiKeys.workspaceId, apiKeys.createdBy, apiKeys.name],
          targetWhere: sql`${apiKeys.hidden}`,
          set: { digest, expiresAt, revokedAt: null, updatedAt: now },
        })
        .returning({ id: apiKeys.id }),
      "The hidden key was not saved.",
    );

    return { apiKeyId: apiKey.id, secret, expiresAt };
  };

  const authenticateAccessToken = async (owner: AccessTokenOwner) => {
    let access;
    try {
      access = await requireWritableWorkspace(database, {
        userId: owner.userId,
        workspaceId: owner.workspaceId,
      });
    } catch (error) {
      if (
        error instanceof ControlServiceError &&
        (error.code === "forbidden" || error.code === "not_found")
      )
        return undefined;

      throw error;
    }

    const user = await records.findUser(owner.userId);

    return (
      user && {
        credential: "oauth_token" as const,
        credentialId: null,
        organizationId: access.workspace.organizationId,
        workspaceId: access.workspace.id,
        ...(owner.clientId ? { oauthClientId: owner.clientId } : {}),
        user,
      }
    );
  };

  // Membership and workspace state are checked by each operation, as for a session.
  const authenticateCredential = async (secret: string) => {
    if (secret.startsWith("grad_"))
      return records.findActiveApiKeyOwner(apiKeyDigest(secret), new Date());

    return undefined;
  };

  return {
    async listWorkspaces(userId, organizationId, includeArchived) {
      const membership = await findMembership(database, {
        userId,
        organizationId,
      });
      if (!membership) return [];

      return database
        .select()
        .from(workspaces)
        .where(
          and(
            eq(workspaces.organizationId, organizationId),
            includeArchived ? undefined : isNull(workspaces.archivedAt),
          ),
        )
        .orderBy(asc(workspaces.createdAt), asc(workspaces.id));
    },

    async createWorkspace(userId, organizationId, input) {
      await requireOrganizationAdmin(database, { userId, organizationId });

      const now = new Date();
      const workspace: WorkspaceRecord = {
        id: uuidv7(),
        organizationId,
        name: input.name,
        isDefault: false,
        traceCaptureEnabled: true,
        traceRetentionDays: 180,
        defaultJudgeModel: DEFAULT_EVALUATION_JUDGE,
        archivedAt: null,
        createdAt: now,
        updatedAt: now,
      };

      await database.insert(workspaces).values(workspace);

      return workspace;
    },

    async updateWorkspace(userId, workspaceId, input) {
      const { membership } = await requireWritableWorkspace(database, {
        userId,
        workspaceId,
      });

      if (!isAdmin(membership.role))
        throw new ControlServiceError(
          "forbidden",
          "Only organization admins can manage this workspace.",
        );

      if (input.default_judge_model !== undefined)
        await validateEvaluationModel?.(input.default_judge_model, {
          cyberAccess: membership.organizationCyberAccess,
        });

      return records.update(workspaceId, input);
    },
    async archiveWorkspace(userId, workspaceId) {
      const workspace = await requireWorkspaceEditor(database, {
        userId,
        workspaceId,
      });
      if (workspace.isDefault)
        throw new ControlServiceError(
          "forbidden",
          "The default workspace cannot be deleted.",
        );

      // Archiving deletes the workspace's integrations and their credentials.
      await database.transaction(async (transaction) => {
        await transaction
          .update(workspaces)
          .set({
            archivedAt: new Date(),
            traceCaptureEnabled: false,
            updatedAt: new Date(),
          })
          .where(eq(workspaces.id, workspaceId));
        await deleteWorkspaceIntegrations(transaction, workspaceId);
      });
    },

    async listApiKeys(userId, workspaceId) {
      await requireWorkspaceMembership(database, {
        userId,
        workspaceId,
      });

      return database
        .select(apiKeyColumns)
        .from(apiKeys)
        .where(
          and(eq(apiKeys.workspaceId, workspaceId), eq(apiKeys.hidden, false)),
        )
        .orderBy(asc(apiKeys.createdAt), asc(apiKeys.id));
    },

    async createApiKey(userId, workspaceId, input) {
      const { workspace } = await requireWritableWorkspace(database, {
        userId,
        workspaceId,
      });

      const now = new Date();
      if (input.expiresAt && input.expiresAt <= now) {
        throw new ControlServiceError(
          "forbidden",
          "API-key expiry must be in the future.",
        );
      }

      const secret = generateApiKeySecret();
      const apiKey: ApiKeyRecord = {
        id: uuidv7(),
        organizationId: workspace.organizationId,
        workspaceId,
        name: input.name,
        expiresAt: input.expiresAt,
        revokedAt: null,
        hidden: false,
        scopes: null,
        createdBy: userId,
        createdAt: now,
        updatedAt: now,
      };

      await database
        .insert(apiKeys)
        .values({ ...apiKey, digest: apiKeyDigest(secret) });

      return { apiKey, secret };
    },

    // Signed-in members try models without managing keys. Each member has one
    // hidden key per workspace; every call rotates its secret and expiry.
    createPlaygroundCredential: (userId, workspaceId) =>
      createHiddenCredential(userId, workspaceId, PLAYGROUND_CREDENTIAL_NAME),

    // The gateway takes only API keys, so an OAuth client gets a hidden key of its member's for itself.
    async createOAuthInferenceCredential(input) {
      const owner = await authenticateAccessToken(input);
      if (!owner?.oauthClientId) return undefined;

      if (input.expiresAt.getTime() <= Date.now()) return undefined;

      return createHiddenCredential(
        owner.user.id,
        owner.workspaceId,
        mcpCredentialName(owner.oauthClientId),
        input.expiresAt,
      );
    },

    async revokeApiKey(userId, workspaceId, apiKeyId) {
      const { membership } = await requireWritableWorkspace(database, {
        userId,
        workspaceId,
      });

      const [apiKey] = await database
        .select()
        .from(apiKeys)
        .where(
          and(eq(apiKeys.id, apiKeyId), eq(apiKeys.workspaceId, workspaceId)),
        )
        .limit(1);
      if (!apiKey) {
        throw new ControlServiceError(
          "not_found",
          "The API key was not found.",
        );
      }
      if (!isAdmin(membership.role) && apiKey.createdBy !== userId)
        throw new ControlServiceError(
          "forbidden",
          "Only admins can revoke API keys created by someone else.",
        );

      // Revocation is a row update. The gateway stops accepting the key within
      // its record cache lifetime, so nothing has to be blocked ahead of it.
      if (!apiKey.revokedAt) {
        const revokedAt = new Date();
        await database
          .update(apiKeys)
          .set({ revokedAt, updatedAt: revokedAt })
          .where(eq(apiKeys.id, apiKey.id));
      }
    },

    async requirePlaygroundAccess(userId, workspaceId) {
      await requirePlayground(database, userId, workspaceId);
    },

    // The same rules auth_principals_v1 applies to an API key's creator.
    async describeTrainingMember(userId, workspaceId) {
      const { membership, workspace } = await requireWritableWorkspace(
        database,
        { userId, workspaceId },
      ).catch((error: unknown) => {
        if (error instanceof ControlServiceError && error.code === "forbidden")
          throw new ControlServiceError(
            "forbidden",
            "Training is unavailable in an archived workspace or a suspended organization.",
          );
        throw error;
      });

      return {
        organizationId: workspace.organizationId,
        workspaceId: workspace.id,
        role: membership.role,
      };
    },

    async describeMemberWorkspace(userId, workspaceId) {
      const { membership, workspace } = await requireWritableWorkspace(
        database,
        { userId, workspaceId },
      );
      const names = await records.findWorkspaceNames(workspace.id);
      if (!names)
        throw new ControlServiceError(
          "not_found",
          "The workspace was not found.",
        );

      return {
        organizationId: workspace.organizationId,
        workspaceId: workspace.id,
        role: membership.role,
        ...names,
      };
    },

    async readLegacyAccessToken(secret, scope = OAUTH_WORKSPACE_SCOPE) {
      const digest = createHash("sha256")
        .update(secret.slice(LEGACY_OAUTH_ACCESS_TOKEN_PREFIX.length))
        .digest("base64url");
      return records.findActiveLegacyAccessToken(digest, scope, new Date());
    },
    authenticateCredential,
    authenticateAccessToken,

    async describeAccessToken(input) {
      const owner = await authenticateAccessToken(input);
      const names =
        owner && (await records.findWorkspaceNames(owner.workspaceId));

      return owner && names && { ...owner, ...names };
    },

    async describeCredential(secret) {
      const owner = await authenticateCredential(secret);
      const names =
        owner && (await records.findWorkspaceNames(owner.workspaceId));

      return owner && names && { ...owner, ...names };
    },

    async selectOAuthWorkspace(userId, sessionId, workspaceId) {
      await requireWritableWorkspace(database, { userId, workspaceId });

      const selected = await records.setSessionOAuthWorkspace(
        sessionId,
        userId,
        workspaceId,
      );
      if (!selected)
        throw new ControlServiceError(
          "not_found",
          "The session was not found.",
        );
    },
  };
};
