import { modelDisplayName } from "@gradiated/contracts/model-catalog";
import { TrafficChart } from "./traffic-chart";
import {
  ChevronDown,
  FlaskConical,
  MoreHorizontal,
} from "@/components/pixel-icons";
import { useState } from "react";

import { UntrainedTaskState } from "@/components/fine-tuning/untrained-task-state";
import { Link } from "@tanstack/react-router";
import { usePrivateModelName } from "@/hooks/use-private-model-name";
import { useTaskVersions } from "@/hooks/use-tasks";
import { TRAINING_AVAILABLE } from "@/lib/grad/config";
import { QueryState } from "./query-state";
import {
  VersionActionButtons,
  VersionEvaluation,
  type VersionAction,
} from "@/components/fine-tuning/version-actions";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type { TaskRow, VersionView } from "@/store/fine-tuning-types";
import { currentVersion } from "@/store/fine-tuning-views";

const VERSIONS_PAGE = 5;

const VERSION_MENU = [
  { kind: "promote", label: "Promote" },
  { kind: "use", label: "Use this version" },
  { kind: "download", label: "Download adapter" },
] as const satisfies readonly { kind: VersionAction["kind"]; label: string }[];

const VersionMeta = ({ version }: { version: VersionView }) => (
  <>
    based on{" "}
    <code className="rounded bg-muted px-1 py-0.5 font-mono text-[0.9em]">
      {modelDisplayName(version.base_model_id)}
    </code>{" "}
    ·{" "}
    {new Date(version.created_at).toLocaleDateString(undefined, {
      dateStyle: "medium",
    })}{" "}
    ·{" "}
    {version.adapter.source
      ? `From ${version.adapter.source.artifact_id}`
      : version.training_run_id
        ? "Trained"
        : "Uploaded"}
    {version.adapter.validated_base_model_revision &&
    !version.adapter.base_model_revision
      ? " · Training checkpoint unverified"
      : version.adapter.validated_base_model_revision &&
          version.adapter.base_model_revision !==
            version.adapter.validated_base_model_revision
        ? " · Different training checkpoint"
        : ""}
    {version.status === "unavailable" ? " · Not yet served" : ""}
  </>
);

const VersionRow = ({
  version,
  open,
  onToggle,
  onAction,
}: {
  version: VersionView;
  open: boolean;
  onToggle: () => void;
  onAction: (action: VersionAction) => void;
}) => (
  <div className="border-b last:border-b-0">
    <div className="flex items-center justify-between gap-4 pr-5 hover:bg-muted/30">
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        className="flex min-w-0 flex-1 items-center gap-3 py-3 pl-5 text-left"
      >
        <ChevronDown
          className={`size-4 shrink-0 text-muted-foreground transition-transform ${open ? "" : "-rotate-90"}`}
        />
        <div className="min-w-0">
          <span className="font-mono text-sm font-medium">{version.name}</span>
          <p className="mt-0.5 text-xs text-muted-foreground">
            <VersionMeta version={version} />
          </p>
        </div>
      </button>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            variant="ghost"
            size="icon"
            className="size-8 shrink-0"
            aria-label={`Actions for ${version.name}`}
          >
            <MoreHorizontal className="size-4" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem asChild>
            <Link
              to="/tasks/$taskId/versions/$versionId"
              params={{ taskId: version.task, versionId: version.id }}
            >
              View report
            </Link>
          </DropdownMenuItem>
          {VERSION_MENU.map((item) => (
            <DropdownMenuItem
              key={item.kind}
              disabled={item.kind === "use" && version.status !== "available"}
              onSelect={() =>
                onAction({ kind: item.kind, versionId: version.id })
              }
            >
              {item.label}
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
    {open ? (
      <div className="border-t px-5 py-5">
        <VersionEvaluation version={version} />
      </div>
    ) : null}
  </div>
);

const CurrentVersion = ({
  task,
  version,
  onAction,
}: {
  task: TaskRow;
  version: VersionView;
  onAction: (action: VersionAction) => void;
}) => {
  const modelName = usePrivateModelName();

  return (
    <section className="rounded-xl border bg-card shadow-sm">
      <div className="flex flex-col gap-4 px-5 py-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="break-all font-mono text-lg font-semibold tracking-[-0.02em]">
              {version.is_production
                ? modelName(task.name)
                : modelName(task.name, version.name)}
            </h2>
            {version.is_production ? (
              <Badge className="bg-success text-white hover:bg-success">
                Production
              </Badge>
            ) : (
              <Badge variant="outline" className="text-muted-foreground">
                Not in production
              </Badge>
            )}
          </div>
          <p className="mt-1 text-xs text-muted-foreground">
            {version.is_production ? (
              <>
                <code className="rounded bg-muted px-1 py-0.5 font-mono text-[0.9em]">
                  {version.name}
                </code>{" "}
                ·{" "}
              </>
            ) : null}
            <VersionMeta version={version} />
          </p>
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <Button size="sm" variant="outline" asChild>
            <Link
              to="/tasks/$taskId/versions/$versionId"
              params={{ taskId: task.name, versionId: version.id }}
            >
              View report
            </Link>
          </Button>
          {!version.is_production ? (
            <Button
              size="sm"
              variant="outline"
              onClick={() =>
                onAction({ kind: "promote", versionId: version.id })
              }
            >
              Promote
            </Button>
          ) : null}
          <VersionActionButtons version={version} onAction={onAction} />
        </div>
      </div>
      <div className="border-t px-5 py-5">
        <VersionEvaluation version={version} />
      </div>
    </section>
  );
};

export const TaskModelTab = ({
  task,
  onVersionAction,
}: {
  task: TaskRow;
  onVersionAction: (action: VersionAction) => void;
}) => {
  const query = useTaskVersions(task.name);
  const versions = query.data ?? [];
  const [openVersionId, setOpenVersionId] = useState<string | null>(null);
  const [versionsShown, setVersionsShown] = useState(VERSIONS_PAGE);

  const current = currentVersion(versions);
  const otherVersions = versions.filter((version) => version !== current);
  const hiddenVersions = otherVersions.length - versionsShown;

  if (query.isPending || query.error) return <QueryState query={query} />;

  return (
    <div className="space-y-5">
      {current ? (
        <>
          <CurrentVersion
            task={task}
            version={current}
            onAction={onVersionAction}
          />
          {otherVersions.length ? (
            <section>
              <h2 className="mb-2 text-sm font-medium">Other versions</h2>
              <div className="overflow-hidden rounded-lg border bg-card">
                {otherVersions.slice(0, versionsShown).map((version) => (
                  <VersionRow
                    key={version.id}
                    version={version}
                    open={openVersionId === version.id}
                    onToggle={() =>
                      setOpenVersionId((open) =>
                        open === version.id ? null : version.id,
                      )
                    }
                    onAction={onVersionAction}
                  />
                ))}
              </div>
              {hiddenVersions > 0 ? (
                <Button
                  variant="ghost"
                  size="sm"
                  className="mt-2"
                  onClick={() =>
                    setVersionsShown((shown) => shown + VERSIONS_PAGE)
                  }
                >
                  Show {Math.min(VERSIONS_PAGE, hiddenVersions)} more
                </Button>
              ) : null}
            </section>
          ) : null}
        </>
      ) : (
        <UntrainedTaskState
          title="No model yet"
          icon={<FlaskConical className="size-5 text-muted-foreground" />}
          action={
            TRAINING_AVAILABLE ? (
              <Button variant="link" size="sm" className="mt-1" asChild>
                <Link to="/training/runs/new">Train a model →</Link>
              </Button>
            ) : undefined
          }
        />
      )}
      <TrafficChart />
    </div>
  );
};
