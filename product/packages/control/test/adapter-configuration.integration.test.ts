import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { workspaces } from "../src/db/schema/index.js";
import { createAdapterConfigurations } from "../src/training/adapter-configuration.js";
import type { BaseModelConfiguration } from "../src/training/base-model-configuration.js";
import { createTestDatabase, type TestDatabase } from "./support/postgres.js";
import { modelInput, seedMember } from "./support/fixtures.js";
import { seedTrainingTask } from "./support/training.js";
import { createCatalogService } from "../src/catalog/service.js";

describe("adapter configurations", () => {
  let db: TestDatabase;
  beforeAll(async () => {
    db = await createTestDatabase();
  });
  afterAll(() => db.dispose());

  const setup = async () => {
    const member = await seedTrainingTask(db.database, "Qwen/Qwen3-0.6B");
    const loadBaseConfiguration = vi.fn(
      async (): Promise<BaseModelConfiguration> => ({
        layerCount: 1,
        expertCount: 0,
        projectionShapes: { "0/self_attn.q_proj": [4, 4] as const },
        hiddenSize: 8,
        vocabSize: 1000,
      }),
    );
    const service = createAdapterConfigurations(
      db.database,
      loadBaseConfiguration,
    );
    return { member, service, loadBaseConfiguration };
  };

  it("exposes the immutable base configuration to workspace members", async () => {
    const { member, service, loadBaseConfiguration } = await setup();
    expect(
      await service.configuration(
        member.userId,
        member.workspaceId,
        "Qwen/Qwen3-0.6B",
      ),
    ).toMatchObject({
      layerCount: 1,
      projectionShapes: { "0/self_attn.q_proj": [4, 4] },
    });
    expect(loadBaseConfiguration).toHaveBeenCalledWith(
      "Qwen/Qwen3-0.6B",
      "c1899de289a04d12100db370d81485cdf75e47ca",
    );
  });

  it("hides the configuration from non-members and deleted workspaces", async () => {
    const { member, service, loadBaseConfiguration } = await setup();
    const outsider = await seedMember(db.database, { role: "admin" });
    await expect(
      service.configuration(
        outsider.userId,
        member.workspaceId,
        "Qwen/Qwen3-0.6B",
      ),
    ).rejects.toBeDefined();
    await db.database
      .update(workspaces)
      .set({ archivedAt: new Date() })
      .where(eq(workspaces.id, member.workspaceId));
    await expect(
      service.configuration(
        member.userId,
        member.workspaceId,
        "Qwen/Qwen3-0.6B",
      ),
    ).rejects.toMatchObject({ code: "not_found" });
    expect(loadBaseConfiguration).not.toHaveBeenCalled();
  });

  it("answers not_found for a model without a profile", async () => {
    const { service } = await setup();
    const model = modelInput();
    await createCatalogService(db.database).upsertModel(model);
    await expect(service.structure(model.id)).rejects.toMatchObject({
      code: "not_found",
    });
    await expect(service.structure("nope/nope")).rejects.toMatchObject({
      code: "not_found",
    });
  });
});
