// Old-stack training is off: runs and schedules answer 410 and point at grad.
export class TrainingRunsDisabledError extends Error {
  readonly code = "training_moved_to_grad";

  constructor() {
    super(
      "Training moved to grad. Train with the `grad` CLI or SDK (https://gradiated.com/docs/training), then publish the artifact as a version.",
    );
    this.name = "TrainingRunsDisabledError";
  }
}
