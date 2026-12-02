import { randomBytes } from "node:crypto";

import type {
  CreateWorkspaceIntegration,
  IntegrationCredentials,
  IntegrationUsage,
  InternalCreateIntegration,
  InternalUpdateIntegration,
  UpdateWorkspaceIntegration,
  WorkspaceIntegrationProvider,
} from "@gradiated/contracts";

import {
  requireWorkspaceEditor,
  requireWorkspaceMembership,
} from "../access.js";
import type { ControlDatabase } from "../db/client.js";
import type { GradIntegrations } from "../training/grad.js";
import type { CredentialsCipher } from "./cipher.js";
import { WorkspaceIntegrationError } from "./errors.js";
import {
  allowedHostsOf,
  checkCredentials,
  integrationHost,
} from "./providers.js";
import {
  createWorkspaceIntegrationStore,
  IntegrationChangedError,
  IntegrationExistsError,
  WorkspaceUnusableError,
  type IntegrationRecordPatch,
  type WorkspaceIntegrationRecord,
} from "./store.js";

export type { WorkspaceIntegrationRecord } from "./store.js";

export interface IntegrationPage<T> {
  data: T[];
  nextCursor: string | null;
}

export interface PublicIntegrationRecord extends WorkspaceIntegrationRecord {
  usedBy: IntegrationUsage;
}

type ListFilter = {
  provider?: WorkspaceIntegrationProvider | undefined;
  cursor?: string | undefined;
  limit: number;
};

/**
 * Integrations on Gradiated Cloud. The console manages them through the
 * user-facing methods; grad reads and changes them through the `internal`
 * ones (its service token is the authorization) and asks for credentials
 * with `resolve`, once per use.
 */
export interface WorkspaceIntegrationService {
  list(
    userId: string,
    workspaceId: string,
    filter: ListFilter,
  ): Promise<IntegrationPage<PublicIntegrationRecord>>;
  get(
    userId: string,
    workspaceId: string,
    name: string,
  ): Promise<PublicIntegrationRecord>;
  create(
    userId: string,
    workspaceId: string,
    input: CreateWorkspaceIntegration,
  ): Promise<PublicIntegrationRecord>;
  // Rotating credentials tells grad, which resumes the sources it paused.
  update(
    userId: string,
    workspaceId: string,
    name: string,
    input: UpdateWorkspaceIntegration,
  ): Promise<PublicIntegrationRecord>;
  // 409 integration_in_use while grad reports anything using it.
  delete(userId: string, workspaceId: string, name: string): Promise<void>;
  internal: {
    list(
      workspaceId: string,
      filter: ListFilter & { name?: string | undefined },
    ): Promise<IntegrationPage<WorkspaceIntegrationRecord>>;
    get(
      workspaceId: string,
      id: string,
    ): Promise<WorkspaceIntegrationRecord | undefined>;
    create(
      workspaceId: string,
      input: InternalCreateIntegration,
    ): Promise<WorkspaceIntegrationRecord>;
    update(
      workspaceId: string,
      id: string,
      input: InternalUpdateIntegration,
    ): Promise<WorkspaceIntegrationRecord | undefined>;
    delete(workspaceId: string, id: string): Promise<boolean>;
    resolve(
      workspaceId: string,
      id: string,
    ): Promise<
      | {
          record: WorkspaceIntegrationRecord;
          credentials: IntegrationCredentials;
        }
      | undefined
    >;
  };
}

// How many `-N` suffixes a generated name tries.
const MAX_NAME_TRIES = 50;
// Waits before the second and third /rotated attempts.
const ROTATED_RETRY_DELAYS_MS = [250, 1_000];

const EMPTY_USAGE: IntegrationUsage = {
  count: 0,
  sources: [],
  imports: [],
  runs: [],
};

export const newIntegrationId = () => `int_${randomBytes(12).toString("hex")}`;

const notFound = (name: string) =>
  new WorkspaceIntegrationError(
    404,
    "integration_not_found",
    `Integration '${name}' was not found.`,
  );

const exists = (name: string) =>
  new WorkspaceIntegrationError(
    409,
    "integration_exists",
    `An integration named '${name}' already exists in this workspace.`,
  );

const changed = (name: string) =>
  new WorkspaceIntegrationError(
    409,
    "integration_changed",
    `Integration '${name}' changed (host or credentials) since it was read; read it again and retry.`,
  );

const trainingUnavailable = (message: string, cause?: unknown) =>
  new WorkspaceIntegrationError(
    503,
    "training_unavailable",
    message,
    undefined,
    cause,
  );

// Anything grad lists counts, whatever its count says.
const inUse = (usage: IntegrationUsage) =>
  usage.count > 0 ||
  usage.sources.length > 0 ||
  usage.imports.length > 0 ||
  usage.runs.length > 0;

const hasCredentials = (credentials: IntegrationCredentials) =>
  Object.values(credentials).some(
    (value) => value !== undefined && value !== "",
  );

const describeUsage = (usage: IntegrationUsage) =>
  [
    usage.sources.length > 0
      ? `sources ${usage.sources.map((source) => `${source.id} (dataset ${source.dataset})`).join(", ")}`
      : null,
    usage.imports.length > 0
      ? `imports ${usage.imports.map((item) => item.id).join(", ")}`
      : null,
    usage.runs.length > 0
      ? `runs ${usage.runs.map((run) => run.name).join(", ")}`
      : null,
  ]
    .filter((part) => part !== null)
    .join("; ");

export const createWorkspaceIntegrationService = (
  database: ControlDatabase,
  options: {
    cipher: CredentialsCipher | null;
    // Unset where no grad runs (local development): nothing uses integrations.
    grad?: GradIntegrations | undefined;
    rotatedRetryDelaysMs?: readonly number[];
    sleep?: (ms: number) => Promise<void>;
  },
): WorkspaceIntegrationService => {
  const store = createWorkspaceIntegrationStore(database);
  const { grad } = options;
  const retryDelays = options.rotatedRetryDelaysMs ?? ROTATED_RETRY_DELAYS_MS;
  const sleep =
    options.sleep ??
    ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));

  const cipher = (): CredentialsCipher => {
    if (!options.cipher)
      throw new WorkspaceIntegrationError(
        503,
        "integrations_unavailable",
        "Integration credentials can't be stored: the API has no encryption key configured.",
      );

    return options.cipher;
  };

  // Without grad (local development) nothing can use an integration;
  // deleting one still needs grad's answer.
  const usage = async (
    workspaceId: string,
    id: string,
    { required = false } = {},
  ) => {
    if (!grad) {
      if (!required) return EMPTY_USAGE;
      throw trainingUnavailable(
        "The training service is not configured, so what uses this integration is unknown.",
      );
    }
    try {
      return await grad.usage(workspaceId, id);
    } catch (error) {
      throw trainingUnavailable(
        "The training service is unavailable, so what uses this integration is unknown. Try again shortly.",
        error,
      );
    }
  };

  const withUsage = async (
    record: WorkspaceIntegrationRecord,
  ): Promise<PublicIntegrationRecord> => ({
    ...record,
    usedBy: await usage(record.workspaceId, record.id),
  });

  // grad resumes the sources it paused for this integration; idempotent, so retried.
  const notifyRotated = async (workspaceId: string, id: string) => {
    if (!grad) return;
    let failure: unknown;
    for (let attempt = 0; attempt <= retryDelays.length; attempt += 1) {
      if (attempt > 0) await sleep(retryDelays[attempt - 1] ?? 0);
      try {
        await grad.rotated(workspaceId, id);
        return;
      } catch (error) {
        failure = error;
      }
    }
    throw trainingUnavailable(
      "The new credentials are saved, but the training service could not be told to resume the sources that use them. Send the same update again shortly.",
      failure,
    );
  };

  const load = async (workspaceId: string, name: string) => {
    const record = await store.getByName(workspaceId, name);
    if (!record) throw notFound(name);

    return record;
  };

  const open = async (workspaceId: string, id: string) => {
    const found = await store.getSealed(workspaceId, id);
    if (!found) return undefined;

    return {
      record: found.record,
      credentials: await cipher().open(workspaceId, id, found.sealed),
    };
  };

  const insert = async (
    workspaceId: string,
    input: {
      id: string;
      name: string;
      provider: WorkspaceIntegrationProvider;
      host: string;
      allowedHosts: string[];
      credentials: IntegrationCredentials;
    },
  ) => {
    const sealed = await cipher().seal(
      workspaceId,
      input.id,
      input.credentials,
    );
    try {
      return await store.insert({
        ...input,
        workspaceId,
        sealed,
        now: new Date(),
      });
    } catch (error) {
      if (error instanceof WorkspaceUnusableError)
        throw new WorkspaceIntegrationError(
          404,
          "workspace_not_found",
          `Workspace '${workspaceId}' does not exist or is archived.`,
        );
      throw error;
    }
  };

  return {
    async list(userId, workspaceId, filter) {
      await requireWorkspaceMembership(database, { userId, workspaceId });
      const page = await store.list(workspaceId, filter, filter);

      return {
        data: await Promise.all(page.data.map(withUsage)),
        nextCursor: page.nextCursor,
      };
    },

    async get(userId, workspaceId, name) {
      await requireWorkspaceMembership(database, { userId, workspaceId });

      return withUsage(await load(workspaceId, name));
    },

    async create(userId, workspaceId, input) {
      await requireWorkspaceEditor(database, { userId, workspaceId });
      const host = integrationHost(input.provider, input.host);
      const fields = {
        provider: input.provider,
        host,
        allowedHosts: allowedHostsOf(host),
        credentials: checkCredentials(input.provider, input.credentials ?? {}),
      };
      const created = async (name: string) => ({
        ...(await insert(workspaceId, {
          ...fields,
          id: newIntegrationId(),
          name,
        })),
        // A new integration has a new id, so nothing uses it yet.
        usedBy: EMPTY_USAGE,
      });

      if (input.name !== undefined) {
        try {
          return await created(input.name);
        } catch (error) {
          if (error instanceof IntegrationExistsError) throw exists(input.name);
          throw error;
        }
      }
      for (let n = 1; n <= MAX_NAME_TRIES; n += 1) {
        const name = n === 1 ? input.provider : `${input.provider}-${n}`;
        try {
          return await created(name);
        } catch (error) {
          if (!(error instanceof IntegrationExistsError)) throw error;
        }
      }
      throw new WorkspaceIntegrationError(
        409,
        "integration_exists",
        `Too many '${input.provider}' integrations; pass a name.`,
      );
    },

    async update(userId, workspaceId, name, input) {
      await requireWorkspaceEditor(database, { userId, workspaceId });
      const named = await load(workspaceId, name);
      const host =
        input.host === undefined
          ? named.host
          : integrationHost(named.provider, input.host);
      const given = checkCredentials(
        named.provider,
        input.credentials ?? {},
        true,
      );
      // `credentials: {}` changes nothing, like leaving them out.
      const rotating = Object.keys(given).length > 0;
      // New credentials name the host they are for, so a retry after someone
      // else moved the integration can't attach them to the new host.
      if (rotating && input.host === undefined)
        throw new WorkspaceIntegrationError(
          422,
          "integration_host_required",
          "Send the integration's host with its new credentials: the host they are for.",
        );
      // Nothing changes: keep the last test's status and error.
      if (host === named.host && !rotating) return withUsage(named);

      // Read the host and credentials together; the write below only lands
      // if neither changed since, so credentials always match their host.
      const found = await store.getSealed(workspaceId, named.id);
      if (!found) throw notFound(name);
      const { record } = found;
      if (record.version !== named.version) throw changed(name);
      const current = await cipher().open(workspaceId, record.id, found.sealed);
      const hostChanged = host !== record.host;

      if (hostChanged && !rotating && hasCredentials(current))
        throw new WorkspaceIntegrationError(
          422,
          "integration_credentials_required",
          `Moving integration '${name}' to another host needs its credentials again, in the same request, so they are never sent to a host they weren't given for.`,
        );
      // A new host gets only what this request sent; the same host keeps
      // the fields it left out.
      const credentials = checkCredentials(
        record.provider,
        hostChanged ? given : { ...current, ...given },
      );
      const patch: IntegrationRecordPatch = {
        status: "untested",
        lastError: null,
        sealed: await cipher().seal(workspaceId, record.id, credentials),
        ...(hostChanged ? { host, allowedHosts: allowedHostsOf(host) } : {}),
      };

      let updated: WorkspaceIntegrationRecord | undefined;
      try {
        updated = await store.update(
          workspaceId,
          record.id,
          patch,
          record.version,
        );
      } catch (error) {
        if (error instanceof IntegrationChangedError) throw changed(name);
        throw error;
      }
      if (!updated) throw notFound(name);
      if (rotating) await notifyRotated(workspaceId, record.id);

      return withUsage(updated);
    },

    async delete(userId, workspaceId, name) {
      await requireWorkspaceEditor(database, { userId, workspaceId });
      const record = await load(workspaceId, name);
      const usedBy = await usage(workspaceId, record.id, { required: true });
      if (inUse(usedBy))
        throw new WorkspaceIntegrationError(
          409,
          "integration_in_use",
          `Integration '${name}' is used by ${describeUsage(usedBy) || `${usedBy.count} items`}; remove those first (or wait for the imports and runs to finish).`,
          usedBy,
        );
      if (!(await store.delete(workspaceId, record.id))) throw notFound(name);
    },

    internal: {
      list: (workspaceId, filter) => store.list(workspaceId, filter, filter),

      get: (workspaceId, id) => store.get(workspaceId, id),

      async create(workspaceId, input) {
        try {
          return await insert(workspaceId, {
            id: input.id ?? newIntegrationId(),
            name: input.name,
            provider: input.provider,
            host: input.host,
            allowedHosts: allowedHostsOf(input.host),
            credentials: checkCredentials(input.provider, input.credentials),
          });
        } catch (error) {
          if (error instanceof IntegrationExistsError) throw exists(input.name);
          throw error;
        }
      },

      async update(workspaceId, id, input) {
        if (
          (input.status === "ok" || input.status === "failing") &&
          !input.last_checked_at
        )
          throw new WorkspaceIntegrationError(
            422,
            "validation_failed",
            "A connection-test status needs last_checked_at.",
          );
        const record = await store.get(workspaceId, id);
        if (!record) return undefined;
        if (
          input.host !== undefined &&
          input.host !== record.host &&
          input.credentials === undefined
        )
          throw new WorkspaceIntegrationError(
            422,
            "integration_credentials_required",
            `Moving integration '${record.name}' to another host needs its credentials in the same request.`,
          );
        try {
          return await store.update(
            workspaceId,
            id,
            {
              // allowed_hosts always follow the host written with them.
              ...(input.host !== undefined
                ? { host: input.host, allowedHosts: allowedHostsOf(input.host) }
                : {}),
              ...(input.credentials !== undefined
                ? {
                    sealed: await cipher().seal(
                      workspaceId,
                      id,
                      // The full set: it replaces the stored one.
                      checkCredentials(record.provider, input.credentials),
                    ),
                  }
                : {}),
              // A new host or new credentials are untested until grad says otherwise.
              ...((input.host !== undefined && input.host !== record.host) ||
              input.credentials !== undefined
                ? { status: "untested" as const, lastError: null }
                : {}),
              ...(input.status !== undefined ? { status: input.status } : {}),
              // A passing test leaves no error behind.
              ...(input.status === "ok" ? { lastError: null } : {}),
              ...(input.last_error !== undefined
                ? { lastError: input.last_error }
                : {}),
              ...(input.last_checked_at !== undefined
                ? {
                    lastCheckedAt:
                      input.last_checked_at === null
                        ? null
                        : new Date(input.last_checked_at),
                  }
                : {}),
            },
            input.version,
          );
        } catch (error) {
          if (error instanceof IntegrationChangedError)
            throw changed(record.name);
          throw error;
        }
      },

      delete: (workspaceId, id) => store.delete(workspaceId, id),

      resolve: (workspaceId, id) => open(workspaceId, id),
    },
  };
};
