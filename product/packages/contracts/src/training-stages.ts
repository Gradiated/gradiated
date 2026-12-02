export const RUN_STAGES = [
  "queued",
  "building_dataset",
  "awaiting_capacity",
  "training",
  "verifying",
  "publishing",
  "evaluating",
  "cancelling",
  "succeeded",
  "failed",
  "cancelled",
] as const;
