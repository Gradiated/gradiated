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
export type Environment = models.Environment;
export type EnvironmentFormat = models.EnvironmentFormat;
export type EnvironmentTaskMeta = models.EnvironmentTaskMeta;
export type EvalModelSummary = models.EvalModelSummary;
export type EvalReport = models.EvalReport;
export type EvalRun = models.EvalRun;
export type EvalStatus = models.EvalStatus;
export type EvalTaskOutcome = models.EvalTaskOutcome;
export type ImportJob = models.ImportJob;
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
export type SampleResult = models.SampleResult;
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

// Mirrors the integrations contract (grad 98a28ca5) until @gradiated/grad
// ships it; then these become models.* aliases.
export type IntegrationProvider =
  | "langfuse"
  | "langsmith"
  | "braintrust"
  | "posthog"
  | "phoenix"
  | "huggingface"
  | "wandb"
  | "mlflow";

export type IntegrationStatus = "ok" | "failing" | "untested";

export interface IntegrationUsage {
  count: number;
  sources: { id: string; dataset: string }[];
  imports: { id: string }[];
  runs: { id: string; name: string }[];
}

export interface Integration {
  id: string;
  workspaceId: string;
  name: string;
  provider: IntegrationProvider;
  host: string;
  status: IntegrationStatus;
  lastError: string | null;
  lastCheckedAt: string | null;
  usedBy: IntegrationUsage;
  createdAt: string;
  updatedAt: string;
}

export interface IntegrationCredentials {
  publicKey?: string | undefined;
  secretKey?: string | undefined;
  apiKey?: string | undefined;
  personalApiKey?: string | undefined;
  token?: string | undefined;
}

export interface CreateIntegrationRequest {
  provider: IntegrationProvider;
  name?: string | undefined;
  host?: string | undefined;
  credentials?: IntegrationCredentials | undefined;
}

export interface UpdateIntegrationRequest {
  host?: string | null | undefined;
  credentials?: IntegrationCredentials | undefined;
}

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
