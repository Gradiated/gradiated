import { DownloadAdapterDialog } from "@/components/fine-tuning/download-adapter-dialog";
import { PromoteDialog } from "@/components/fine-tuning/promote-dialog";
import type { TaskRow, VersionView } from "@/store/fine-tuning-types";
import { useTaskVersions } from "@/hooks/use-tasks";

export type VersionAction = Readonly<{
  kind: "download" | "promote";
  versionId: string;
}>;

export const VersionActionDialog = ({
  task,
  action,
  onClose,
}: {
  task: TaskRow;
  action: VersionAction;
  onClose: () => void;
}) => {
  const versions = useTaskVersions(task.name).data ?? [];
  const version = versions.find(
    (candidate) => candidate.id === action.versionId,
  );
  const production = versions.find((candidate) => candidate.is_production);

  if (!version) return null;

  switch (action.kind) {
    case "download":
      return <DownloadAdapterDialog version={version} onClose={onClose} />;
    case "promote":
      return (
        <PromoteDialog
          task={task}
          version={version}
          production={production}
          onClose={onClose}
        />
      );
  }
};
