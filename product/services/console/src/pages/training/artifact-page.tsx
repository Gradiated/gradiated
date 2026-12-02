import { useParams } from "@tanstack/react-router";

import { ModelLabel } from "@/components/model-label";
import { ArtifactCard } from "@/components/training/artifact-card";
import { BackLink, SectionCard } from "@/components/training/training-ui";
import { Skeleton } from "@/components/ui/skeleton";
import { useArtifact } from "@/hooks/use-grad";
import { useProductContext } from "@/hooks/use-product-context";
import { FORMAT_LABEL, RECIPE_LABEL } from "@/lib/grad/labels";
import type { Artifact } from "@/lib/grad/types";
import { canManageOrganization } from "@/lib/roles";
import { ConsolePage, LoadFailed } from "@/pages/console-page";

export const ArtifactPage = () => {
  const { workspaceId } = useProductContext();
  const { artifactId } = useParams({
    from: "/_training/training/artifacts/$artifactId",
  });

  return (
    <ArtifactPageBody key={`${workspaceId}:${artifactId}`} id={artifactId} />
  );
};

const back = <BackLink to="/training/artifacts">Artifacts</BackLink>;

const ArtifactPageBody = ({ id }: { id: string }) => {
  const artifact = useArtifact(id);

  if (artifact.isPending) {
    return (
      <ConsolePage page="training" title="Artifact" width="wide" back={back}>
        <div role="status" aria-label="Loading artifact" className="space-y-5">
          <Skeleton className="h-36 w-full rounded-xl" />
          <Skeleton className="h-56 w-full rounded-xl" />
        </div>
      </ConsolePage>
    );
  }

  if (artifact.isError) {
    return (
      <ConsolePage page="training" title="Artifact" width="wide" back={back}>
        <LoadFailed
          subject="this artifact"
          retrying={artifact.isFetching}
          onRetry={() => void artifact.refetch()}
          className="rounded-xl border bg-card"
        />
      </ConsolePage>
    );
  }

  return <ArtifactDetail artifact={artifact.data} />;
};

const ArtifactDetail = ({ artifact }: { artifact: Artifact }) => {
  const { selectedOrganization } = useProductContext();
  return (
    <ConsolePage
      page="training"
      title={`${artifact.name}@${artifact.version}`}
      description={
        <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <span>{FORMAT_LABEL[artifact.format] ?? artifact.format}</span>
          <span>
            {RECIPE_LABEL[artifact.recipeKind] ?? artifact.recipeKind}
          </span>
          <ModelLabel
            id={artifact.baseModel}
            className="text-sm text-foreground"
          />
        </span>
      }
      width="wide"
      back={back}
    >
      <div className="space-y-5">
        <ArtifactCard
          artifact={artifact}
          loading={false}
          canDeploy={canManageOrganization(selectedOrganization)}
        />

        {Object.keys(artifact.manifest ?? {}).length > 0 ? (
          <SectionCard title="Manifest">
            <pre className="overflow-x-auto rounded-lg bg-muted/40 p-3 font-mono text-xs">
              {JSON.stringify(artifact.manifest, null, 2)}
            </pre>
          </SectionCard>
        ) : null}
      </div>
    </ConsolePage>
  );
};
