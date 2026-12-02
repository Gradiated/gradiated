import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  getTask,
  listTasks,
  listTaskVersions,
  promoteVersion,
} from "@/api/tasks";
import { canManageOrganization } from "@/lib/roles";
import { useProductContext } from "./use-product-context";

// Models (product tasks), their versions and the production pointer: the
// serving side that grad artifacts publish into.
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
