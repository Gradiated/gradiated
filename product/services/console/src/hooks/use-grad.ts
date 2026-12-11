import {
  ConflictError,
  NotFoundError,
  newIdempotencyKey,
} from "@gradiated/grad";
import {
  keepPreviousData,
  queryOptions,
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
  type QueryClient,
} from "@tanstack/react-query";
import { useEffect, useMemo, useRef } from "react";

import {
  createGradSession,
  gradBaseUrl,
  gradDatasetApi,
  publishArtifactVersion,
  trainingTokenQuery,
  type GradSession,
} from "@/api/grad";
import { ApiError, requireData } from "@/api/client";
import {
  createIntegration,
  deleteIntegration,
  getIntegration,
  listIntegrations,
  updateIntegration,
} from "@/api/integrations";
import { useProductContext } from "@/hooks/use-product-context";
import { tasksKey } from "@/hooks/use-tasks";
import {
  GRAD_API_URL,
  GRAD_KEY,
  gradKeys,
  TRAINING_AVAILABLE,
} from "@/lib/grad/config";

export { gradKeys };
import { httpStatus } from "@/lib/errors";
import { gradErrorCode, gradErrorMessage } from "@/lib/grad/errors";
import { isTerminalEval, isTerminalRun } from "@/lib/grad/labels";
import {
  isRunStopping,
  resumeTrainingRun,
  runRefetchInterval,
} from "@/lib/grad/run-lifecycle";
import { isBusyTrainer, isEndedTrainer } from "@/lib/grad/trainers";
import type {
  CloseTrainerRequest,
  CreateIntegrationRequest,
  CreateSourceRequest,
  Dataset,
  ImportJob,
  Integration,
  PlanRunRequest,
  Source,
  Trainer,
  TrainerOp,
  UpdateCheckpointRequest,
  IntegrationCredentials,
} from "@/lib/grad/types";
import {
  isMissingExamplesRoute,
  noExamples,
  type ExamplesQuery,
} from "@/lib/grad/run-report";
import { sha256Hex, uploadHeaders, uploadTarget } from "@/lib/grad/upload";
import type { UsageGroupBy } from "@/lib/grad/usage";

const LIST_LIMIT = 50;
const ACTIVE_POLL_MS = 10_000;
const IDLE_POLL_MS = 30_000;

const sessions = new WeakMap<QueryClient, Map<string, GradSession>>();

const sessionFor = (
  queryClient: QueryClient,
  apiUrl: string,
  workspaceId: string,
) => {
  const byWorkspace =
    sessions.get(queryClient) ?? new Map<string, GradSession>();
  sessions.set(queryClient, byWorkspace);

  const existing = byWorkspace.get(workspaceId);
  if (existing) return existing;

  const query = trainingTokenQuery(workspaceId);
  const session = createGradSession({
    baseURL: gradBaseUrl(apiUrl, window.location.origin),
    token: async (renew) =>
      (await queryClient.fetchQuery(renew ? { ...query, staleTime: 0 } : query))
        .token,
  });
  byWorkspace.set(workspaceId, session);

  return session;
};

export const gradSessionFor = (
  queryClient: QueryClient,
  workspaceId: string,
): GradSession | undefined =>
  GRAD_API_URL && workspaceId
    ? sessionFor(queryClient, GRAD_API_URL, workspaceId)
    : undefined;

// No session (so no token and no grad request) in a build without grad.
export const useGrad = () => {
  const { workspaceId } = useProductContext();
  const queryClient = useQueryClient();
  const session = useMemo(
    () => gradSessionFor(queryClient, workspaceId),
    [queryClient, workspaceId],
  );

  return { workspaceId, session, queryClient };
};

const requireGradSession = (session: GradSession | undefined) => {
  if (!session) throw new Error("No workspace is selected.");

  return session;
};

const requireSession = (session: GradSession | undefined) =>
  requireGradSession(session).grad.api;

export const useRuns = () => {
  const { workspaceId, session } = useGrad();

  return useInfiniteQuery({
    queryKey: gradKeys.runs(workspaceId),
    queryFn: ({ pageParam, signal }) =>
      requireSession(session).listRuns(
        { limit: LIST_LIMIT, ...(pageParam ? { cursor: pageParam } : {}) },
        { signal },
      ),
    initialPageParam: "",
    getNextPageParam: (page) => page.nextCursor ?? undefined,
    enabled: Boolean(session),
    refetchInterval: (query) =>
      query.state.data?.pages.some((page) =>
        page.data.some(
          (run) => !isTerminalRun(run.status) || isRunStopping(run),
        ),
      )
        ? ACTIVE_POLL_MS
        : false,
  });
};

export const useRun = (id: string) => {
  const { workspaceId, session } = useGrad();

  return useQuery({
    queryKey: gradKeys.run(workspaceId, id),
    queryFn: ({ signal }) => requireSession(session).getRun(id, { signal }),
    enabled: Boolean(session && id),
    refetchInterval: (query) => runRefetchInterval(query.state.data),
  });
};

export const useCheckpoints = (runId: string) => {
  const { workspaceId, session } = useGrad();

  return useQuery({
    queryKey: gradKeys.checkpoints(workspaceId, runId),
    queryFn: async ({ signal }) =>
      (
        await requireSession(session).listRunCheckpoints(
          runId,
          { limit: 200 },
          { signal },
        )
      ).data,
    enabled: Boolean(session && runId),
  });
};

const EXAMPLES_PAGE_SIZE = 50;

/**
 * A finished router or decision run's held-out examples, 50 a page
 * (`listRunExamples`). A grad server without the route shows no examples
 * instead of an error.
 */
export const useRunExamples = (
  runId: string,
  query: Omit<ExamplesQuery, "cursor">,
  enabled: boolean,
) => {
  const { workspaceId, session } = useGrad();

  return useInfiniteQuery({
    queryKey: gradKeys.runExamples(workspaceId, runId, query),
    queryFn: async ({ pageParam, signal }) => {
      try {
        return await requireSession(session).listRunExamples(
          runId,
          {
            limit: EXAMPLES_PAGE_SIZE,
            ...query,
            ...(pageParam ? { cursor: pageParam } : {}),
          },
          { signal },
        );
      } catch (error) {
        // A grad server from before the endpoint answers 404 route_not_found.
        if (isMissingExamplesRoute(error)) return noExamples(runId);
        throw error;
      }
    },
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (page) => page.nextCursor ?? undefined,
    enabled: Boolean(session && runId && enabled),
    placeholderData: keepPreviousData,
  });
};

export const useArtifact = (id: string | null) => {
  const { workspaceId, session } = useGrad();

  return useQuery({
    queryKey: gradKeys.artifact(workspaceId, id),
    queryFn: ({ signal }) =>
      requireSession(session).getArtifact(id ?? "", { signal }),
    enabled: Boolean(session && id),
    staleTime: Infinity,
  });
};

/** True when any loaded trainers page contains a busy (`queued`, `loading`, or `ready`) trainer. */
export const hasBusyTrainerInPages = (
  pages: ReadonlyArray<{ data: readonly Trainer[] }> | undefined,
): boolean =>
  Boolean(
    pages?.some((page) => page.data.some((trainer) => isBusyTrainer(trainer))),
  );

/** True when any loaded trainers page contains a trainer that hasn't ended. */
export const hasLiveTrainerInPages = (
  pages: ReadonlyArray<{ data: readonly Trainer[] }> | undefined,
): boolean =>
  Boolean(
    pages?.some((page) =>
      page.data.some((trainer) => !isEndedTrainer(trainer)),
    ),
  );

export const useTrainers = () => {
  const { workspaceId, session } = useGrad();

  return useInfiniteQuery({
    queryKey: gradKeys.trainers(workspaceId),
    queryFn: ({ pageParam, signal }) =>
      requireSession(session).listTrainers(
        { limit: LIST_LIMIT, ...(pageParam ? { cursor: pageParam } : {}) },
        { signal },
      ),
    initialPageParam: "",
    getNextPageParam: (page) => page.nextCursor ?? undefined,
    enabled: Boolean(session),
    // Busy trainers change fast; idle and parked ones can still be woken by
    // an SDK, so keep watching every trainer that hasn't ended, slower.
    refetchInterval: (query) =>
      hasBusyTrainerInPages(query.state.data?.pages)
        ? ACTIVE_POLL_MS / 2
        : hasLiveTrainerInPages(query.state.data?.pages)
          ? IDLE_POLL_MS
          : false,
  });
};

export const useTrainer = (id: string) => {
  const { workspaceId, session } = useGrad();

  return useQuery({
    queryKey: gradKeys.trainer(workspaceId, id),
    queryFn: ({ signal }) => requireSession(session).getTrainer(id, { signal }),
    enabled: Boolean(session && id),
    refetchInterval: (query) => {
      const trainer = query.state.data;
      if (!trainer || isEndedTrainer(trainer)) return false;
      return isBusyTrainer(trainer) ? 3_000 : ACTIVE_POLL_MS;
    },
  });
};

export const useTrainerOps = (id: string, trainer?: Trainer) => {
  const { workspaceId, session } = useGrad();

  return useInfiniteQuery({
    queryKey: gradKeys.trainerOps(workspaceId, id),
    queryFn: ({ pageParam, signal }) =>
      requireSession(session).listTrainerOps(
        id,
        { limit: LIST_LIMIT, ...(pageParam ? { cursor: pageParam } : {}) },
        { signal },
      ),
    initialPageParam: "",
    getNextPageParam: (page) => page.nextCursor ?? undefined,
    enabled: Boolean(session && id),
    refetchInterval: () => {
      if (!trainer || isEndedTrainer(trainer)) return false;
      return isBusyTrainer(trainer) ? 3_000 : false;
    },
  });
};

// The metric charts read every op, not just the pages the Ops table loaded.
export const TRAINER_OP_HISTORY_MAX = 5_000;

/** Every op of a trainer, oldest pages included, up to TRAINER_OP_HISTORY_MAX. */
export const fetchTrainerOpHistory = async (
  list: (
    params: { limit: number; cursor?: string },
    opts?: { signal?: AbortSignal },
  ) => Promise<{ data: TrainerOp[]; nextCursor?: string | null }>,
  signal?: AbortSignal,
): Promise<{ ops: TrainerOp[]; capped: boolean }> => {
  const ops: TrainerOp[] = [];
  const seen = new Set<string>();
  let cursor: string | undefined;
  for (;;) {
    const page = await list(
      { limit: 200, ...(cursor ? { cursor } : {}) },
      signal ? { signal } : undefined,
    );
    ops.push(...page.data);
    const next = page.nextCursor ?? undefined;
    if (ops.length >= TRAINER_OP_HISTORY_MAX)
      return {
        ops: ops.slice(0, TRAINER_OP_HISTORY_MAX),
        capped: Boolean(next),
      };
    if (!next || seen.has(next)) return { ops, capped: false };
    seen.add(next);
    cursor = next;
  }
};

export const useTrainerOpHistory = (id: string, trainer?: Trainer) => {
  const { workspaceId, session } = useGrad();

  return useQuery({
    queryKey: [...gradKeys.trainerOps(workspaceId, id), "history"],
    queryFn: ({ signal }) =>
      fetchTrainerOpHistory(
        (params, opts) =>
          requireSession(session).listTrainerOps(id, params, opts),
        signal,
      ),
    enabled: Boolean(session && id),
    refetchInterval: () => {
      if (!trainer || isEndedTrainer(trainer)) return false;
      return isBusyTrainer(trainer) ? ACTIVE_POLL_MS : false;
    },
  });
};

/** Changes whenever the trainer does work: steps, ops, spend or status. */
export const trainerActivityKey = (
  trainer: Pick<
    Trainer,
    "status" | "step" | "pendingOps" | "usage" | "sampleQueue"
  >,
) =>
  [
    trainer.status,
    trainer.step,
    trainer.pendingOps,
    trainer.usage.costUsd,
    trainer.sampleQueue?.queued ?? 0,
    trainer.sampleQueue?.running ?? 0,
  ].join(":");

/**
 * The trainer summary polls for every trainer that hasn't ended; when it
 * shows new activity (an SDK op on an idle trainer, say), refetch the
 * detail queries (ops, op history, snapshots) that only poll while busy.
 */
export const useRefreshTrainerDetail = (trainer: Trainer) => {
  const { workspaceId, queryClient } = useGrad();
  const key = trainerActivityKey(trainer);
  const seen = useRef(key);

  useEffect(() => {
    if (seen.current === key) return;
    seen.current = key;
    void queryClient.invalidateQueries({
      queryKey: gradKeys.trainerOps(workspaceId, trainer.id),
    });
    void queryClient.invalidateQueries({
      queryKey: gradKeys.trainerSnapshots(workspaceId, trainer.id),
    });
  }, [key, queryClient, workspaceId, trainer.id]);
};

export const useTrainerSnapshots = (id: string, trainer?: Trainer) => {
  const { workspaceId, session } = useGrad();

  return useQuery({
    queryKey: gradKeys.trainerSnapshots(workspaceId, id),
    queryFn: async ({ signal }) =>
      (await requireSession(session).listTrainerSnapshots(id, { signal })).data,
    enabled: Boolean(session && id),
    refetchInterval: () => {
      if (!trainer || isEndedTrainer(trainer)) return false;
      return isBusyTrainer(trainer) ? 5_000 : false;
    },
  });
};

export const useSaveCheckpoint = () => {
  const { workspaceId, session, queryClient } = useGrad();

  return useMutation({
    mutationKey: GRAD_KEY,
    mutationFn: ({ id, name }: { id: string; name: string }) =>
      requireSession(session).promoteCheckpoint(id, { name }),
    meta: { errorMessage: "Could not save the checkpoint as an artifact." },
    onSettled: () =>
      queryClient.invalidateQueries({
        queryKey: gradKeys.artifacts(workspaceId),
      }),
  });
};

export const useCloseTrainer = (id: string) => {
  const { workspaceId, session, queryClient } = useGrad();

  return useMutation({
    mutationKey: GRAD_KEY,
    mutationFn: (body: CloseTrainerRequest = {}) =>
      requireSession(session).closeTrainer(id, body),
    meta: { errorMessage: "Could not close the interactive run." },
    onSuccess: (trainer) => {
      queryClient.setQueryData(gradKeys.trainer(workspaceId, id), trainer);
    },
    onSettled: async () => {
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: gradKeys.trainer(workspaceId, id),
        }),
        queryClient.invalidateQueries({
          queryKey: gradKeys.trainers(workspaceId),
        }),
        queryClient.invalidateQueries({
          queryKey: gradKeys.trainerOps(workspaceId, id),
        }),
      ]);
    },
  });
};

export const useReleaseTrainerSnapshot = (trainerId: string) => {
  const { workspaceId, session, queryClient } = useGrad();

  return useMutation({
    mutationKey: GRAD_KEY,
    mutationFn: (seq: number) =>
      requireSession(session).releaseTrainerSnapshot(trainerId, seq),
    meta: { errorMessage: "Could not release the snapshot." },
    onSettled: async () => {
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: gradKeys.trainerSnapshots(workspaceId, trainerId),
        }),
        queryClient.invalidateQueries({
          queryKey: gradKeys.trainer(workspaceId, trainerId),
        }),
      ]);
    },
  });
};

export const useCheckpoint = (id: string, enabled = true) => {
  const { workspaceId, session } = useGrad();

  return useQuery({
    queryKey: gradKeys.checkpoint(workspaceId, id),
    queryFn: ({ signal }) =>
      requireSession(session).getCheckpoint(id, { signal }),
    enabled: Boolean(session && id && enabled),
    staleTime: 0,
    retry: false,
  });
};

export const useUpdateCheckpoint = () => {
  const { workspaceId, session, queryClient } = useGrad();

  return useMutation({
    mutationKey: GRAD_KEY,
    mutationFn: ({
      checkpointId,
      body,
    }: {
      checkpointId: string;
      body: UpdateCheckpointRequest;
    }) => requireSession(session).updateCheckpoint(checkpointId, body),
    onSuccess: async (updated) => {
      queryClient.setQueryData(
        gradKeys.checkpoint(workspaceId, updated.id),
        updated,
      );
      await queryClient.invalidateQueries({
        queryKey: gradKeys.trainers(workspaceId),
      });
    },
  });
};

export const useDownloadEnvironmentBundle = () => {
  const { session } = useGrad();

  return useMutation({
    mutationKey: GRAD_KEY,
    mutationFn: async (ref: string) => {
      const env = await requireSession(session).getEnvironment(ref, {
        includeBundleUrl: true,
      });
      if (!env.bundleUrl) {
        throw new Error("Bundle download URL is not available.");
      }
      if (!/^https?:$/.test(new URL(env.bundleUrl).protocol)) {
        throw new Error("The download URL is not an HTTP URL.");
      }
      const link = document.createElement("a");
      link.href = env.bundleUrl;
      link.rel = "noopener";
      link.click();
    },
    meta: { errorMessage: "Could not download the environment bundle." },
  });
};

// Integrations are workspace settings: the main API stores them, and grad
// (where the provider adapters live) tests them.
/**
 * Integrations live in the main (product) API, so their keys are product
 * keys: a 401 there means the console session expired and is handled like
 * any other product request. Only the connection test goes to grad.
 */
export const integrationsKey = (workspaceId: string) =>
  ["workspace-integrations", workspaceId] as const;

/** The workspace's integrations; never fetched while integrations are hidden. */
export const integrationsQuery = (workspaceId: string, available: boolean) =>
  queryOptions({
    queryKey: integrationsKey(workspaceId),
    queryFn: ({ signal }) => listIntegrations(workspaceId, signal),
    enabled: available && Boolean(workspaceId),
    retry: false,
  });

export const useIntegrations = () => {
  const { workspaceId } = useProductContext();

  return useQuery(integrationsQuery(workspaceId, TRAINING_AVAILABLE));
};

const useInvalidateIntegrations = () => {
  const { workspaceId, queryClient } = useGrad();

  return async () => {
    await queryClient.invalidateQueries({
      queryKey: integrationsKey(workspaceId),
    });
    // Rotating credentials resumes the sources that use the integration.
    await queryClient.invalidateQueries({
      queryKey: gradKeys.sources(workspaceId),
    });
  };
};

/**
 * Tests a saved integration. A test request that fails (grad unreachable,
 * auth, 5xx) reports the integration as failing with that error instead of
 * rejecting, so the caller keeps the saved integration and a retry rotates it
 * rather than creating another.
 */
export const testSaved = async (
  session: GradSession | undefined,
  saved: Integration,
): Promise<Integration> => {
  try {
    return await requireSession(session).testIntegration(saved.name);
  } catch (error) {
    return {
      ...saved,
      status: "failing",
      lastError: gradErrorMessage(error, "The connection test didn't run."),
    };
  }
};

/**
 * Saves a new integration. `unsure` holds the names whose create failed
 * without an answer (network error or 5xx) and so may have been saved: for
 * those, an integration found under the name with the same provider gets the
 * credentials as an update instead of a second create.
 */
export const saveNewIntegration = async (
  workspaceId: string,
  body: CreateIntegrationRequest & { name: string },
  unsure: Set<string>,
): Promise<Integration> => {
  if (unsure.has(body.name)) {
    const saved = await getIntegration(workspaceId, body.name);
    if (saved?.provider === body.provider) {
      unsure.delete(body.name);
      return updateIntegration(workspaceId, saved.name, {
        host: body.host || saved.host,
        ...(body.credentials ? { credentials: body.credentials } : {}),
      });
    }
  }
  try {
    const created = await createIntegration(workspaceId, body);
    unsure.delete(body.name);

    return created;
  } catch (error) {
    const status = httpStatus(error);
    if (status === undefined || status >= 500) unsure.add(body.name);
    throw error;
  }
};

/**
 * Creates an integration (callers always name it) and tests it, returning
 * the tested integration. The main API takes no idempotency key, so a create
 * that failed without an answer (network error or 5xx) may have been saved:
 * the retry looks the name up first and, finding that integration, updates
 * it with the credentials instead of creating another.
 */
export const useCreateIntegration = () => {
  const { workspaceId, session } = useGrad();
  const invalidate = useInvalidateIntegrations();
  const unsure = useRef(new Set<string>());

  return useMutation({
    mutationFn: async (body: CreateIntegrationRequest & { name: string }) =>
      testSaved(
        session,
        await saveNewIntegration(workspaceId, body, unsure.current),
      ),
    onSettled: invalidate,
  });
};

/**
 * Rotates credentials or changes the host of `integration`, then tests it.
 * The request always names the host: the new one, or the one shown, so new
 * credentials can't land on a host someone else moved it to meanwhile.
 */
export const useUpdateIntegration = () => {
  const { workspaceId, session } = useGrad();
  const invalidate = useInvalidateIntegrations();

  return useMutation({
    mutationFn: async ({
      integration,
      host,
      credentials,
    }: {
      integration: Integration;
      host?: string | undefined;
      credentials?: IntegrationCredentials | undefined;
    }) =>
      testSaved(
        session,
        await updateIntegration(workspaceId, integration.name, {
          host: host || integration.host,
          ...(credentials && Object.keys(credentials).length
            ? { credentials }
            : {}),
        }),
      ),
    onSettled: invalidate,
  });
};

export const useTestIntegration = () => {
  const { session } = useGrad();
  const invalidate = useInvalidateIntegrations();

  return useMutation({
    mutationKey: GRAD_KEY,
    mutationFn: (name: string) => requireSession(session).testIntegration(name),
    onSettled: invalidate,
  });
};

/** Deletes an integration; IntegrationInUseError (409) carries what uses it. */
export const useDeleteIntegration = () => {
  const { workspaceId } = useGrad();
  const invalidate = useInvalidateIntegrations();

  return useMutation({
    mutationFn: (name: string) => deleteIntegration(workspaceId, name),
    onSettled: invalidate,
  });
};

export const useBaseModels = () => {
  const { workspaceId, session } = useGrad();

  return useQuery({
    queryKey: [...gradKeys.all(workspaceId), "base-models"],
    queryFn: async ({ signal }) =>
      (await requireSession(session).listBaseModels({ signal })).data,
    enabled: Boolean(session),
    staleTime: 10 * 60_000,
  });
};

export const useDatasets = () => {
  const { workspaceId, session } = useGrad();

  return useInfiniteQuery({
    queryKey: gradKeys.datasets(workspaceId),
    queryFn: ({ pageParam, signal }) =>
      requireSession(session).listDatasets(
        { limit: LIST_LIMIT, ...(pageParam ? { cursor: pageParam } : {}) },
        { signal },
      ),
    initialPageParam: "",
    getNextPageParam: (page) => page.nextCursor ?? undefined,
    enabled: Boolean(session),
  });
};

/** One dataset's own queries, so a new version refreshes only them. */
export const datasetKeys = (workspaceId: string, name: string) => ({
  detail: [...gradKeys.datasets(workspaceId), "detail", name] as const,
  versions: [...gradKeys.datasets(workspaceId), "versions", name] as const,
  records: [...gradKeys.datasets(workspaceId), "records", name] as const,
});

/** Older Grad servers send no `ready_version`: every version they list is readable. */
export const withReadyVersion = <T extends Pick<Dataset, "version">>(
  dataset: T & { readyVersion?: number | undefined },
): T & { readyVersion: number } => ({
  ...dataset,
  readyVersion: dataset.readyVersion ?? dataset.version,
});

// How often an open dataset page checks for versions published elsewhere
// (a scheduled sync, a CLI push). Hidden tabs don't poll.
const DATASET_WATCH_MS = 60_000;

// A pending version usually folds in seconds; one still pending after this
// long is polled at the slow rate.
const PENDING_FAST_POLL_MS = 5 * 60_000;

/** Fast while a version has been pending a few minutes, then the slow rate. */
export const pendingPollInterval = (pendingForMs: number) =>
  pendingForMs < PENDING_FAST_POLL_MS ? ACTIVE_POLL_MS : DATASET_WATCH_MS;

/**
 * An open dataset page (`watch`) polls fast while a published version is being
 * prepared, so `readyVersion` catches up, and slowly otherwise. Without
 * `watch` there is no polling.
 */
export const datasetPollInterval = (
  dataset: Pick<Dataset, "version" | "readyVersion"> | undefined,
  watch: boolean,
  pendingForMs = 0,
) => {
  if (!watch || !dataset) return false;
  const pending = dataset.version > withReadyVersion(dataset).readyVersion;

  return pending ? pendingPollInterval(pendingForMs) : DATASET_WATCH_MS;
};

/**
 * How long the same version has been pending: pass the pending version on
 * each poll (undefined when none is pending).
 */
const pendingSince = new Map<string, { version: number; at: number }>();

/**
 * Shared across observers of the same query (`key`), so mounting another view
 * of it doesn't restart the backoff.
 */
const pendingAge = (key: string, version: number | undefined) => {
  const now = Date.now();
  if (version === undefined) {
    pendingSince.delete(key);

    return 0;
  }
  let since = pendingSince.get(key);
  if (since?.version !== version) {
    since = { version, at: now };
    pendingSince.set(key, since);
  }

  return now - since.at;
};

/**
 * Whether the imports list shows a dataset version the views haven't loaded:
 * a rise since the last imports result or, on the first result, a version
 * newer than the cached dataset detail.
 */
export const importsAhead = (
  previous: { dataset: string; version: number } | undefined,
  dataset: string,
  version: number,
  cachedVersion: number | undefined,
) =>
  previous?.dataset === dataset
    ? version > previous.version
    : cachedVersion !== undefined && version > cachedVersion;

export const useDataset = (
  name: string,
  { watch = false }: { watch?: boolean } = {},
) => {
  const { workspaceId, session, queryClient } = useGrad();

  const dataset = useQuery({
    queryKey: datasetKeys(workspaceId, name).detail,
    queryFn: ({ signal }) =>
      requireSession(session).getDataset(name, { signal }),
    select: withReadyVersion,
    enabled: Boolean(session && name),
    refetchInterval: (query) => {
      const data = query.state.data;
      const pending =
        data && data.version > withReadyVersion(data).readyVersion
          ? data.version
          : undefined;

      return datasetPollInterval(
        data,
        watch,
        pendingAge(`${workspaceId}:${name}:detail`, pending),
      );
    },
    ...(watch ? { refetchOnWindowFocus: true } : {}),
  });

  // A version published elsewhere also changes the page's versions and imports.
  const version = dataset.data?.version;
  const seen = useRef<
    { workspaceId: string; name: string; version: number } | undefined
  >(undefined);
  useEffect(() => {
    if (!watch || version === undefined) return;
    const previous = seen.current;
    seen.current = { workspaceId, name, version };
    if (
      previous?.workspaceId !== workspaceId ||
      previous.name !== name ||
      version <= previous.version
    )
      return;
    void queryClient.invalidateQueries({
      queryKey: datasetKeys(workspaceId, name).versions,
    });
    void queryClient.invalidateQueries({
      queryKey: datasetImportsKey(workspaceId, name),
    });
  }, [queryClient, workspaceId, name, version, watch]);

  return dataset;
};

export const useDatasetLookup = (name: string | undefined) => {
  const { workspaceId, session } = useGrad();

  return useQuery({
    queryKey: [...gradKeys.datasets(workspaceId), "lookup", name],
    queryFn: async ({ signal }) => {
      if (!name) return null;
      try {
        return await requireSession(session).getDataset(name, { signal });
      } catch (error) {
        if (error instanceof NotFoundError) return null;
        throw error;
      }
    },
    enabled: Boolean(session && name),
  });
};

export const useDatasetRecords = (
  name: string,
  version: number | undefined,
) => {
  const { workspaceId, session } = useGrad();

  return useInfiniteQuery({
    queryKey: [...datasetKeys(workspaceId, name).records, version],
    queryFn: ({ pageParam, signal }) =>
      requireSession(session).listDatasetRecords(
        name,
        {
          limit: 20,
          ...(version ? { version } : {}),
          ...(pageParam ? { cursor: pageParam } : {}),
        },
        { signal },
      ),
    initialPageParam: "",
    getNextPageParam: (page) => page.nextCursor ?? undefined,
    enabled: Boolean(session && name && version),
    placeholderData: keepPreviousData,
  });
};

/** The dataset was deleted (404 `dataset_not_found`), from the SDK or the typed client. */
export const isMissingDataset = (error: unknown) =>
  httpStatus(error) === 404 && gradErrorCode(error) === "dataset_not_found";

/**
 * Grad servers before dataset version history answer its route with 404
 * `route_not_found` (or 405). Any 404 but `dataset_not_found` counts.
 */
export const versionsUnsupported = (error: unknown) =>
  error instanceof ApiError &&
  (error.status === 405 || (error.status === 404 && !isMissingDataset(error)));

export const useDatasetVersions = (name: string) => {
  const { workspaceId, session, queryClient } = useGrad();

  const versions = useInfiniteQuery({
    queryKey: datasetKeys(workspaceId, name).versions,
    queryFn: ({ pageParam, signal }) =>
      requireData(
        gradDatasetApi(requireGradSession(session)).GET(
          "/v1/datasets/{name}/versions",
          {
            params: {
              path: { name },
              query: {
                limit: LIST_LIMIT,
                ...(pageParam ? { cursor: pageParam } : {}),
              },
            },
            signal,
          },
        ),
      ),
    initialPageParam: "",
    getNextPageParam: (page) => page.next_cursor ?? undefined,
    enabled: Boolean(session && name),
    refetchInterval: (query) => {
      const pending = query.state.data?.pages
        .flatMap((page) => page.data)
        .filter((version) => version.state === "pending")
        .map((version) => version.version);
      if (!pending?.length) {
        pendingAge(`${workspaceId}:${name}:versions`, undefined);

        return false;
      }

      return pendingPollInterval(
        pendingAge(`${workspaceId}:${name}:versions`, Math.max(...pending)),
      );
    },
  });

  // A version the history shows ready before the detail does: refresh the
  // detail, so the Records tab offers it.
  const newestReady = Math.max(
    0,
    ...(versions.data?.pages ?? []).flatMap((page) =>
      page.data
        .filter((version) => version.state === "ready")
        .map((version) => version.version),
    ),
  );
  useEffect(() => {
    const detail = datasetKeys(workspaceId, name).detail;
    const cached = queryClient.getQueryData<Dataset>(detail);
    if (cached && newestReady > withReadyVersion(cached).readyVersion)
      void queryClient.invalidateQueries({ queryKey: detail });
  }, [queryClient, workspaceId, name, newestReady]);

  return versions;
};

export const useSources = () => {
  const { workspaceId, session } = useGrad();

  return useQuery({
    queryKey: gradKeys.sources(workspaceId),
    queryFn: async ({ signal }) =>
      (await requireSession(session).listSources({ limit: 200 }, { signal }))
        .data,
    enabled: Boolean(session),
    refetchInterval: (query) =>
      query.state.data?.some(
        (source) =>
          source.lastSync?.status === "queued" ||
          source.lastSync?.status === "running",
      )
        ? ACTIVE_POLL_MS
        : false,
  });
};

/** One dataset's imports; "dataset" keeps it apart from usePaperImports' keys. */
export const datasetImportsKey = (workspaceId: string, dataset: string) =>
  [...gradKeys.imports(workspaceId), "dataset", dataset] as const;

export const useDatasetImports = (dataset: string) => {
  const { workspaceId, session, queryClient } = useGrad();

  const imports = useQuery({
    queryKey: datasetImportsKey(workspaceId, dataset),
    queryFn: async ({ signal }) =>
      (
        await requireData(
          gradDatasetApi(requireGradSession(session)).GET("/v1/imports", {
            params: { query: { dataset, limit: 200 } },
            signal,
          }),
        )
      ).data.filter((job) => job.dataset === dataset), // in case ?dataset= is ignored
    enabled: Boolean(session && dataset),
    refetchInterval: (query) =>
      query.state.data?.some(
        (job) => job.status === "queued" || job.status === "running",
      )
        ? ACTIVE_POLL_MS / 2
        : false,
  });

  // A sync or import that publishes a version refreshes this dataset's views.
  const version = imports.data
    ? Math.max(0, ...imports.data.map((job) => job.dataset_version ?? 0))
    : undefined;
  const seen = useRef<{ dataset: string; version: number } | undefined>(
    undefined,
  );
  useEffect(() => {
    if (version === undefined) return;
    const previous = seen.current;
    seen.current = { dataset, version };
    const cached = queryClient.getQueryData<Dataset>(
      datasetKeys(workspaceId, dataset).detail,
    );
    if (!importsAhead(previous, dataset, version, cached?.version)) return;
    // Records are keyed by version: a new ready version fetches its own.
    const keys = datasetKeys(workspaceId, dataset);
    void queryClient.invalidateQueries({ queryKey: keys.detail });
    void queryClient.invalidateQueries({ queryKey: keys.versions });
  }, [queryClient, workspaceId, dataset, version]);

  return imports;
};

export const usePaperImports = (
  datasetNames: readonly string[],
  enabled = true,
) => {
  const { workspaceId, session } = useGrad();
  const namesKey = datasetNames.join(",");

  return useQuery({
    queryKey: [...gradKeys.imports(workspaceId), "paper", namesKey],
    queryFn: async ({ signal }) => {
      const api = requireSession(session);
      const targets = new Set(datasetNames);
      const matched: ImportJob[] = [];
      let cursor: string | undefined;
      for (let pageIndex = 0; pageIndex < 50; pageIndex += 1) {
        const page = await api.listImports(
          { limit: 200, ...(cursor ? { cursor } : {}) },
          { signal },
        );
        for (const job of page.data) {
          if (targets.has(job.dataset)) matched.push(job);
        }
        if (!page.nextCursor) break;
        cursor = page.nextCursor;
      }
      return matched;
    },
    enabled: Boolean(session) && enabled && datasetNames.length > 0,
    refetchInterval: (query) =>
      query.state.data?.some(
        (job) => job.status === "queued" || job.status === "running",
      )
        ? ACTIVE_POLL_MS / 2
        : false,
  });
};

export const useUsageSummary = (
  range: { from: string; to: string },
  groupBy: UsageGroupBy,
) => {
  const { workspaceId, session } = useGrad();

  return useQuery({
    queryKey: [...gradKeys.usage(workspaceId), range, groupBy],
    queryFn: async ({ signal }) => {
      const summary = await requireSession(session).getUsageSummary(
        { ...range, groupBy },
        { signal },
      );

      return { ...summary, groupBy: summary.groupBy ?? groupBy };
    },
    enabled: Boolean(session),
    placeholderData: keepPreviousData,
  });
};

export const useRunActions = (id: string) => {
  const { workspaceId, session, queryClient } = useGrad();

  const settle = async () => {
    await queryClient.invalidateQueries({
      queryKey: gradKeys.run(workspaceId, id),
    });
    await queryClient.invalidateQueries({
      queryKey: gradKeys.runs(workspaceId),
    });
  };

  const cancel = useMutation({
    mutationKey: GRAD_KEY,
    mutationFn: () => requireSession(session).cancelRun(id),
    meta: { errorMessage: "Could not cancel the run." },
    onSuccess: (run) =>
      queryClient.setQueryData(gradKeys.run(workspaceId, id), run),
    onSettled: settle,
  });

  const resume = useMutation({
    mutationKey: GRAD_KEY,
    mutationFn: (maxCostUsd: number | undefined) =>
      resumeTrainingRun(requireSession(session), id, maxCostUsd),
    meta: { errorMessage: "Could not resume the run." },
    onSuccess: ({ run }) => {
      queryClient.setQueryData(gradKeys.run(workspaceId, id), run);
    },
    onSettled: settle,
  });

  return { cancel, resume };
};

export const usePlanRun = () => {
  const { session } = useGrad();

  return useMutation({
    mutationKey: GRAD_KEY,
    mutationFn: (request: PlanRunRequest) =>
      requireSession(session).planRun(request),
  });
};

export const useCreateRun = () => {
  const { workspaceId, session, queryClient } = useGrad();

  return useMutation({
    mutationKey: GRAD_KEY,
    mutationFn: ({
      request,
      idempotencyKey,
    }: {
      request: PlanRunRequest;
      idempotencyKey: string;
    }) => requireSession(session).createRun(request, { idempotencyKey }),
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: gradKeys.runs(workspaceId) }),
  });
};

export interface SyncSourceVariables {
  id: string;
  /** From `newIdempotencyKey()`, once per sync the member asks for. */
  idempotencyKey: string;
}

export const useSyncSource = () => {
  const { workspaceId, session, queryClient } = useGrad();

  return useMutation({
    mutationKey: GRAD_KEY,
    // One key per click: the server answers a repeated request with the
    // same job instead of queueing a second sync.
    mutationFn: ({ id, idempotencyKey }: SyncSourceVariables) =>
      requireData(
        gradDatasetApi(requireGradSession(session)).POST(
          "/v1/sources/{id}/sync",
          {
            params: {
              path: { id },
              header: { "Idempotency-Key": idempotencyKey },
            },
            body: { full: false },
          },
        ),
      ),
    meta: { errorMessage: "Could not start the sync." },
    onSettled: async () => {
      await queryClient.invalidateQueries({
        queryKey: gradKeys.sources(workspaceId),
      });
      await queryClient.invalidateQueries({
        queryKey: gradKeys.imports(workspaceId),
      });
    },
  });
};

export type NewSource = CreateSourceRequest & {
  dataset: string;
  /** One per logical create: the same key on a retry returns the first source. */
  idempotencyKey: string;
};

/**
 * Creates a source on a dataset and starts its first sync. A sync that fails
 * to start comes back as `syncError` with the created source, so a retry
 * never creates the source twice (its schedule, or Sync now, picks it up).
 */
export const useCreateSource = () => {
  const { workspaceId, session, queryClient } = useGrad();

  return useMutation({
    mutationKey: GRAD_KEY,
    mutationFn: async ({ dataset, idempotencyKey, ...body }: NewSource) => {
      const api = requireSession(session);
      const source = await api.createDatasetSource(dataset, body, {
        idempotencyKey,
      });
      try {
        await api.syncSource(source.id, {});

        return { source, syncError: null };
      } catch (syncError) {
        return { source, syncError };
      }
    },
    onSettled: async () => {
      await queryClient.invalidateQueries({
        queryKey: gradKeys.sources(workspaceId),
      });
      await queryClient.invalidateQueries({
        queryKey: gradKeys.imports(workspaceId),
      });
    },
  });
};

export type ImportStage = "hashing" | "uploading" | "importing";

export const useImportFile = () => {
  const { workspaceId, session, queryClient } = useGrad();

  return useMutation({
    mutationKey: GRAD_KEY,
    mutationFn: async ({
      dataset,
      file,
      onStage,
    }: {
      dataset: string;
      file: File;
      onStage: (stage: ImportStage) => void;
    }) => {
      const api = requireSession(session);
      const baseURL = session?.baseURL ?? "";

      onStage("hashing");
      const sha256 = await sha256Hex(file);

      onStage("uploading");
      const ticket = await api.createUpload({
        purpose: "dataset_import",
        filename: file.name,
        sizeBytes: file.size,
        sha256,
      });
      const put = await fetch(uploadTarget(ticket.url, baseURL), {
        method: ticket.method,
        headers: uploadHeaders(ticket.headers),
        body: file,
      });
      if (!put.ok) throw new Error(`The upload failed (HTTP ${put.status}).`);

      onStage("importing");
      try {
        await api.createDataset({ name: dataset });
      } catch (error) {
        if (!(error instanceof ConflictError)) throw error;
      }

      return api.createDatasetImport(
        dataset,
        { source: { kind: "upload", uploadId: ticket.uploadId } },
        { idempotencyKey: newIdempotencyKey() },
      );
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({
        queryKey: gradKeys.datasets(workspaceId),
      });
      await queryClient.invalidateQueries({
        queryKey: gradKeys.imports(workspaceId),
      });
    },
  });
};

export const useImportHuggingFace = () => {
  const { workspaceId, session, queryClient } = useGrad();

  return useMutation({
    mutationKey: GRAD_KEY,
    mutationFn: async ({
      dataset,
      repo,
      config,
      split,
      revision,
      limit,
      integration,
    }: {
      dataset: string;
      repo: string;
      integration?: string | undefined;
      config?: string | undefined;
      split?: string | undefined;
      revision?: string | undefined;
      limit?: number | undefined;
    }) => {
      const api = requireSession(session);

      try {
        await api.createDataset({
          name: dataset,
          metadata: { source: `hf:${repo}` },
        });
      } catch (error) {
        if (!(error instanceof ConflictError)) throw error;
      }

      return api.createDatasetImport(
        dataset,
        {
          source: {
            kind: "hf",
            repo,
            ...(config ? { config } : {}),
            ...(split ? { split } : {}),
            ...(revision ? { revision } : {}),
            ...(limit !== undefined ? { limit } : {}),
            ...(integration ? { integration } : {}),
          },
        },
        { idempotencyKey: newIdempotencyKey() },
      );
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({
        queryKey: gradKeys.datasets(workspaceId),
      });
      await queryClient.invalidateQueries({
        queryKey: gradKeys.imports(workspaceId),
      });
    },
  });
};

export const usePublishArtifact = () => {
  const { workspaceId, queryClient } = useGrad();

  return useMutation({
    mutationFn: (input: {
      model: string;
      artifactId: string;
      version: string;
    }) =>
      publishArtifactVersion({
        workspaceId,
        ...input,
        idempotencyKey: newIdempotencyKey(),
      }),
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: tasksKey(workspaceId) }),
  });
};

// The browser downloads the bundle straight from storage (a presigned GET with
// no Authorization header), so large bundles stream to disk.
export const useDownloadArtifact = () => {
  const { session } = useGrad();

  return useMutation({
    mutationKey: GRAD_KEY,
    mutationFn: async (id: string) => {
      const download = await requireSession(session).getArtifactDownloadUrl(id);
      if (!/^https?:$/.test(new URL(download.url).protocol))
        throw new Error("The download URL is not an HTTP URL.");

      const link = document.createElement("a");
      link.href = download.url;
      link.download = download.filename;
      link.rel = "noopener";
      link.click();
    },
    meta: { errorMessage: "Could not download the artifact." },
  });
};
