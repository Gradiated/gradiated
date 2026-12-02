import { Navigate } from "@tanstack/react-router";
import {
  ExternalLink,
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
import { Timestamp } from "@/components/timestamp";
import {
  IntegrationFields,
  IntegrationStatus,
  integrationUsage,
  ProviderIcon,
  USE_LABEL,
} from "@/components/training/integrations";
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
import { Skeleton } from "@/components/ui/skeleton";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import {
  useDeleteIntegration,
  useIntegrations,
  useTestIntegration,
  useUpdateIntegration,
} from "@/hooks/use-grad";
import { useIntegrationConnection } from "@/hooks/use-integration-connection";
import { useProductContext } from "@/hooks/use-product-context";
import { httpStatus } from "@/lib/errors";
import { TRAINING_AVAILABLE } from "@/lib/grad/config";
import {
  gradErrorMessage,
  integrationSaveMessage,
  isIntegrationsUnavailableError,
} from "@/lib/grad/errors";
import {
  emptyFormValues,
  enteredCredentials,
  integrationFormError,
  integrationsFor,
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

export const IntegrationsSettingsPage = () => {
  const { workspaceId, selectedOrganization, user } = useProductContext();

  if (!TRAINING_AVAILABLE) return <Navigate to="/settings/workspace" replace />;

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
        <WorkspaceIntegrations key={workspaceId} />
      </div>
    </section>
  );
};

const WorkspaceIntegrations = () => {
  const integrations = useIntegrations();
  const test = useTestIntegration();
  const remove = useDeleteIntegration();

  const [connecting, setConnecting] = useState<ProviderSpec | null>(null);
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
      <div>
        <h2 id="workspace-integrations" className="text-sm font-semibold">
          Workspace
        </h2>
        <p className="text-xs text-muted-foreground">
          Training connections for dataset sources, Hugging Face imports and
          training loggers.
        </p>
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
              onConnect: setConnecting,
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

      {connecting ? (
        <ConnectIntegrationDialog
          spec={connecting}
          existing={integrations.data ?? []}
          onOpenChange={(open) => {
            if (!open) setConnecting(null);
          }}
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

/**
 * Every provider the workspace can connect, grouped by what training uses it
 * for. Connected integrations sit under their provider with their status,
 * last error, usage and actions.
 */
export const IntegrationsSection = ({
  integrations,
  loading,
  error,
  forbidden,
  unavailable,
  retrying,
  testing,
  onRetry,
  onConnect,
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
  onConnect?: (spec: ProviderSpec) => void;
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

  const groups = (Object.keys(USE_LABEL) as ProviderSpec["use"][]).map(
    (use) => ({ use, specs: PROVIDERS.filter((spec) => spec.use === use) }),
  );

  return (
    <div className="space-y-5">
      {groups.map((group) => (
        <div key={group.use} className="space-y-1.5">
          <h3 className="text-xs font-medium text-muted-foreground">
            {USE_LABEL[group.use]}
          </h3>
          <ul
            aria-label={USE_LABEL[group.use]}
            className="divide-y rounded-xl border bg-card"
          >
            {group.specs.map((spec) => (
              <ProviderRow
                key={spec.id}
                spec={spec}
                connected={integrationsFor(integrations, spec.id)}
                loading={loading}
                testing={testing ?? null}
                {...(onConnect ? { onConnect } : {})}
                {...(onTest ? { onTest } : {})}
                {...(onRotate ? { onRotate } : {})}
                {...(onDelete ? { onDelete } : {})}
              />
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
};

const ProviderRow = ({
  spec,
  connected,
  loading,
  testing,
  onConnect,
  onTest,
  onRotate,
  onDelete,
}: {
  spec: ProviderSpec;
  connected: readonly Integration[];
  loading: boolean;
  testing: string | null;
  onConnect?: (spec: ProviderSpec) => void;
  onTest?: (integration: Integration) => void;
  onRotate?: (integration: Integration) => void;
  onDelete?: (integration: Integration) => void;
}) => (
  <li className="space-y-3 px-4 py-3">
    <div className="flex items-center gap-3">
      <ProviderIcon provider={spec.id} />
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium">{spec.name}</p>
        <p className="text-xs text-muted-foreground">{spec.description}</p>
      </div>
      {onConnect ? (
        <Button
          type="button"
          variant="outline"
          size="sm"
          // The list must load first: the form proposes a name no other
          // integration has.
          disabled={loading}
          aria-label={
            connected.length
              ? `Connect another ${spec.name} account`
              : `Connect ${spec.name}`
          }
          onClick={() => onConnect(spec)}
        >
          {connected.length ? <Plus /> : null}
          Connect
        </Button>
      ) : null}
    </div>
    {loading ? (
      <Skeleton className="h-4 w-40 sm:ml-11" />
    ) : connected.length ? (
      <ul
        aria-label={`${spec.name} integrations`}
        className="space-y-2 sm:pl-11"
      >
        {connected.map((integration) => (
          <ConnectedIntegration
            key={integration.name}
            integration={integration}
            testing={testing === integration.name}
            {...(onTest ? { onTest } : {})}
            {...(onRotate ? { onRotate } : {})}
            {...(onDelete ? { onDelete } : {})}
          />
        ))}
      </ul>
    ) : null}
  </li>
);

const ConnectedIntegration = ({
  integration,
  testing,
  onTest,
  onRotate,
  onDelete,
}: {
  integration: Integration;
  testing: boolean;
  onTest?: (integration: Integration) => void;
  onRotate?: (integration: Integration) => void;
  onDelete?: (integration: Integration) => void;
}) => {
  const usage = integrationUsage(integration);
  const host = integration.host?.replace(/^https?:\/\//, "");
  const error = integration.status === "failing" ? integration.lastError : null;

  return (
    <li className="flex items-start gap-3 rounded-lg border bg-muted/20 px-3 py-2.5">
      <div className="min-w-0 flex-1 space-y-1">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className="font-mono text-xs font-medium">
            {integration.name}
          </span>
          <IntegrationStatus integration={integration} compact />
          {host ? (
            <span className="min-w-0 truncate text-xs text-muted-foreground">
              {host}
            </span>
          ) : null}
        </div>
        {error ? <p className="text-xs text-destructive">{error}</p> : null}
        <p className="text-xs text-muted-foreground">
          {usage ? (
            <>
              Used by <UsageTooltip integration={integration} usage={usage} />
            </>
          ) : (
            "Not used"
          )}
          {integration.lastCheckedAt ? (
            <>
              {" · "}Checked <Timestamp value={integration.lastCheckedAt} />
            </>
          ) : null}
        </p>
      </div>
      {(onTest ?? onRotate ?? onDelete) ? (
        <IntegrationActions
          integration={integration}
          usage={usage}
          testing={testing}
          {...(onTest ? { onTest } : {})}
          {...(onRotate ? { onRotate } : {})}
          {...(onDelete ? { onDelete } : {})}
        />
      ) : null}
    </li>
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
          <span className="cursor-help text-foreground underline decoration-dotted underline-offset-4">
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

/** One provider's typed form: saved, then tested at once. */
export const ConnectIntegrationDialog = ({
  spec,
  existing,
  onOpenChange,
}: {
  spec: ProviderSpec;
  existing: readonly Integration[];
  onOpenChange: (open: boolean) => void;
}) => {
  const connection = useIntegrationConnection({ spec, existing });
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    setError(null);
    const result = await connection.connect(spec);
    if (result.error !== undefined) {
      setError(result.error);
      return;
    }
    toast.success(`Connected ${spec.name} as ${result.integration.name}`);
    onOpenChange(false);
  };

  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <div className="flex items-center gap-3">
            <ProviderIcon provider={spec.id} />
            <DialogTitle>Connect {spec.name}</DialogTitle>
          </div>
          <DialogDescription>
            {spec.description} The connection is tested as soon as it is saved.
          </DialogDescription>
        </DialogHeader>
        <FormError error={error} />
        <IntegrationFields
          spec={spec}
          values={connection.values}
          onChange={connection.setValues}
          rotating={Boolean(connection.created)}
          namePlaceholder={connection.generatedName}
        />
        <DialogFooter className="flex flex-wrap items-center justify-between gap-2 sm:justify-between">
          <a
            href={spec.docsUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
          >
            {spec.name} setup guide
            <ExternalLink aria-hidden="true" className="size-3" />
          </a>
          <div className="flex gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
            >
              {connection.created ? "Close" : "Cancel"}
            </Button>
            <Button
              type="button"
              disabled={connection.saving}
              onClick={() => void submit()}
            >
              {connection.saving ? (
                <LoaderCircle className="animate-spin" />
              ) : null}
              {connection.created ? "Retry connection" : "Connect and test"}
            </Button>
          </div>
        </DialogFooter>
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
