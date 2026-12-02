import { Navigate } from "@tanstack/react-router";
import {
  ArrowLeft,
  Info,
  LoaderCircle,
  MoreHorizontal,
  Pencil,
  PlugZap,
  Plus,
  Trash2,
} from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { IntegrationInUseError } from "@/api/integrations";
import {
  IntegrationFields,
  IntegrationStatus,
  integrationUsage,
  ProviderIcon,
  ProviderPicker,
} from "@/components/training/integrations";
import { SkeletonRows, TableCard } from "@/components/training/training-ui";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import {
  useCreateIntegration,
  useDeleteIntegration,
  useIntegrations,
  useTestIntegration,
  useUpdateIntegration,
} from "@/hooks/use-grad";
import { useProductContext } from "@/hooks/use-product-context";
import { httpStatus } from "@/lib/errors";
import {
  useIntegrationsAvailable,
  useIntegrationsPageEnabled,
} from "@/lib/grad/config";
import {
  gradErrorMessage,
  integrationSaveMessage,
  isIntegrationsUnavailableError,
} from "@/lib/grad/errors";
import {
  defaultIntegrationName,
  emptyFormValues,
  enteredCredentials,
  integrationFormError,
  PROVIDERS,
  providerSpec,
  type Integration,
  type IntegrationFormValues,
  type ProviderSpec,
} from "@/lib/grad/integrations";
import { canManageOrganization } from "@/lib/roles";
import { LoadFailed } from "@/pages/console-page";
import { OrganizationIntegrations } from "@/pages/settings/organization-integrations";
import { SettingsHeader } from "@/pages/settings/settings-layout";

/**
 * One page for every integration: the organization's GitHub app and Slack
 * channel, and the workspace's training connections (when training is on).
 */
export const IntegrationsSettingsPage = () => {
  const enabled = useIntegrationsPageEnabled();
  const available = useIntegrationsAvailable();
  const { workspaceId, selectedOrganization, user } = useProductContext();

  if (enabled === "loading") return null;
  if (!enabled) return <Navigate to="/settings/workspace" replace />;

  return (
    <section aria-label="Integrations">
      <SettingsHeader
        title="Integrations"
        description="Connect GitHub and Slack for your organization, and observability, dataset and experiment-tracking tools for this workspace."
      />
      <div className="space-y-8">
        {selectedOrganization ? (
          <OrganizationIntegrations
            organizationId={selectedOrganization.id}
            organizationName={selectedOrganization.name}
            email={user?.email ?? ""}
            canManage={canManageOrganization(selectedOrganization)}
          />
        ) : null}
        {available === true ? (
          <WorkspaceIntegrations key={workspaceId} />
        ) : null}
      </div>
    </section>
  );
};

const WorkspaceIntegrations = () => {
  const integrations = useIntegrations();
  const test = useTestIntegration();
  const remove = useDeleteIntegration();

  const [adding, setAdding] = useState(false);
  const [rotating, setRotating] = useState<Integration | null>(null);
  const [deleting, setDeleting] = useState<Integration | null>(null);
  // What the server said uses the integration when it refused the delete.
  const [inUse, setInUse] = useState<string | null>(null);
  const { selectedOrganization } = useProductContext();

  const forbidden =
    integrations.isError && httpStatus(integrations.error) === 403;
  const unavailable =
    integrations.isError && isIntegrationsUnavailableError(integrations.error);
  const canManage =
    !integrations.isError && canManageOrganization(selectedOrganization);

  return (
    <section aria-labelledby="workspace-integrations" className="space-y-3">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 id="workspace-integrations" className="text-sm font-semibold">
            This workspace
          </h2>
          <p className="text-xs text-muted-foreground">
            Training connections for dataset sources, Hugging Face imports and
            training loggers.
          </p>
        </div>
        {canManage && integrations.data?.length ? (
          <Button type="button" size="sm" onClick={() => setAdding(true)}>
            <Plus />
            Add integration
          </Button>
        ) : null}
      </div>
      <IntegrationsSection
        integrations={integrations.data ?? []}
        loading={integrations.isPending}
        error={integrations.isError ? integrations.error : null}
        forbidden={forbidden}
        unavailable={unavailable}
        retrying={integrations.isFetching}
        onRetry={() => void integrations.refetch()}
        testing={test.isPending ? (test.variables ?? null) : null}
        {...(canManage
          ? {
              onAdd: () => setAdding(true),
              onTest: (integration: Integration) =>
                test.mutate(integration.name, {
                  onSuccess: (tested) =>
                    tested.status === "active"
                      ? toast.success(`${tested.name} is connected`)
                      : toast.error(
                          `${tested.name}: ${tested.lastError ?? "the connection test failed."}`,
                        ),
                  onError: (error) =>
                    toast.error(
                      gradErrorMessage(error, "Could not test the connection."),
                    ),
                }),
              onRotate: setRotating,
              onDelete: (integration: Integration) => {
                setInUse(null);
                setDeleting(integration);
              },
            }
          : {})}
      />

      {adding ? (
        <AddIntegrationDialog
          existing={integrations.data ?? []}
          onOpenChange={setAdding}
        />
      ) : null}

      {rotating ? (
        <RotateIntegrationDialog
          // The latest record, so a retry after a concurrent change sends
          // the host it has now.
          integration={
            integrations.data?.find((i) => i.name === rotating.name) ?? rotating
          }
          onOpenChange={(open) => {
            if (!open) setRotating(null);
          }}
        />
      ) : null}

      <Dialog
        open={deleting !== null}
        onOpenChange={(open) => {
          if (!open) setDeleting(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Delete {deleting?.name}?</DialogTitle>
            <DialogDescription>
              Its credentials are removed permanently. Sources, imports and
              training loggers can no longer use it.
            </DialogDescription>
          </DialogHeader>
          {inUse ? (
            <div
              role="alert"
              className="rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-xs text-destructive"
            >
              It can&apos;t be deleted while it&apos;s in use: {inUse}. Remove
              those first.
            </div>
          ) : null}
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => setDeleting(null)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={remove.isPending || !deleting || inUse !== null}
              onClick={() => {
                if (!deleting) return;
                const name = deleting.name;
                remove.mutate(name, {
                  onSuccess: () => {
                    setDeleting(null);
                    toast.success(`Deleted ${name}`);
                  },
                  onError: (error) => {
                    if (error instanceof IntegrationInUseError) {
                      setInUse(
                        integrationUsage({ usedBy: error.usedBy }) ??
                          "something in this workspace",
                      );
                      return;
                    }
                    toast.error(
                      gradErrorMessage(
                        error,
                        "Could not delete the integration.",
                      ),
                    );
                  },
                });
              }}
            >
              {remove.isPending ? (
                <LoaderCircle className="animate-spin" />
              ) : null}
              Delete integration
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
};

const Notice = ({ children }: { children: React.ReactNode }) => (
  <div
    role="status"
    className="flex items-start gap-2.5 rounded-xl border bg-muted/40 px-4 py-3 text-sm text-muted-foreground"
  >
    <Info className="mt-0.5 size-4 shrink-0" />
    <p>{children}</p>
  </div>
);

export const IntegrationsSection = ({
  integrations,
  loading,
  error,
  forbidden,
  unavailable,
  retrying,
  testing,
  onRetry,
  onAdd,
  onTest,
  onRotate,
  onDelete,
}: {
  integrations: readonly Integration[];
  loading: boolean;
  error: unknown;
  forbidden: boolean;
  unavailable: boolean;
  retrying?: boolean;
  testing?: string | null;
  onRetry?: () => void;
  onAdd?: () => void;
  onTest?: (integration: Integration) => void;
  onRotate?: (integration: Integration) => void;
  onDelete?: (integration: Integration) => void;
}) => {
  if (forbidden) {
    return (
      <Notice>
        Your role can&apos;t view or manage this workspace&apos;s integrations.
        Ask a workspace admin.
      </Notice>
    );
  }
  if (unavailable) {
    return (
      <Notice>
        Integrations aren&apos;t available yet: the server has no encryption key
        configured for their credentials.
      </Notice>
    );
  }
  if (error) {
    return (
      <LoadFailed
        subject="integrations"
        retrying={Boolean(retrying)}
        onRetry={onRetry ?? (() => {})}
      />
    );
  }
  if (!loading && integrations.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center gap-2 rounded-xl border bg-card px-5 py-10 text-center">
        <PlugZap className="size-5 text-muted-foreground" />
        <p className="text-sm font-medium">No integrations yet</p>
        <p className="max-w-md text-xs text-muted-foreground">
          Connect Langfuse, LangSmith, Braintrust, PostHog or Arize Phoenix to
          sync traces, Hugging Face for private imports, or Weights &amp; Biases
          and MLflow to log training runs.
        </p>
        {onAdd ? (
          <Button type="button" size="sm" className="mt-2" onClick={onAdd}>
            <Plus />
            Add integration
          </Button>
        ) : null}
      </div>
    );
  }

  const hasActions = Boolean(onTest ?? onRotate ?? onDelete);

  return (
    <TableCard label="Integrations">
      <Table>
        <TableHeader className="bg-muted/40">
          <TableRow className="hover:bg-transparent">
            <TableHead className="pl-5">Integration</TableHead>
            <TableHead>Status</TableHead>
            <TableHead>Used by</TableHead>
            {hasActions ? (
              <TableHead className="w-12 pr-5">
                <span className="sr-only">Actions</span>
              </TableHead>
            ) : null}
          </TableRow>
        </TableHeader>
        <TableBody>
          {loading ? (
            <SkeletonRows columns={hasActions ? 4 : 3} rows={3} />
          ) : null}
          {integrations.map((integration) => {
            const spec = providerSpec(integration.provider);
            const usage = integrationUsage(integration);
            const host = integration.host?.replace(/^https?:\/\//, "");

            return (
              <TableRow key={integration.name}>
                <TableCell className="pl-5">
                  <div className="flex items-center gap-3">
                    <ProviderIcon provider={integration.provider} />
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium">
                        {integration.name}
                      </p>
                      <p className="truncate text-xs text-muted-foreground">
                        {spec.name}
                        {host ? ` · ${host}` : ""}
                      </p>
                    </div>
                  </div>
                </TableCell>
                <TableCell className="max-w-56">
                  <IntegrationStatus integration={integration} compact />
                </TableCell>
                <TableCell className="text-xs">
                  {usage ? (
                    <UsageTooltip integration={integration} usage={usage} />
                  ) : (
                    <span className="text-muted-foreground">Not used</span>
                  )}
                </TableCell>
                {hasActions ? (
                  <TableCell className="pr-5 text-right">
                    <IntegrationActions
                      integration={integration}
                      usage={usage}
                      testing={testing === integration.name}
                      {...(onTest ? { onTest } : {})}
                      {...(onRotate ? { onRotate } : {})}
                      {...(onDelete ? { onDelete } : {})}
                    />
                  </TableCell>
                ) : null}
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </TableCard>
  );
};

const UsageTooltip = ({
  integration,
  usage,
}: {
  integration: Integration;
  usage: string;
}) => {
  const { sources, runs } = integration.usedBy;
  const datasets = [...new Set(sources.map((s) => s.dataset))];
  const lines = [
    ...datasets.map((dataset) => `Source on ${dataset}`),
    ...runs.map((run) => `Run ${run.name}`),
  ];

  if (!lines.length) return <>{usage}</>;

  return (
    <TooltipProvider>
      <Tooltip>
        <TooltipTrigger asChild>
          <span className="cursor-help underline decoration-dotted underline-offset-4">
            {usage}
          </span>
        </TooltipTrigger>
        <TooltipContent className="space-y-0.5">
          {lines.map((line) => (
            <p key={line}>{line}</p>
          ))}
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
};

const IntegrationActions = ({
  integration,
  usage,
  testing,
  onTest,
  onRotate,
  onDelete,
}: {
  integration: Integration;
  usage: string | null;
  testing: boolean;
  onTest?: (integration: Integration) => void;
  onRotate?: (integration: Integration) => void;
  onDelete?: (integration: Integration) => void;
}) => (
  <DropdownMenu>
    <DropdownMenuTrigger asChild>
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        aria-label={`Actions for ${integration.name}`}
      >
        {testing ? (
          <LoaderCircle className="animate-spin" />
        ) : (
          <MoreHorizontal />
        )}
      </Button>
    </DropdownMenuTrigger>
    <DropdownMenuContent align="end" className="w-56">
      {onTest ? (
        <DropdownMenuItem
          disabled={testing}
          onSelect={() => onTest(integration)}
        >
          <PlugZap />
          Test connection
        </DropdownMenuItem>
      ) : null}
      {onRotate ? (
        <DropdownMenuItem onSelect={() => onRotate(integration)}>
          <Pencil />
          Update credentials
        </DropdownMenuItem>
      ) : null}
      {onDelete ? (
        <>
          <DropdownMenuSeparator />
          {usage ? (
            <TooltipProvider>
              <Tooltip>
                <TooltipTrigger asChild>
                  <div>
                    <DropdownMenuItem disabled className="text-destructive">
                      <Trash2 />
                      Delete
                    </DropdownMenuItem>
                  </div>
                </TooltipTrigger>
                <TooltipContent side="left">
                  In use by {usage}. Remove those first.
                </TooltipContent>
              </Tooltip>
            </TooltipProvider>
          ) : (
            <DropdownMenuItem
              className="text-destructive focus:text-destructive"
              onSelect={() => onDelete(integration)}
            >
              <Trash2 />
              Delete
            </DropdownMenuItem>
          )}
        </>
      ) : null}
    </DropdownMenuContent>
  </DropdownMenu>
);

const FormError = ({ error }: { error: string | null }) =>
  error ? (
    <div
      role="alert"
      className="rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-xs text-destructive"
    >
      {error}
    </div>
  ) : null;

const AddIntegrationDialog = ({
  existing,
  onOpenChange,
}: {
  existing: readonly Integration[];
  onOpenChange: (open: boolean) => void;
}) => {
  const create = useCreateIntegration();
  const update = useUpdateIntegration();
  const [spec, setSpec] = useState<ProviderSpec | null>(null);
  // The generated name is fixed when the provider is picked, so a retry after
  // a lost create sends the same name (and finds what that create saved).
  const [generatedName, setGeneratedName] = useState("");
  const [values, setValues] = useState<IntegrationFormValues>(emptyFormValues);
  // Set once a created integration failed its test, so a retry rotates it.
  const [created, setCreated] = useState<Integration | null>(null);
  const [error, setError] = useState<string | null>(null);
  const saving = create.isPending || update.isPending;

  const submit = async () => {
    if (!spec) return;
    const problem = integrationFormError(spec, values, Boolean(created));
    if (problem) {
      setError(problem);
      return;
    }
    setError(null);
    const host = values.host.trim();
    const credentials = enteredCredentials(spec, values);
    try {
      const tested = created
        ? await update.mutateAsync({ integration: created, host, credentials })
        : await create.mutateAsync({
            provider: spec.id,
            name: values.name.trim() || generatedName,
            ...(host ? { host } : {}),
            credentials,
          });
      if (tested.status === "failing") {
        setCreated(tested);
        setError(
          `Saved as ${tested.name}, but the connection test failed: ${
            tested.lastError ?? "the provider rejected the credentials."
          } Fix the credentials and retry, or close and fix it later.`,
        );
        return;
      }
      toast.success(`Connected ${spec.name} as ${tested.name}`);
      onOpenChange(false);
    } catch (err) {
      setError(integrationSaveMessage(err, `Could not connect ${spec.name}.`));
    }
  };

  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>
            {spec ? `Connect ${spec.name}` : "Add integration"}
          </DialogTitle>
          <DialogDescription>
            {spec
              ? "The connection is tested as soon as it is saved."
              : "Choose the tool to connect."}
          </DialogDescription>
        </DialogHeader>
        <FormError error={error} />
        {spec ? (
          <IntegrationFields
            spec={spec}
            values={values}
            onChange={setValues}
            rotating={Boolean(created)}
            namePlaceholder={generatedName}
          />
        ) : (
          <ProviderPicker
            providers={PROVIDERS}
            onPick={(next) => {
              setSpec(next);
              setGeneratedName(defaultIntegrationName(next.id, existing));
              setValues(emptyFormValues());
              setError(null);
            }}
          />
        )}
        {spec ? (
          <DialogFooter>
            {created ? null : (
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  setSpec(null);
                  setError(null);
                }}
              >
                <ArrowLeft />
                Back
              </Button>
            )}
            <Button
              type="button"
              disabled={saving}
              onClick={() => void submit()}
            >
              {saving ? <LoaderCircle className="animate-spin" /> : null}
              {created ? "Retry connection" : "Connect and test"}
            </Button>
          </DialogFooter>
        ) : null}
      </DialogContent>
    </Dialog>
  );
};

const RotateIntegrationDialog = ({
  integration,
  onOpenChange,
}: {
  integration: Integration;
  onOpenChange: (open: boolean) => void;
}) => {
  const update = useUpdateIntegration();
  const spec = providerSpec(integration.provider);
  const [values, setValues] = useState<IntegrationFormValues>(emptyFormValues);
  const [error, setError] = useState<string | null>(null);
  const usedBySources = integration.usedBy.sources.length > 0;

  const submit = async () => {
    const problem = integrationFormError(spec, values, true);
    const host = values.host.trim();
    const credentials = enteredCredentials(spec, values);
    if (problem || (!host && Object.keys(credentials).length === 0)) {
      setError(problem ?? "Enter new credentials or a new host.");
      return;
    }
    setError(null);
    try {
      const tested = await update.mutateAsync({
        integration,
        host,
        credentials,
      });
      if (tested.status === "failing") {
        setError(
          `Updated, but the connection test failed: ${
            tested.lastError ?? "the provider rejected the credentials."
          }`,
        );
        return;
      }
      toast.success(
        usedBySources
          ? `Updated ${integration.name}; its paused sources resume`
          : `Updated ${integration.name}`,
      );
      onOpenChange(false);
    } catch (err) {
      setError(
        integrationSaveMessage(err, "Could not update the integration."),
      );
    }
  };

  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Update {integration.name}</DialogTitle>
          <DialogDescription>
            Rotate the {spec.name} credentials or change the host. Only the
            fields you fill in change.
            {usedBySources
              ? " Sources paused after failed syncs resume when you save."
              : ""}
          </DialogDescription>
        </DialogHeader>
        <FormError error={error} />
        <IntegrationFields
          spec={spec}
          values={values}
          onChange={setValues}
          rotating
          idPrefix="rotate"
        />
        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            onClick={() => onOpenChange(false)}
          >
            Cancel
          </Button>
          <Button
            type="button"
            disabled={update.isPending}
            onClick={() => void submit()}
          >
            {update.isPending ? (
              <LoaderCircle className="animate-spin" />
            ) : null}
            Save and test
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
