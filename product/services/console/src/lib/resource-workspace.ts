import type { Workspace } from "@/api/queries";
import { httpStatus } from "@/lib/errors";
import { gradErrorCode } from "@/lib/grad/errors";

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

/* Retrying a search starts it again from the workspace the user is in now,
   whether the last search settled or was cut short by a switch to another
   workspace. A different attempt, or no workspace yet, is left alone. */
export const retryWorkspaceResolution = (
  current: WorkspaceResolutionScope,
  attemptKey: string,
  workspaceId: string,
): WorkspaceResolutionScope =>
  current.attemptKey === attemptKey &&
  workspaceId &&
  (current.settled || current.initialWorkspaceId !== workspaceId)
    ? { attemptKey, initialWorkspaceId: workspaceId, settled: false }
    : current;

export const isMissingResourceError = (error: unknown): boolean =>
  httpStatus(error) === 404;

export const isMissingGradResourceError = (error: unknown): boolean =>
  isMissingResourceError(error) && gradErrorCode(error) !== "route_not_found";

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
  found = false,
}: {
  scope: WorkspaceResolutionScope;
  attemptKey: string;
  workspaceId: string;
  workspaces: readonly Workspace[];
  missing: boolean;
  found?: boolean;
}) => {
  const sameAttempt = attemptKey !== "" && scope.attemptKey === attemptKey;
  const initialWorkspaceId =
    sameAttempt && scope.initialWorkspaceId
      ? scope.initialWorkspaceId
      : workspaceId;
  const settled = (sameAttempt ? scope.settled : false) || found;
  const candidates = candidateWorkspaces(workspaces, workspaceId);

  const shouldResolve = Boolean(
    missing &&
    !found &&
    attemptKey &&
    workspaceId &&
    workspaceId === initialWorkspaceId &&
    !settled &&
    candidates.length > 0,
  );

  return { initialWorkspaceId, settled, candidates, shouldResolve };
};

export const findResourceWorkspace = <T>({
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
  if (signal?.aborted || workspaces.length === 0) return Promise.resolve(null);

  return new Promise<WorkspaceMatch<T> | null>((resolve) => {
    const controllers = workspaces.map(() => new AbortController());
    const results: Array<
      { status: "pending" | "miss" } | { status: "hit"; data: T }
    > = workspaces.map(() => ({ status: "pending" }));

    let nextIndex = 0;
    let maxIndex = workspaces.length;
    let finished = false;

    const abortFrom = (startIndex: number) => {
      for (let i = startIndex; i < controllers.length; i += 1) {
        controllers[i]!.abort();
      }
    };

    const finish = (match: WorkspaceMatch<T> | null) => {
      if (finished) return;

      finished = true;
      abortFrom(0);
      signal?.removeEventListener("abort", onAbort);
      resolve(match);
    };

    const onAbort = () => finish(null);
    signal?.addEventListener("abort", onAbort, { once: true });

    const settle = () => {
      if (finished) return;

      for (let i = 0; i < workspaces.length; i += 1) {
        const entry = results[i]!;

        if (entry.status === "pending") return;

        if (entry.status === "hit") {
          finish({ workspace: workspaces[i]!, data: entry.data });
          return;
        }
      }

      finish(null);
    };

    const worker = async () => {
      while (!finished && nextIndex < maxIndex) {
        const index = nextIndex++;
        const workspace = workspaces[index]!;
        const controller = controllers[index]!;

        try {
          const data = await probe(workspace.id, controller.signal);

          if (data !== null && !controller.signal.aborted && !finished) {
            results[index] = { status: "hit", data };
            maxIndex = Math.min(maxIndex, index);
            abortFrom(index + 1);
          } else {
            results[index] = { status: "miss" };
          }
        } catch {
          results[index] = { status: "miss" };
        }

        settle();
      }
    };

    const workerCount = Math.min(Math.max(1, concurrency), workspaces.length);
    for (let i = 0; i < workerCount; i += 1) {
      void worker();
    }
  });
};
