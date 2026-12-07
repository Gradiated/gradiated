import {
  useMutation,
  useQueries,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import {
  getTask,
  listTasks,
  listTaskVersions,
  promoteVersion,
} from "@/api/tasks";
import type { components } from "@/api/schema";
import { canManageOrganization } from "@/lib/roles";
import { useProductContext } from "./use-product-context";

export const tasksKey = (workspace: string) => ["tasks", workspace] as const;

export const useTasks = ({ enabled = true }: { enabled?: boolean } = {}) => {
  const { workspaceId } = useProductContext();

  return useQuery({
    queryKey: [...tasksKey(workspaceId), "list"],
    queryFn: ({ signal }) => listTasks(workspaceId, signal),
    enabled: enabled && Boolean(workspaceId),
    staleTime: 300_000,
    refetchInterval: 300_000,
    refetchOnWindowFocus: "always",
  });
};

export const useTask = (task: string) => {
  const { workspaceId } = useProductContext();

  return useQuery({
    queryKey: [...tasksKey(workspaceId), "task", task],
    queryFn: ({ signal }) => getTask(workspaceId, task, signal),
    enabled: Boolean(workspaceId && task),
    staleTime: 300_000,
    refetchInterval: 300_000,
    refetchOnWindowFocus: "always",
  });
};

export const useTaskVersions = (task: string) => {
  const { workspaceId } = useProductContext();

  return useQuery({
    queryKey: [...tasksKey(workspaceId), "versions", task],
    queryFn: async ({ signal }) =>
      (await listTaskVersions(workspaceId, task, signal)).data,
    enabled: Boolean(workspaceId && task),
    staleTime: 300_000,
    refetchInterval: 300_000,
    refetchOnWindowFocus: "always",
  });
};

// The API has no lookup by artifact, so this reads every model's versions.
export type ArtifactDeployment = {
  task: string;
  version: components["schemas"]["TaskVersion"];
};

export const useArtifactDeployments = (
  artifactRef: string | null,
  baseModelId: string,
): ArtifactDeployment[] => {
  const { workspaceId } = useProductContext();
  const tasks = useTasks({ enabled: Boolean(artifactRef) });
  // Publishing adds a bundle only to a model on its own base, so only those can serve it.
  const names = (tasks.data?.data ?? [])
    .filter((t) => t.base_model_id === baseModelId)
    .map((t) => t.name);

  return useQueries({
    queries: names.map((task) => ({
      queryKey: [...tasksKey(workspaceId), "versions", task],
      queryFn: async ({ signal }: { signal: AbortSignal }) =>
        (await listTaskVersions(workspaceId, task, signal)).data,
      enabled: Boolean(workspaceId && artifactRef),
      staleTime: 300_000,
    })),
    combine: (results) =>
      results.flatMap((r, i) =>
        (r.data ?? [])
          .filter(
            (v) =>
              v.status === "available" &&
              "source" in v.adapter &&
              v.adapter.source?.artifact_id === artifactRef,
          )
          .map((version) => ({ task: names[i]!, version })),
      ),
  });
};

export const useTaskActions = (task: string) => {
  const { workspaceId, selectedOrganization } = useProductContext();
  const client = useQueryClient();
  const promote = useMutation({
    mutationFn: (versionId: string) =>
      promoteVersion(workspaceId, task, versionId),
    onSuccess: () =>
      client.invalidateQueries({ queryKey: tasksKey(workspaceId) }),
  });
  const canEdit = canManageOrganization(selectedOrganization);

  return { promote, canEdit };
};
