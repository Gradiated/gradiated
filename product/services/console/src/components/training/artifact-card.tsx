import { ModelLabel } from "@/components/model-label";
import { DetailList, SectionCard } from "@/components/training/training-ui";
import { Skeleton } from "@/components/ui/skeleton";
import { formatBytes } from "@/lib/grad/format";
import { DEPLOYABLE_FORMATS, FORMAT_LABEL } from "@/lib/grad/labels";
import type { Artifact } from "@/lib/grad/types";

/** Whether the console's Deploy can publish this artifact's format. */
export const isDeployableArtifact = (artifact: Artifact) =>
  Boolean(artifact.format && DEPLOYABLE_FORMATS.has(artifact.format));

/** What the run trained. Download and Deploy live in the run page's header. */
export const ArtifactCard = ({
  artifact,
  loading,
  canDeploy,
}: {
  artifact: Artifact | undefined;
  loading: boolean;
  canDeploy: boolean;
}) => {
  if (loading || !artifact) {
    return (
      <SectionCard title="Artifact">
        {loading ? (
          <Skeleton className="h-24 w-full" />
        ) : (
          <p className="text-sm text-muted-foreground">
            The artifact is uploaded when the run completes.
          </p>
        )}
      </SectionCard>
    );
  }

  return (
    <SectionCard title="Artifact">
      <DetailList
        items={[
          {
            label: "Format",
            value: artifact.format
              ? (FORMAT_LABEL[artifact.format] ?? artifact.format)
              : "—",
          },
          {
            label: "Base model",
            value: <ModelLabel id={artifact.baseModel} />,
          },
          { label: "Size", value: formatBytes(artifact.sizeBytes) },
          {
            label: "ID",
            value: (
              <code className="font-mono text-xs" title={artifact.id}>
                {artifact.id}
              </code>
            ),
          },
        ]}
      />
      {!isDeployableArtifact(artifact) ? (
        <p className="mt-4 text-xs text-muted-foreground">
          Deploy supports LoRA adapters and cartridges for now.
        </p>
      ) : !canDeploy ? (
        <p className="mt-4 text-xs text-muted-foreground">
          Only workspace admins can deploy models.
        </p>
      ) : null}
    </SectionCard>
  );
};
