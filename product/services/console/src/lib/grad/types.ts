import type { models } from "@gradiated/grad";

export type Artifact = models.Artifact;
export type ArtifactFormat = models.ArtifactFormat;
export type ArtifactProvenance = models.ArtifactProvenance;
export type ChatMessage = models.ChatMessage;
export type Checkpoint = models.Checkpoint;
export type CheckpointEvalResult = models.CheckpointEvalResult;
export type CloseTrainerRequest = models.CloseTrainerRequest;
export type CreateTrainerRequest = models.CreateTrainerRequest;
export type Dataset = models.Dataset;
export type DatasetRecord = models.DatasetRecord;
export type EvalModelSummary = models.EvalModelSummary;
export type EvalReport = models.EvalReport;
export type EvalRun = models.EvalRun;
export type EvalStatus = models.EvalStatus;
export type EvalTaskOutcome = models.EvalTaskOutcome;
export type ImportJob = models.ImportJob;
// The main API's workspace integrations speak this same contract.
// One status vocabulary across integrations: `pending` (not verified yet),
// `active` (works), `failing` (the last test or sync failed). The main API
// serves workspace integrations in it; grad's own answers are mapped to it.
export type IntegrationStatus = "pending" | "active" | "failing";
export type Integration = Omit<models.Integration, "status"> & {
  status: IntegrationStatus;
};
export type IntegrationCredentials = models.IntegrationCredentials;
export type IntegrationProvider = models.IntegrationProvider;
export type IntegrationUsage = models.IntegrationUsage;
export type CreateIntegrationRequest = models.CreateIntegrationRequest;
export type CreateSourceRequest = models.CreateSourceRequest;
export type UpdateIntegrationRequest = models.UpdateIntegrationRequest;
export type InterruptionReason = models.InterruptionReason;
export type MediaMime = models.MediaMime;
export type MediaObject = models.MediaObject;
export type MetricPoint = models.MetricPoint;
export type Modality = models.Modality;
export type PlanRunRequest = models.PlanRunRequest;
export type PlanRunResponse = models.PlanRunResponse;
export type RecipeKind = models.RecipeKind;
export type RecipeSpec = models.RecipeSpec;
export type ResolvedRunConfig = models.ResolvedRunConfig;
export type RouterParetoSummary = models.RouterParetoSummary;
export type Run = models.Run;
export type RunEvent = models.RunEvent;
export type RunPhase = models.RunPhase;
export type RunStatus = models.RunStatus;
export type SampleRequest = models.SampleRequest;
export type Snapshot = models.Snapshot;
export type SnapshotStatus = models.SnapshotStatus;
export type Source = models.Source;
export type Tensor = models.Tensor;
export type TopLogprob = models.TopLogprob;
export type TrainableModel = models.TrainableModel;
export type Trainer = models.Trainer;
export type TrainerMode = models.TrainerMode;
export type TrainerOp = models.TrainerOp;
export type TrainerOpError = models.TrainerOpError;
export type TrainerOpLane = models.TrainerOpLane;
export type TrainerOpResult = models.TrainerOpResult;
export type TrainerOpStatus = models.TrainerOpStatus;
export type TrainerOpType = models.TrainerOpType;
export type TrainerSample = models.TrainerSample;
export type TrainerStatus = models.TrainerStatus;
export type TrainerUsage = models.TrainerUsage;
export type UpdateCheckpointRequest = models.UpdateCheckpointRequest;
export type UploadMediaRequest = models.UploadMediaRequest;
export type UsageGroup = models.UsageGroup;
export type UsageGroupBy = models.UsageGroupBy;
export type UsageKind = models.UsageKind;
export type UsageRecord = models.UsageRecord;
export type UsageSummary = models.UsageSummary;

/** Additive pre-flight router data health summary from `POST /v1/runs/plan`. */
export interface RouterModelSummary {
  records: number;
  groups: number;
  meanScore: number | null;
  missingCostRecords: number;
}

export interface RouterSplitCounts {
  trainGroups: number;
  selectionGroups: number;
  heldoutGroups: number;
}

export interface RouterSessionSkew {
  uniqueSessions: number;
  topSessionShare: number;
  maxSessionRecords: number;
}

export interface RouterPromptTokensSummary {
  p50: number;
  p95: number;
  max: number;
  estimatedTruncatedGroups: number;
  maxSeqLen: number;
  truncationSide: string;
  estimationMethod: string;
}

export interface RouterPlanSummary {
  sampled: boolean;
  totalGroups: number;
  completeGroups: number;
  partialGroups: number;
  fallbackModel: string;
  missingFallbackGroups: number;
  missingCostRecords: number;
  allCandidatesPriced: boolean;
  perModel: Record<string, RouterModelSummary>;
  splitCounts: RouterSplitCounts;
  sessionSkew: RouterSessionSkew | null;
  estimatedPromptTokens: RouterPromptTokensSummary | null;
}
