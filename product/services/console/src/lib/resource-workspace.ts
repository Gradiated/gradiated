import type { Workspace } from "@/api/queries";
import { httpStatus } from "@/lib/errors";

export const WORKSPACE_PROBE_CONCURRENCY = 4;

export interface WorkspaceMatch<T> {
  workspace: Workspace;
  data: T;
}

export interface WorkspaceResolutionScope {
  attemptKey: string;
  initialWorkspaceId: string;
  settled: boolean;
}

export const EMPTY_WORKSPACE_RESOLUTION_SCOPE: WorkspaceResolutionScope = {
  attemptKey: "",
  initialWorkspaceId: "",
  settled: false,
};

export const isMissingResourceError = (error: unknown): boolean =>
  httpStatus(error) === 404;

export const candidateWorkspaces = (
  workspaces: readonly Workspace[],
  currentWorkspaceId: string,
): Workspace[] => {
  const active = workspaces.filter(
    (workspace) =>
      workspace.id !== currentWorkspaceId && !workspace.archived_at,
  );

  return [
    ...active.filter((workspace) => workspace.is_default),
    ...active.filter((workspace) => !workspace.is_default),
  ];
};

export const deriveWorkspaceResolution = ({
  scope,
  attemptKey,
  workspaceId,
  workspaces,
  missing,
}: {
  scope: WorkspaceResolutionScope;
  attemptKey: string;
  workspaceId: string;
  workspaces: readonly Workspace[];
  missing: boolean;
}) => {
  const sameAttempt = attemptKey !== "" && scope.attemptKey === attemptKey;
  const initialWorkspaceId =
    sameAttempt && scope.initialWorkspaceId
      ? scope.initialWorkspaceId
      : workspaceId;
  const settled = sameAttempt ? scope.settled : false;
  const candidates = candidateWorkspaces(workspaces, workspaceId);

  const shouldResolve = Boolean(
    missing &&
    attemptKey &&
    workspaceId &&
    workspaceId === initialWorkspaceId &&
    !settled &&
    candidates.length > 0,
  );

  return { initialWorkspaceId, settled, candidates, shouldResolve };
};

export const findResourceWorkspace = async <T>({
  workspaces,
  probe,
  signal,
  concurrency = WORKSPACE_PROBE_CONCURRENCY,
}: {
  workspaces: readonly Workspace[];
  probe: (workspaceId: string, signal: AbortSignal) => Promise<T | null>;
  signal?: AbortSignal;
  concurrency?: number;
}): Promise<WorkspaceMatch<T> | null> => {
  if (signal?.aborted || workspaces.length === 0) return null;

  const controller = new AbortController();
  const abort = () => controller.abort();
  signal?.addEventListener("abort", abort, { once: true });

  let nextIndex = 0;
  let match: WorkspaceMatch<T> | null = null;

  const worker = async () => {
    while (!controller.signal.aborted && nextIndex < workspaces.length) {
      const workspace = workspaces[nextIndex++]!;

      try {
        const data = await probe(workspace.id, controller.signal);

        if (data !== null && !controller.signal.aborted) {
          match = { workspace, data };
          controller.abort();
          return;
        }
      } catch {
        // Missing or inaccessible in this workspace; continue checking others.
      }
    }
  };

  try {
    const workerCount = Math.min(Math.max(1, concurrency), workspaces.length);
    await Promise.all(Array.from({ length: workerCount }, () => worker()));

    return signal?.aborted ? null : match;
  } finally {
    signal?.removeEventListener("abort", abort);
  }
};
