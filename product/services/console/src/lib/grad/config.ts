import { useFeatureFlag, type FeatureFlagState } from "@/lib/feature-flags";

export const TRAINING_FLAG = "grad-training";

// Unset until grad's public routes exist (api.gradiated.com's ALB routes).
// Without it the training pages stay off even when the flag is on.
export const GRAD_API_URL = import.meta.env.VITE_GRAD_API_URL || undefined;

export const trainingAvailability = (
  flag: FeatureFlagState,
  apiUrl: string | undefined,
): FeatureFlagState => (apiUrl ? flag : false);

// Training pages render, mint tokens and call grad only when this is true.
export const useTrainingAvailable = () =>
  trainingAvailability(useFeatureFlag(TRAINING_FLAG), GRAD_API_URL);

// Every grad query and mutation key starts with this. A 401 from grad means
// the training token was refused or could not be minted; it says nothing
// about the console session, so it never signs the member out. (Keys, not
// the SDK's error class, keep the SDK out of the console's main chunk.)
export const GRAD_KEY = ["grad"] as const;

export const gradKeys = {
  all: (workspaceId: string) => [...GRAD_KEY, workspaceId] as const,
  runs: (workspaceId: string) => ["grad", workspaceId, "runs"] as const,
  run: (workspaceId: string, id: string) =>
    ["grad", workspaceId, "run", id] as const,
  runEvents: (workspaceId: string, id: string) =>
    ["grad", workspaceId, "run-events", id] as const,
  checkpoints: (workspaceId: string, runId: string) =>
    ["grad", workspaceId, "checkpoints", runId] as const,
  checkpoint: (workspaceId: string, id: string) =>
    ["grad", workspaceId, "checkpoint", id] as const,
  trainers: (workspaceId: string) => ["grad", workspaceId, "trainers"] as const,
  trainer: (workspaceId: string, id: string) =>
    ["grad", workspaceId, "trainer", id] as const,
  trainerOps: (workspaceId: string, id: string) =>
    ["grad", workspaceId, "trainer-ops", id] as const,
  trainerSnapshots: (workspaceId: string, id: string) =>
    ["grad", workspaceId, "trainer-snapshots", id] as const,
  datasets: (workspaceId: string) => ["grad", workspaceId, "datasets"] as const,
  imports: (workspaceId: string) => ["grad", workspaceId, "imports"] as const,
  sources: (workspaceId: string) => ["grad", workspaceId, "sources"] as const,
  environments: (workspaceId: string) =>
    ["grad", workspaceId, "environments"] as const,
  environment: (workspaceId: string, ref: string) =>
    ["grad", workspaceId, "environment", ref] as const,
  artifacts: (workspaceId: string) =>
    ["grad", workspaceId, "artifacts"] as const,
  artifact: (workspaceId: string, id: string | null) =>
    ["grad", workspaceId, "artifact", id] as const,
  evals: (workspaceId: string) => ["grad", workspaceId, "evals"] as const,
  secrets: (workspaceId: string) => ["grad", workspaceId, "secrets"] as const,
  whoami: (workspaceId: string) => ["grad", workspaceId, "whoami"] as const,
  healthReady: (workspaceId: string) =>
    ["grad", workspaceId, "health-ready"] as const,
};

export const isGradKey = (key: readonly unknown[] | undefined) =>
  key?.[0] === GRAD_KEY[0];
