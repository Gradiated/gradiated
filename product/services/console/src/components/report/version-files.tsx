import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Download, Plus, Trash2 } from "@/components/pixel-icons";
import { useRef } from "react";
import { toast } from "sonner";

import {
  completeVersionFile,
  createVersionFile,
  deleteVersionFile,
  getVersionFileDownload,
  listVersionFiles,
} from "@/api/tasks";
import { RailSection } from "@/components/report/version-rail";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { LoadFailed } from "@/pages/console-page";
import { useProductContext } from "@/hooks/use-product-context";
import { tasksKey, useTaskActions } from "@/hooks/use-tasks";
import { errorMessage } from "@/lib/errors";
import { formatFileSize } from "@/lib/format";
import type { VersionView } from "@/store/fine-tuning-types";

type VersionFile = { id: string; name: string; size_bytes: number };

const versionFilesKey = (workspaceId: string, versionId: string) => [
  ...tasksKey(workspaceId),
  "files",
  versionId,
];

/* Only staff (or someone acting as a member) who can edit the model see a
   version's files; members do not. */
export const useCanManageVersionFiles = (task: string) => {
  const { user } = useProductContext();
  const { canEdit } = useTaskActions(task);

  return Boolean(
    canEdit &&
    ((user?.is_staff && user.email_verified) || user?.impersonated_by),
  );
};

/* A version's files, for the side column. Only staff (or someone acting as a
   member) see them: they attach a version's report, its data and its
   benchmark here, and download or remove them. */
export const VersionFiles = ({
  task,
  version,
}: {
  task: string;
  version: VersionView;
}) => {
  const { workspaceId } = useProductContext();
  const canManageFiles = useCanManageVersionFiles(task);
  const client = useQueryClient();
  const picker = useRef<HTMLInputElement>(null);
  const path = { workspace_id: workspaceId, task, version_id: version.id };
  const filesKey = versionFilesKey(workspaceId, version.id);
  const files = useQuery({
    queryKey: filesKey,
    queryFn: ({ signal }) => listVersionFiles(path, signal),
    enabled: Boolean(workspaceId && canManageFiles),
  });

  // A file can be the version's benchmark, which the model and the Models
  // list carry, so they refresh with the files.
  const refresh = () =>
    Promise.all([
      client.invalidateQueries({ queryKey: filesKey }),
      ...[["list"], ["task", task], ["versions", task]].map((key) =>
        client.invalidateQueries({
          queryKey: [...tasksKey(workspaceId), ...key],
        }),
      ),
    ]);

  const download = useMutation({
    mutationFn: (file: VersionFile) =>
      getVersionFileDownload({ ...path, file_id: file.id }),
    onSuccess: ({ url }) => {
      const link = document.createElement("a");
      link.href = url;
      link.referrerPolicy = "no-referrer";
      document.body.append(link);
      link.click();
      link.remove();
    },
    onError: (error) =>
      toast.error(errorMessage(error, "The file could not be downloaded.")),
  });
  const upload = useMutation({
    mutationFn: async (selected: File[]) => {
      for (const file of selected) {
        const grant = await createVersionFile(path, {
          name: file.name,
          size_bytes: file.size,
          content_type: file.type || "application/octet-stream",
        });
        const response = await fetch(grant.upload_url, {
          method: "PUT",
          body: file,
          credentials: "omit",
        });
        if (!response.ok)
          throw new Error(`${file.name} could not be uploaded.`);

        await completeVersionFile({ ...path, file_id: grant.id });
      }
    },
    onSuccess: (_, selected) =>
      toast.success(
        selected.length === 1
          ? `${selected[0]!.name} added.`
          : `${selected.length} files added.`,
      ),
    onError: (error) =>
      toast.error(errorMessage(error, "The files could not be uploaded.")),
    onSettled: refresh,
  });
  const remove = useMutation({
    mutationFn: (file: VersionFile) =>
      deleteVersionFile({ ...path, file_id: file.id }),
    onSuccess: (_, file) => toast.success(`${file.name} removed.`),
    onError: (error) =>
      toast.error(errorMessage(error, "The file could not be removed.")),
    onSettled: refresh,
  });

  if (!canManageFiles) return null;

  return (
    <RailSection
      title="Files"
      aside={
        canManageFiles ? (
          <>
            <input
              ref={picker}
              type="file"
              multiple
              aria-label="Add files"
              className="sr-only"
              onChange={(event) => {
                const selected = Array.from(event.target.files ?? []);
                event.target.value = "";
                if (selected.length) upload.mutate(selected);
              }}
            />
            <Button
              variant="ghost"
              size="xs"
              disabled={upload.isPending}
              onClick={() => picker.current?.click()}
            >
              <Plus />
              {upload.isPending ? "Uploading…" : "Add files"}
            </Button>
          </>
        ) : null
      }
    >
      {files.isPending ? (
        <div role="status" aria-label="Loading files" className="space-y-2">
          <Skeleton className="h-8 w-full" />
          <Skeleton className="h-8 w-full" />
        </div>
      ) : files.isError ? (
        <LoadFailed
          subject="files"
          retrying={files.isFetching}
          onRetry={() => void files.refetch()}
          className="min-h-0 py-4"
        />
      ) : (
        <ul className="flex flex-col gap-1.5">
          {files.data.data.map((file) => (
            <li key={file.id} className="flex items-center gap-2">
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="truncate font-mono text-xs">{file.name}</span>
                <span className="text-xs text-muted-foreground">
                  {formatFileSize(file.size_bytes)}
                </span>
              </span>
              {canManageFiles ? (
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={`Remove ${file.name}`}
                  disabled={remove.isPending}
                  onClick={() => remove.mutate(file)}
                >
                  <Trash2 />
                </Button>
              ) : null}
              <Button
                variant="outline"
                size="icon-sm"
                aria-label={`Download ${file.name}`}
                disabled={download.isPending}
                onClick={() => download.mutate(file)}
              >
                <Download />
              </Button>
            </li>
          ))}
          {!files.data.data.length ? (
            <li className="text-sm text-muted-foreground">No files yet.</li>
          ) : null}
        </ul>
      )}
    </RailSection>
  );
};

/* How the version's weights are built, in a line. */
export const adapterSummary = (version: VersionView) =>
  version.adapter.format === "cartridge"
    ? `Cartridge, ${version.adapter.num_tokens.toLocaleString()} tokens`
    : version.adapter.format === "router_bundle"
      ? `Router over ${version.adapter.candidates.join(", ")}; falls back to ${version.adapter.fallback_model}`
      : version.adapter.format === "decision_bundle"
        ? `Decision heads, ${Object.keys(version.adapter.questions).length.toLocaleString()} questions`
        : `LoRA, rank ${version.adapter.rank}`;
