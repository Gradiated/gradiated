import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import type { Workspace } from "@/api/queries";
import { useProductContext } from "@/hooks/use-product-context";
import {
  EMPTY_WORKSPACE_RESOLUTION_SCOPE,
  deriveWorkspaceResolution,
  findResourceWorkspace,
  type WorkspaceResolutionScope,
} from "@/lib/resource-workspace";

export interface UseSwitchToResourceWorkspaceOptions<T> {
  resourceKey: string;
  missing: boolean;
  probe: (workspaceId: string, signal: AbortSignal) => Promise<T | null>;
  onFound?: (workspace: Workspace, data: T) => void;
}

export const useSwitchToResourceWorkspace = <T>({
  resourceKey,
  missing,
  probe,
  onFound,
}: UseSwitchToResourceWorkspaceOptions<T>): { resolving: boolean } => {
  const { organizationId, workspaceId, workspaces, selectWorkspace } =
    useProductContext();

  const attemptKey =
    organizationId && resourceKey ? `${organizationId}:${resourceKey}` : "";

  const [scope, setScope] = useState<WorkspaceResolutionScope>(
    EMPTY_WORKSPACE_RESOLUTION_SCOPE,
  );

  const { initialWorkspaceId, candidates, shouldResolve } =
    deriveWorkspaceResolution({
      scope,
      attemptKey,
      workspaceId,
      workspaces,
      missing,
    });
  const candidateIds = candidates.map((workspace) => workspace.id).join(",");

  const probeRef = useRef(probe);
  probeRef.current = probe;

  const onFoundRef = useRef(onFound);
  onFoundRef.current = onFound;

  const candidatesRef = useRef(candidates);
  candidatesRef.current = candidates;

  useEffect(() => {
    if (!attemptKey || !workspaceId) return;

    setScope((current) =>
      current.attemptKey === attemptKey && current.initialWorkspaceId
        ? current
        : { attemptKey, initialWorkspaceId: workspaceId, settled: false },
    );
  }, [attemptKey, workspaceId]);

  useEffect(() => {
    if (!shouldResolve) return;

    const controller = new AbortController();

    void findResourceWorkspace({
      workspaces: candidatesRef.current,
      probe: (candidateId, signal) => probeRef.current(candidateId, signal),
      signal: controller.signal,
    }).then((match) => {
      if (controller.signal.aborted) return;

      if (match) {
        onFoundRef.current?.(match.workspace, match.data);
        setScope({ attemptKey, initialWorkspaceId, settled: true });
        selectWorkspace(match.workspace.id);
        toast.info(`Switched to ${match.workspace.name}`, {
          id: "workspace-auto-switch",
        });

        return;
      }

      setScope({ attemptKey, initialWorkspaceId, settled: true });
    });

    return () => controller.abort();
  }, [
    shouldResolve,
    attemptKey,
    initialWorkspaceId,
    candidateIds,
    selectWorkspace,
  ]);

  return { resolving: shouldResolve };
};
