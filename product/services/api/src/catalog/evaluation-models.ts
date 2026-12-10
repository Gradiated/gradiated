import {
  COMPARISON_MODELS,
  isExternalModelId,
} from "@gradiated/contracts/model-catalog";
import type { CatalogBillingService } from "@gradiated/control";
import { ControlServiceError } from "@gradiated/control";
import type { createExternalModelCatalog } from "./external-models.js";

export const createEvaluationModelValidator =
  (
    externalModels: ReturnType<typeof createExternalModelCatalog>,
    hostedModels: Pick<CatalogBillingService, "listModels">,
  ) =>
  async (id: string, options?: { cyberAccess?: boolean }) => {
    if (isExternalModelId(id)) {
      const available = (await externalModels()).data.some(
        (model) => model.id === id && model.status === "available",
      );

      if (!available)
        throw new ControlServiceError(
          "not_found",
          "The evaluation model is unavailable.",
        );

      return;
    }

    const hosted = COMPARISON_MODELS.some((model) => model.id === id)
      ? (await hostedModels.listModels()).find(
          (model) => model.id === id && model.status === "available",
        )
      : undefined;

    if (!hosted)
      throw new ControlServiceError(
        "not_found",
        "The evaluation model is unavailable.",
      );

    if (hosted.requiresCyberAccess && !options?.cyberAccess)
      throw new ControlServiceError(
        "forbidden",
        "This model requires manual approval. Request access in your organization settings.",
      );
  };
