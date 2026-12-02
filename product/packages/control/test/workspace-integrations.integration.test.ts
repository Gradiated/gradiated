import { randomBytes } from "node:crypto";

import type { IntegrationUsage } from "@gradiated/contracts";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { ControlServiceError } from "../src/errors.js";
import { organizationMembers, integrations } from "../src/db/schema/index.js";
import type { GradIntegrations } from "../src/training/grad.js";
import {
  createCredentialsCipher,
  type KeyWrapper,
} from "../src/workspace-integrations/cipher.js";
import {
  createWorkspaceIntegrationService,
  type WorkspaceIntegrationService,
} from "../src/workspace-integrations/service.js";
import { createWorkspaceApiKeyService } from "../src/workspaces/service.js";
import { seedMember, seedUser } from "./support/fixtures.js";
import { createTestDatabase, type TestDatabase } from "./support/postgres.js";

// Fake values only: they must never look like a real provider key.
const PUBLIC_KEY = "pk-lf-test-public";
const SECRET_KEY = "sk-lf-test-secret-do-not-log";
const localKey = randomBytes(32).toString("base64");

const unused: IntegrationUsage = {
  count: 0,
  sources: [],
  imports: [],
  runs: [],
};
const usedBySource: IntegrationUsage = {
  count: 1,
  sources: [{ id: "src_0123456789abcdef01234567", dataset: "support-chats" }],
  imports: [],
  runs: [],
};

const gradDown = () =>
  new ControlServiceError(
    "unavailable",
    "The training service is unavailable.",
  );

const fakeGrad = (overrides: Partial<GradIntegrations> = {}) => ({
  usage: vi.fn<GradIntegrations["usage"]>(async () => unused),
  rotated: vi.fn<GradIntegrations["rotated"]>(async () => undefined),
  ...overrides,
});

// An in-memory KMS: wraps data keys with a key of its own and checks the context.
const fakeKms = () => {
  const master = randomBytes(32);
  const contexts: Record<string, string>[] = [];
  const wrap = (key: Buffer, context: Record<string, string>) =>
    Buffer.concat([
      Buffer.from(JSON.stringify(context)),
      Buffer.from("|"),
      Buffer.from(key.map((byte, index) => byte ^ (master[index] ?? 0))),
    ]);
  const kms: KeyWrapper = {
    async generateDataKey(_keyId, context) {
      contexts.push(context);
      const plaintext = randomBytes(32);

      return {
        plaintext: Buffer.from(plaintext),
        wrapped: wrap(plaintext, context),
      };
    },
    async unwrap(wrapped, context) {
      contexts.push(context);
      const at = wrapped.indexOf("|");
      if (wrapped.subarray(0, at).toString() !== JSON.stringify(context))
        throw new Error("InvalidCiphertextException");

      return Buffer.from(
        wrapped
          .subarray(at + 1)
          .map((byte, index) => byte ^ (master[index] ?? 0)),
      );
    },
  };

  return { kms, contexts };
};

describe("workspace integrations", () => {
  let db: TestDatabase;

  beforeAll(async () => {
    db = await createTestDatabase();
  });
  afterAll(() => db.dispose());

  const serviceWith = (
    // null: no grad configured.
    grad: GradIntegrations | null = fakeGrad(),
    cipher = createCredentialsCipher({ localKey }),
  ): WorkspaceIntegrationService =>
    createWorkspaceIntegrationService(db.database, {
      cipher,
      grad: grad ?? undefined,
      rotatedRetryDelaysMs: [0, 0],
      sleep: async () => undefined,
    });

  const admin = () => seedMember(db.database, { role: "admin" });

  const rawRow = async (id: string) => {
    const [row] = await db.database
      .select()
      .from(integrations)
      .where(eq(integrations.id, id));

    return row;
  };

  const langfuse = {
    provider: "langfuse" as const,
    credentials: { public_key: PUBLIC_KEY, secret_key: SECRET_KEY },
  };

  it("stores credentials encrypted and returns them only through resolve", async () => {
    const service = serviceWith();
    const { userId, workspaceId } = await admin();

    const created = await service.create(userId, workspaceId, langfuse);
    expect(created).toMatchObject({
      name: "langfuse",
      provider: "langfuse",
      host: "https://cloud.langfuse.com",
      status: "pending",
      usedBy: unused,
    });
    expect(created.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(JSON.stringify(created)).not.toContain(SECRET_KEY);

    const row = await rawRow(created.id);
    expect(row?.credentialsKeyId).toMatch(/^local:/);
    expect(row?.credentialsWrappedKey).toBeNull();
    const stored = Buffer.concat([
      row?.credentialsNonce ?? Buffer.alloc(0),
      row?.credentialsCiphertext ?? Buffer.alloc(0),
    ]);
    expect(stored.includes(Buffer.from(SECRET_KEY))).toBe(false);
    expect(stored.includes(Buffer.from(PUBLIC_KEY))).toBe(false);

    await expect(
      service.internal.resolve(workspaceId, created.id),
    ).resolves.toMatchObject({
      record: { id: created.id, host: "https://cloud.langfuse.com" },
      credentials: langfuse.credentials,
    });
  });

  it("binds a ciphertext to its workspace and integration", async () => {
    const service = serviceWith();
    const { userId, workspaceId } = await admin();
    const first = await service.create(userId, workspaceId, langfuse);
    const second = await service.create(userId, workspaceId, {
      ...langfuse,
      credentials: { public_key: "pk-lf-other", secret_key: "sk-lf-other" },
    });
    expect(second.name).toBe("langfuse-2");

    const sealed = await rawRow(first.id);
    await db.database
      .update(integrations)
      .set({
        credentialsNonce: sealed?.credentialsNonce,
        credentialsCiphertext: sealed?.credentialsCiphertext,
      })
      .where(eq(integrations.id, second.id));

    await expect(
      service.internal.resolve(workspaceId, second.id),
    ).rejects.toThrow();
  });

  it("wraps a fresh data key per seal with KMS and the ids as context", async () => {
    const { kms, contexts } = fakeKms();
    const service = serviceWith(
      fakeGrad(),
      createCredentialsCipher({ kmsKeyId: "alias/test-integrations", kms }),
    );
    const { userId, workspaceId } = await admin();

    const created = await service.create(userId, workspaceId, {
      provider: "huggingface",
      credentials: { token: "hf_test_token" },
    });
    const row = await rawRow(created.id);
    expect(row?.credentialsKeyId).toBe("kms:alias/test-integrations");
    expect(row?.credentialsWrappedKey).toBeInstanceOf(Buffer);
    expect(contexts[0]).toEqual({
      gradiated_workspace: workspaceId,
      gradiated_integration: created.id,
    });

    await expect(
      service.internal.resolve(workspaceId, created.id),
    ).resolves.toMatchObject({ credentials: { token: "hf_test_token" } });
  });

  it("answers 503 when no encryption key is configured", async () => {
    const service = serviceWith(fakeGrad(), null);
    const { userId, workspaceId } = await admin();

    await expect(
      service.create(userId, workspaceId, langfuse),
    ).rejects.toMatchObject({ status: 503, code: "integrations_unavailable" });
  });

  it("validates hosts and credentials like grad", async () => {
    const service = serviceWith();
    const { userId, workspaceId } = await admin();

    await expect(
      service.create(userId, workspaceId, { provider: "phoenix" }),
    ).rejects.toMatchObject({ status: 422, code: "integration_host_required" });
    await expect(
      service.create(userId, workspaceId, {
        provider: "mlflow",
        host: "https://169.254.169.254/latest",
      }),
    ).rejects.toMatchObject({ status: 422, code: "integration_host_invalid" });
    await expect(
      service.create(userId, workspaceId, {
        provider: "mlflow",
        host: "https://10.0.0.5:5000",
      }),
    ).rejects.toMatchObject({ code: "integration_host_invalid" });
    await expect(
      service.create(userId, workspaceId, {
        provider: "mlflow",
        host: "http://mlflow.example.com",
      }),
    ).rejects.toMatchObject({ code: "integration_host_invalid" });
    await expect(
      service.create(userId, workspaceId, {
        provider: "huggingface",
        host: "https://example.com",
        credentials: { token: "hf_x" },
      }),
    ).rejects.toMatchObject({ code: "integration_host_invalid" });
    await expect(
      service.create(userId, workspaceId, {
        provider: "langfuse",
        credentials: { public_key: PUBLIC_KEY },
      }),
    ).rejects.toMatchObject({ code: "integration_credentials_invalid" });
    await expect(
      service.create(userId, workspaceId, {
        provider: "wandb",
        credentials: { token: "x" },
      }),
    ).rejects.toMatchObject({ code: "integration_credentials_invalid" });

    const mlflow = await service.create(userId, workspaceId, {
      provider: "mlflow",
      name: "tracking",
      host: "https://mlflow.example.com:8443/",
    });
    expect(mlflow).toMatchObject({
      host: "https://mlflow.example.com:8443",
    });
    await expect(
      service.create(userId, workspaceId, {
        provider: "mlflow",
        name: "tracking",
        host: "https://mlflow.example.com",
      }),
    ).rejects.toMatchObject({ status: 409, code: "integration_exists" });
  });

  it("lets members read and only admins write", async () => {
    const service = serviceWith();
    const { userId, organizationId, workspaceId } = await admin();
    await service.create(userId, workspaceId, langfuse);
    const memberId = await seedUser(db.database);
    await db.database.insert(organizationMembers).values({
      organizationId,
      userId: memberId,
      role: "member",
      status: "active",
    });
    const outsider = await admin();

    await expect(
      service.list(memberId, workspaceId, { limit: 50 }),
    ).resolves.toMatchObject({ data: [{ name: "langfuse" }] });
    await expect(
      service.get(memberId, workspaceId, "langfuse"),
    ).resolves.toMatchObject({ name: "langfuse" });
    await expect(
      service.create(memberId, workspaceId, { ...langfuse, name: "mine" }),
    ).rejects.toMatchObject({ code: "forbidden" });
    await expect(
      service.update(memberId, workspaceId, "langfuse", {
        credentials: { secret_key: "sk-new" },
      }),
    ).rejects.toMatchObject({ code: "forbidden" });
    await expect(
      service.delete(memberId, workspaceId, "langfuse"),
    ).rejects.toMatchObject({ code: "forbidden" });
    await expect(
      service.list(outsider.userId, workspaceId, { limit: 50 }),
    ).rejects.toMatchObject({ code: "not_found" });
  });

  it("pages integrations by name", async () => {
    const service = serviceWith();
    const { userId, workspaceId } = await admin();
    for (const name of ["c", "a", "b"])
      await service.create(userId, workspaceId, {
        provider: "wandb",
        name,
        credentials: { api_key: `wandb-${name}` },
      });

    const first = await service.list(userId, workspaceId, { limit: 2 });
    expect(first.data.map((item) => item.name)).toEqual(["a", "b"]);
    const second = await service.list(userId, workspaceId, {
      limit: 2,
      cursor: first.nextCursor ?? undefined,
    });
    expect(second).toMatchObject({ data: [{ name: "c" }], nextCursor: null });
    await expect(
      service.list(userId, workspaceId, { limit: 50, provider: "langfuse" }),
    ).resolves.toMatchObject({ data: [] });
  });

  it("rotates credentials, keeps fields left out and tells grad", async () => {
    const grad = fakeGrad();
    const service = serviceWith(grad);
    const { userId, workspaceId } = await admin();
    const created = await service.create(userId, workspaceId, langfuse);
    await service.internal.update(workspaceId, created.id, {
      version: created.version,
      status: "failing",
      last_error: "401 from Langfuse",
      last_checked_at: "2026-12-02T10:00:00.000Z",
    });

    for (const unchanged of [
      { host: "https://cloud.langfuse.com" },
      { credentials: {} },
      {},
    ])
      await expect(
        service.update(userId, workspaceId, "langfuse", unchanged),
      ).resolves.toMatchObject({
        status: "failing",
        lastError: "401 from Langfuse",
      });
    expect(grad.rotated).not.toHaveBeenCalled();

    const updated = await service.update(userId, workspaceId, "langfuse", {
      host: "https://cloud.langfuse.com",
      credentials: { secret_key: "sk-lf-rotated" },
    });

    expect(updated).toMatchObject({ status: "pending", lastError: null });
    expect(grad.rotated).toHaveBeenCalledExactlyOnceWith(
      workspaceId,
      created.id,
    );
    await expect(
      service.internal.resolve(workspaceId, created.id),
    ).resolves.toMatchObject({
      credentials: { public_key: PUBLIC_KEY, secret_key: "sk-lf-rotated" },
    });
  });

  it("does not tell grad about a change without credentials", async () => {
    const grad = fakeGrad();
    const service = serviceWith(grad);
    const { userId, workspaceId } = await admin();
    await service.create(userId, workspaceId, {
      provider: "phoenix",
      host: "https://phoenix.example.com",
    });

    const moved = await service.update(userId, workspaceId, "phoenix", {
      host: "https://phoenix2.example.com",
    });

    expect(moved).toMatchObject({
      host: "https://phoenix2.example.com",
    });
    expect(grad.rotated).not.toHaveBeenCalled();
  });

  it("needs every credential again to move to another host", async () => {
    const service = serviceWith();
    const { userId, workspaceId } = await admin();
    await service.create(userId, workspaceId, langfuse);

    await expect(
      service.update(userId, workspaceId, "langfuse", {
        host: "https://langfuse.example.com",
      }),
    ).rejects.toMatchObject({
      status: 422,
      code: "integration_credentials_required",
    });
    await expect(
      service.update(userId, workspaceId, "langfuse", {
        host: "https://langfuse.example.com",
        credentials: { secret_key: "sk-only" },
      }),
    ).rejects.toMatchObject({ code: "integration_credentials_invalid" });

    const moved = await service.update(userId, workspaceId, "langfuse", {
      host: "https://langfuse.example.com",
      credentials: { public_key: "pk-new", secret_key: "sk-new" },
    });
    expect(moved.host).toBe("https://langfuse.example.com");
  });

  it("retries grad after a rotation and answers 503 with the credentials saved", async () => {
    const rotated = vi.fn<GradIntegrations["rotated"]>(async () => {
      throw gradDown();
    });
    const grad = fakeGrad({ rotated });
    const service = serviceWith(grad);
    const { userId, workspaceId } = await admin();
    const created = await service.create(userId, workspaceId, langfuse);

    await expect(
      service.update(userId, workspaceId, "langfuse", {
        host: "https://cloud.langfuse.com",
        credentials: { secret_key: "sk-lf-saved" },
      }),
    ).rejects.toMatchObject({ status: 503, code: "training_unavailable" });
    expect(grad.rotated).toHaveBeenCalledTimes(3);
    await expect(
      service.internal.resolve(workspaceId, created.id),
    ).resolves.toMatchObject({ credentials: { secret_key: "sk-lf-saved" } });

    rotated.mockResolvedValueOnce(undefined);
    await expect(
      service.update(userId, workspaceId, "langfuse", {
        host: "https://cloud.langfuse.com",
        credentials: { secret_key: "sk-lf-saved" },
      }),
    ).resolves.toMatchObject({ name: "langfuse" });
    expect(grad.rotated).toHaveBeenCalledTimes(4);
  });

  it("refuses to delete an integration grad reports in use", async () => {
    const grad = fakeGrad({
      usage: vi.fn<GradIntegrations["usage"]>(async () => usedBySource),
    });
    const service = serviceWith(grad);
    const { userId, workspaceId } = await admin();
    const created = await service.create(userId, workspaceId, langfuse);

    const error = await service
      .delete(userId, workspaceId, "langfuse")
      .catch((caught: unknown) => caught);

    expect(error).toMatchObject({
      status: 409,
      code: "integration_in_use",
      usedBy: usedBySource,
    });
    expect((error as Error).message).toContain("support-chats");
    expect(grad.usage).toHaveBeenCalledWith(workspaceId, created.id);
    expect(await rawRow(created.id)).toBeDefined();
    await expect(
      service.get(userId, workspaceId, "langfuse"),
    ).resolves.toMatchObject({ usedBy: usedBySource });
  });

  it("keeps the integration when grad can't say what uses it", async () => {
    const service = serviceWith(
      fakeGrad({
        usage: vi.fn<GradIntegrations["usage"]>(async () => {
          throw gradDown();
        }),
      }),
    );
    const { userId, workspaceId } = await admin();
    const created = await service.create(userId, workspaceId, langfuse);

    await expect(
      service.delete(userId, workspaceId, "langfuse"),
    ).rejects.toMatchObject({ status: 503, code: "training_unavailable" });
    await expect(
      service.list(userId, workspaceId, { limit: 50 }),
    ).rejects.toMatchObject({ status: 503, code: "training_unavailable" });
    expect(await rawRow(created.id)).toBeDefined();
  });

  it("deletes an unused integration and its credentials", async () => {
    const service = serviceWith();
    const { userId, workspaceId } = await admin();
    const created = await service.create(userId, workspaceId, langfuse);

    await service.delete(userId, workspaceId, "langfuse");

    expect(await rawRow(created.id)).toBeUndefined();
    await expect(
      service.internal.resolve(workspaceId, created.id),
    ).resolves.toBeUndefined();
    await expect(
      service.delete(userId, workspaceId, "langfuse"),
    ).rejects.toMatchObject({ status: 404, code: "integration_not_found" });
  });

  it("deletes a workspace's integrations when the workspace is archived", async () => {
    const service = serviceWith();
    const workspaces = createWorkspaceApiKeyService(db.database);
    const { userId, workspaceId } = await admin();
    const kept = await admin();
    const created = await service.create(userId, workspaceId, langfuse);
    const other = await service.create(kept.userId, kept.workspaceId, langfuse);

    await workspaces.archiveWorkspace(userId, workspaceId);

    expect(await rawRow(created.id)).toBeUndefined();
    expect(await rawRow(other.id)).toBeDefined();
    await expect(
      service.internal.create(workspaceId, {
        name: "langfuse",
        provider: "langfuse",
        host: "https://cloud.langfuse.com",
        credentials: langfuse.credentials,
      }),
    ).rejects.toMatchObject({ status: 404, code: "workspace_not_found" });
  });

  it("serves grad's internal calls", async () => {
    const service = serviceWith();
    const { workspaceId } = await admin();
    const created = await service.internal.create(workspaceId, {
      name: "langfuse-prod",
      provider: "langfuse",
      host: "https://cloud.langfuse.com",
      credentials: langfuse.credentials,
    });
    const { id } = created;
    expect(created).toMatchObject({ status: "pending" });
    expect((await rawRow(id))?.createdBy).toBeNull();
    await expect(
      service.internal.create(workspaceId, {
        name: "langfuse-prod",
        provider: "langfuse",
        host: "https://cloud.langfuse.com",
        credentials: langfuse.credentials,
      }),
    ).rejects.toMatchObject({ status: 409, code: "integration_exists" });

    await expect(
      service.internal.list(workspaceId, { limit: 1, name: "langfuse-prod" }),
    ).resolves.toMatchObject({ data: [{ id }], nextCursor: null });

    const tested = await service.internal.update(workspaceId, id, {
      version: created.version,
      status: "active",
      last_error: null,
      last_checked_at: "2026-12-02T11:00:00.000Z",
      credentials: { public_key: "pk-2", secret_key: "sk-2" },
    });
    expect(tested).toMatchObject({
      status: "active",
      lastCheckedAt: new Date("2026-12-02T11:00:00.000Z"),
    });
    await expect(
      service.internal.resolve(workspaceId, id),
    ).resolves.toMatchObject({
      credentials: { public_key: "pk-2", secret_key: "sk-2" },
    });

    await expect(service.internal.delete(workspaceId, id)).resolves.toBe(true);
    await expect(
      service.internal.get(workspaceId, id),
    ).resolves.toBeUndefined();
    await expect(
      service.internal.update(workspaceId, id, {
        version: created.version,
        status: "active",
        last_checked_at: "2026-12-02T13:00:00.000Z",
      }),
    ).resolves.toBeUndefined();
  });

  it("reads without grad but refuses to delete", async () => {
    const service = serviceWith(null);
    const { userId, workspaceId } = await admin();
    await service.create(userId, workspaceId, langfuse);

    await expect(
      service.update(userId, workspaceId, "langfuse", {
        host: "https://cloud.langfuse.com",
        credentials: { secret_key: "sk-new" },
      }),
    ).resolves.toMatchObject({ usedBy: unused });
    await expect(
      service.delete(userId, workspaceId, "langfuse"),
    ).rejects.toMatchObject({ status: 503, code: "training_unavailable" });
  });
  it("refuses a credential write when the host or credentials changed meanwhile", async () => {
    const base = createCredentialsCipher({ localKey });
    let interleave: (() => Promise<unknown>) | undefined;
    const cipher = base && {
      seal: base.seal,
      async open(...args: Parameters<typeof base.open>) {
        const opened = await base.open(...args);
        const write = interleave;
        interleave = undefined;
        await write?.();

        return opened;
      },
    };
    const grad = fakeGrad();
    const service = serviceWith(grad, cipher);
    const { userId, workspaceId } = await admin();
    const created = await service.create(userId, workspaceId, langfuse);

    // A host move lands between this rotation's read and its write.
    interleave = () =>
      service.internal.update(workspaceId, created.id, {
        version: created.version,
        host: "https://langfuse.example.com",
        credentials: { public_key: "pk-moved", secret_key: "sk-moved" },
      });
    await expect(
      service.update(userId, workspaceId, "langfuse", {
        host: "https://cloud.langfuse.com",
        credentials: { secret_key: "sk-for-old-host" },
      }),
    ).rejects.toMatchObject({ status: 409, code: "integration_changed" });
    expect(grad.rotated).not.toHaveBeenCalled();
    await expect(
      service.internal.resolve(workspaceId, created.id),
    ).resolves.toMatchObject({
      record: { host: "https://langfuse.example.com" },
      credentials: { public_key: "pk-moved", secret_key: "sk-moved" },
    });
  });

  it("takes only complete credential sets from grad", async () => {
    const service = serviceWith();
    const { userId, workspaceId } = await admin();
    const created = await service.create(userId, workspaceId, langfuse);

    await expect(
      service.internal.update(workspaceId, created.id, {
        version: created.version,
        credentials: { secret_key: "sk-only" },
      }),
    ).rejects.toMatchObject({ code: "integration_credentials_invalid" });
    await expect(
      service.internal.resolve(workspaceId, created.id),
    ).resolves.toMatchObject({ credentials: langfuse.credentials });
  });
  it("refuses grad writes based on a stale version", async () => {
    const service = serviceWith();
    const { userId, workspaceId } = await admin();
    const created = await service.create(userId, workspaceId, langfuse);

    // The console moves the host while grad still holds the old version.
    const moved = await service.update(userId, workspaceId, "langfuse", {
      host: "https://langfuse.example.com",
      credentials: { public_key: "pk-moved", secret_key: "sk-moved" },
    });
    expect(moved.version).not.toBe(created.version);

    await expect(
      service.internal.update(workspaceId, created.id, {
        version: created.version,
        credentials: { public_key: "pk-old", secret_key: "sk-for-old-host" },
      }),
    ).rejects.toMatchObject({ status: 409, code: "integration_changed" });
    // A connection test of the old configuration doesn't overwrite the status.
    await expect(
      service.internal.update(workspaceId, created.id, {
        version: created.version,
        status: "active",
        last_checked_at: "2026-12-02T12:00:00.000Z",
      }),
    ).rejects.toMatchObject({ code: "integration_changed" });
    await expect(
      service.internal.resolve(workspaceId, created.id),
    ).resolves.toMatchObject({
      record: { host: "https://langfuse.example.com", status: "pending" },
      credentials: { public_key: "pk-moved", secret_key: "sk-moved" },
    });

    // A status-only write keeps the version; credentials change it.
    const tested = await service.internal.update(workspaceId, created.id, {
      version: moved.version,
      status: "active",
      last_checked_at: "2026-12-02T13:00:00.000Z",
    });
    expect(tested?.version).toBe(moved.version);
  });
  it("treats any usage grad lists as in use, whatever its count", async () => {
    const service = serviceWith(
      fakeGrad({
        usage: vi.fn<GradIntegrations["usage"]>(async () => ({
          ...usedBySource,
          count: 0,
        })),
      }),
    );
    const { userId, workspaceId } = await admin();
    const created = await service.create(userId, workspaceId, langfuse);

    await expect(
      service.delete(userId, workspaceId, "langfuse"),
    ).rejects.toMatchObject({ status: 409, code: "integration_in_use" });
    expect(await rawRow(created.id)).toBeDefined();
  });
  it("never lets an integration land in a workspace being archived", async () => {
    const service = serviceWith();
    const { workspaceId } = await admin();
    const archive = await db.pool.connect();
    try {
      await archive.query("begin");
      await archive.query(
        "update workspaces set archived_at = now() where id = $1",
        [workspaceId],
      );
      // Settled from the start, so its rejection is never unhandled.
      const created = Promise.allSettled([
        service.internal.create(workspaceId, {
          name: "langfuse",
          provider: "langfuse",
          host: "https://cloud.langfuse.com",
          credentials: langfuse.credentials,
        }),
      ]);
      // The insert waits on the workspace row until the archive commits.
      await new Promise((resolve) => setTimeout(resolve, 200));
      await archive.query("delete from integrations where workspace_id = $1", [
        workspaceId,
      ]);
      await archive.query("commit");

      const [outcome] = await created;
      expect(outcome).toMatchObject({
        status: "rejected",
        reason: { status: 404, code: "workspace_not_found" },
      });
    } finally {
      archive.release();
    }
    const { rows } = await db.pool.query(
      "select count(*)::int as n from integrations where workspace_id = $1",
      [workspaceId],
    );
    expect(rows[0]?.n).toBe(0);
  });

  it("needs credentials from grad to move a host, and complete ones to create", async () => {
    const service = serviceWith();
    const { userId, workspaceId } = await admin();
    const created = await service.create(userId, workspaceId, langfuse);

    await expect(
      service.internal.update(workspaceId, created.id, {
        version: created.version,
        host: "https://langfuse.example.com",
      }),
    ).rejects.toMatchObject({
      status: 422,
      code: "integration_credentials_required",
    });
    await expect(
      service.internal.create(workspaceId, {
        name: "partial",
        provider: "langfuse",
        host: "https://cloud.langfuse.com",
        credentials: { public_key: PUBLIC_KEY },
      }),
    ).rejects.toMatchObject({ code: "integration_credentials_invalid" });
  });
  it("marks grad's configuration changes untested unless it sends a status", async () => {
    const service = serviceWith();
    const { userId, workspaceId } = await admin();
    const created = await service.create(userId, workspaceId, langfuse);
    const tested = await service.internal.update(workspaceId, created.id, {
      version: created.version,
      status: "active",
      last_checked_at: "2026-12-02T13:00:00.000Z",
    });

    const rotated = await service.internal.update(workspaceId, created.id, {
      version: tested?.version ?? "",
      credentials: { public_key: "pk-2", secret_key: "sk-2" },
    });
    expect(rotated).toMatchObject({ status: "pending", lastError: null });

    const failed = await service.internal.update(workspaceId, created.id, {
      version: rotated?.version ?? "",
      status: "failing",
      last_error: "HTTP 401",
      last_checked_at: "2026-12-02T13:01:00.000Z",
    });
    expect(failed).toMatchObject({ status: "failing", lastError: "HTTP 401" });

    // The same host is no change; a passing test clears the old error.
    await expect(
      service.internal.update(workspaceId, created.id, {
        version: failed?.version ?? "",
        host: "https://cloud.langfuse.com",
      }),
    ).resolves.toMatchObject({ status: "failing", lastError: "HTTP 401" });
    await expect(
      service.internal.update(workspaceId, created.id, {
        version: failed?.version ?? "",
        status: "active",
        last_checked_at: "2026-12-02T13:02:00.000Z",
      }),
    ).resolves.toMatchObject({ status: "active", lastError: null });
  });

  it("binds new credentials to the host the client names", async () => {
    const grad = fakeGrad();
    const service = serviceWith(grad);
    const { userId, workspaceId } = await admin();
    await service.create(userId, workspaceId, langfuse);

    await expect(
      service.update(userId, workspaceId, "langfuse", {
        credentials: { secret_key: "sk-no-host" },
      }),
    ).rejects.toMatchObject({ status: 422, code: "integration_host_required" });

    // Another admin moves it; a retried rotation for the old host can't land there.
    await service.update(userId, workspaceId, "langfuse", {
      host: "https://langfuse.example.com",
      credentials: { public_key: "pk-b", secret_key: "sk-b" },
    });
    await expect(
      service.update(userId, workspaceId, "langfuse", {
        host: "https://cloud.langfuse.com",
        credentials: { secret_key: "sk-for-a" },
      }),
    ).rejects.toMatchObject({ code: "integration_credentials_invalid" });
    await expect(
      service.get(userId, workspaceId, "langfuse"),
    ).resolves.toMatchObject({ host: "https://langfuse.example.com" });
  });

  it("keeps the newest connection-test result", async () => {
    const service = serviceWith();
    const { userId, workspaceId } = await admin();
    const created = await service.create(userId, workspaceId, langfuse);

    await service.internal.update(workspaceId, created.id, {
      version: created.version,
      status: "active",
      last_error: null,
      last_checked_at: "2026-12-02T12:00:02.000Z",
    });
    const older = await service.internal.update(workspaceId, created.id, {
      version: created.version,
      status: "failing",
      last_error: "HTTP 503",
      last_checked_at: "2026-12-02T12:00:01.000Z",
    });
    expect(older).toMatchObject({
      status: "active",
      lastError: null,
      lastCheckedAt: new Date("2026-12-02T12:00:02.000Z"),
    });
    await expect(
      service.internal.update(workspaceId, created.id, {
        version: created.version,
        status: "active",
      }),
    ).rejects.toMatchObject({ status: 422 });

    // A stale result sent with new credentials still leaves them untested.
    const rotated = await service.internal.update(workspaceId, created.id, {
      version: created.version,
      credentials: { public_key: "pk-3", secret_key: "sk-3" },
      status: "active",
      last_checked_at: "2026-12-02T12:00:00.000Z",
    });
    expect(rotated).toMatchObject({
      status: "pending",
      lastError: null,
      lastCheckedAt: new Date("2026-12-02T12:00:02.000Z"),
    });
  });
  it("keeps a newer status when grad sends the current host with a stale result", async () => {
    const service = serviceWith();
    const { userId, workspaceId } = await admin();
    const created = await service.create(userId, workspaceId, langfuse);
    await service.internal.update(workspaceId, created.id, {
      version: created.version,
      status: "active",
      last_checked_at: "2026-12-02T12:00:02.000Z",
    });

    await expect(
      service.internal.update(workspaceId, created.id, {
        version: created.version,
        host: "https://cloud.langfuse.com",
        status: "failing",
        last_error: "HTTP 503",
        last_checked_at: "2026-12-02T12:00:01.000Z",
      }),
    ).resolves.toMatchObject({
      status: "active",
      lastError: null,
      lastCheckedAt: new Date("2026-12-02T12:00:02.000Z"),
    });
  });
});
