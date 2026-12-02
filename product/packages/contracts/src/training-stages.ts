// Stages of the retired training_runs table, kept for its enum until the
// table is dropped.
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
