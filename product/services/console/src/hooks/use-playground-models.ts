import { useQuery } from "@tanstack/react-query";

import { modelsQuery } from "@/api/queries";
import { useProductContext } from "@/hooks/use-product-context";
import { useTasks } from "@/hooks/use-tasks";
import { playgroundModels } from "@/lib/playground";

export const usePlaygroundModels = (version?: {
  name: string;
  task: string;
}) => {
  const hosted = useQuery(modelsQuery());
  const tasks = useTasks();
  const selectedOrganization = useProductContext().selectedOrganization;
  const organizationSlug = selectedOrganization?.slug;

  return {
    models: playgroundModels(
      hosted.data?.data ?? [],
      organizationSlug ? (tasks.data?.data ?? []) : [],
      organizationSlug ?? "",
      version,
      selectedOrganization?.cyber_access ?? false,
    ),
    hosted,
    tasks,
    settled: hosted.isSuccess && tasks.isSuccess,
  };
};
