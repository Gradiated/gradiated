import { useFeatureFlag, type FeatureFlagState } from "@/lib/feature-flags";

// Set in production builds (api.gradiated.com routes grad's /v1 paths).
export const GRAD_API_URL = import.meta.env.VITE_GRAD_API_URL || undefined;

// grad is the console's training experience. A build without a grad API URL
// (local development, self-hosted consoles) hides the training pages: nothing
// renders them, mints a training token or calls grad.
export const trainingAvailability = (apiUrl: string | undefined): boolean =>
  Boolean(apiUrl);

export const TRAINING_AVAILABLE = trainingAvailability(GRAD_API_URL);

// Integrations (Settings → Integrations, Add source, integration pickers)
// stay hidden until the main API's integration routes and the matching grad
// release ship. With the flag off nothing calls those routes.
export const INTEGRATIONS_FLAG = "grad-integrations";

export const integrationsAvailability = (
  training: boolean,
  flag: FeatureFlagState,
): FeatureFlagState => (training ? flag : false);

export const useIntegrationsAvailable = () =>
  integrationsAvailability(
    TRAINING_AVAILABLE,
    useFeatureFlag(INTEGRATIONS_FLAG),
  );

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
  artifacts: (workspaceId: string) =>
    ["grad", workspaceId, "artifacts"] as const,
  artifact: (workspaceId: string, id: string | null) =>
    ["grad", workspaceId, "artifact", id] as const,
};

export const isGradKey = (key: readonly unknown[] | undefined) =>
  key?.[0] === GRAD_KEY[0];
