import { useTaskVersions } from "@/hooks/use-tasks";
import type { PlaygroundModel } from "@/lib/playground";

// A router answers only for the candidates its version was trained on. Undefined
// while the versions load.
export const useRouterCandidates = (
  model: PlaygroundModel | undefined,
): { candidates: string[] | undefined; failed: boolean } => {
  const router = model?.kind === "router" ? model : undefined;
  const versions = useTaskVersions(router?.task ?? "");

  if (!router?.task) return { candidates: undefined, failed: false };

  // `<org>/<task>` serves the production version; `<org>/<task>/<version>` that version.
  const pinned = router.id.split("/").length > 2 ? router.id : undefined;
  const version = versions.data?.find((entry) =>
    pinned ? pinned.endsWith(`/${entry.name}`) : entry.is_production,
  );

  return {
    candidates:
      version?.adapter.format === "router_bundle"
        ? version.adapter.candidates
        : versions.isSuccess
          ? []
          : undefined,
    failed: versions.isError,
  };
};
