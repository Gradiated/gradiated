import {
  catalogModel,
  type CatalogEntry,
} from "@gradiated/contracts/model-catalog";
import { requireWorkspaceMembership } from "../access.js";
import type { ControlDatabase } from "../db/client.js";
import { ControlServiceError } from "../errors.js";
import {
  readBaseModelConfiguration,
  type BaseModelConfiguration,
} from "./base-model-configuration.js";
import { createTrainingStore } from "./store.js";

// The adapter configuration (a base checkpoint's layer layout) behind
// `GET /adapter-configurations/{model_id}` and shared reports' weights explorer.
export const createAdapterConfigurations = (
  database: ControlDatabase,
  loadBaseConfiguration: (
    repository: string,
    revision: string,
  ) => Promise<BaseModelConfiguration> = readBaseModelConfiguration,
) => {
  const records = createTrainingStore(database);

  // Public catalog data: the pinned base checkpoint's layer layout.
  const structure = async (modelId: string) => {
    const model = await records.getModel(modelId);
    const entry = catalogModel(modelId) as CatalogEntry | undefined;
    // Serving-only models can still describe their layers for the explorer.
    const supported = entry?.training ?? entry?.architecture;
    if (!model || !supported)
      throw new ControlServiceError(
        "not_found",
        "No adapter validation profile exists for this model.",
      );

    return loadBaseConfiguration(
      supported.model ?? model.properties.hugging_face_id ?? model.id,
      supported.revision,
    );
  };

  return {
    structure,
    async configuration(userId: string, workspaceId: string, modelId: string) {
      const membership = await requireWorkspaceMembership(database, {
        userId,
        workspaceId,
      });
      if (membership.workspace.archivedAt)
        throw new ControlServiceError(
          "not_found",
          "The workspace was not found.",
        );

      return structure(modelId);
    },
  };
};
