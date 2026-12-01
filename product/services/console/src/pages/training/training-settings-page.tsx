import { Navigate } from "@tanstack/react-router";
import {
  AlertCircle,
  Info,
  KeyRound,
  LoaderCircle,
  Pencil,
  Plus,
  RefreshCw,
  Trash2,
} from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";

import { Timestamp } from "@/components/timestamp";
import { StatusBadge } from "@/components/training/status-badge";
import {
  DetailList,
  SectionCard,
  SkeletonRows,
} from "@/components/training/training-ui";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import {
  useDeleteSecret,
  useGrad,
  useGradHealthReady,
  useSecrets,
  useSetSecret,
  useWhoami,
} from "@/hooks/use-grad";
import { useProductContext } from "@/hooks/use-product-context";
import { httpStatus } from "@/lib/errors";
import { useTrainingAvailable } from "@/lib/grad/config";
import { gradErrorMessage, isSecretsUnavailableError } from "@/lib/grad/errors";
import {
  parseAllowedHosts,
  SECRET_NAME_PATTERN,
  type HealthReadyStatus,
} from "@/lib/grad/settings";
import type { Secret, WhoamiResponse } from "@/lib/grad/types";
import { LoadFailed } from "@/pages/console-page";
import { SettingsHeader } from "@/pages/settings/settings-layout";

export const WorkspaceTrainingSettingsPage = () => {
  const available = useTrainingAvailable();
  const { workspaceId } = useProductContext();

  if (available === "loading") return null;
  if (!available) return <Navigate to="/settings/workspace" replace />;

  return <WorkspaceTrainingSettingsBody key={workspaceId} />;
};

const WorkspaceTrainingSettingsBody = () => {
  const { session } = useGrad();
  const secrets = useSecrets();
  const setSecret = useSetSecret();
  const deleteSecret = useDeleteSecret();
  const whoami = useWhoami();
  const health = useGradHealthReady();

  const [editorOpen, setEditorOpen] = useState(false);
  const [editingSecret, setEditingSecret] = useState<Secret | null>(null);
  const [deletingSecret, setDeletingSecret] = useState<Secret | null>(null);

  const secretsForbidden = secrets.isError && httpStatus(secrets.error) === 403;
  const secretsUnavailable =
    secrets.isError && isSecretsUnavailableError(secrets.error);
  const canManageSecrets = !secretsForbidden && !secretsUnavailable;

  const openCreate = () => {
    setEditingSecret(null);
    setEditorOpen(true);
  };

  const openEdit = (secret: Secret) => {
    setEditingSecret(secret);
    setEditorOpen(true);
  };

  return (
    <section aria-label="Workspace training settings">
      <SettingsHeader
        title="Training"
        description="Manage encrypted workspace secrets for data sources and imports, and inspect training server connection capabilities."
      />
      <div className="space-y-5">
        <WorkspaceSecretsSection
          secrets={secrets.data ?? []}
          loading={secrets.isPending}
          error={secrets.isError ? secrets.error : null}
          forbidden={secretsForbidden}
          unavailable={secretsUnavailable}
          retrying={secrets.isFetching}
          onRetry={() => void secrets.refetch()}
          {...(canManageSecrets
            ? {
                onAdd: openCreate,
                onEdit: openEdit,
                onDelete: (s: Secret) => setDeletingSecret(s),
              }
            : {})}
        />

        <ConnectionCapabilitiesCard
          baseURL={session?.baseURL}
          whoami={whoami.data ?? null}
          whoamiLoading={whoami.isPending}
          whoamiError={whoami.isError ? whoami.error : null}
          health={health.data ?? null}
          healthLoading={health.isPending}
          refreshing={whoami.isFetching || health.isFetching}
          onRefresh={() => {
            void whoami.refetch();
            void health.refetch();
          }}
        />
      </div>

      <SecretEditorDialog
        open={editorOpen}
        existing={editingSecret}
        saving={setSecret.isPending}
        onOpenChange={setEditorOpen}
        onSave={async (input) => {
          await setSecret.mutateAsync(input);
          toast.success(
            editingSecret
              ? `Updated secret ${input.name}`
              : `Saved secret ${input.name}`,
          );
          setEditorOpen(false);
        }}
      />

      <Dialog
        open={deletingSecret !== null}
        onOpenChange={(open) => {
          if (!open) setDeletingSecret(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Delete secret {deletingSecret?.name}?</DialogTitle>
            <DialogDescription>
              The encrypted value will be removed permanently. Deletion is
              refused if a dataset source still references this secret.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => setDeletingSecret(null)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={deleteSecret.isPending || !deletingSecret}
              onClick={() => {
                if (!deletingSecret) return;
                const name = deletingSecret.name;
                deleteSecret.mutate(name, {
                  onSuccess: () => {
                    setDeletingSecret(null);
                    toast.success(`Deleted secret ${name}`);
                  },
                  onError: (error) => {
                    toast.error(
                      gradErrorMessage(error, "Could not delete the secret."),
                    );
                  },
                });
              }}
            >
              {deleteSecret.isPending ? (
                <LoaderCircle className="animate-spin" />
              ) : null}
              Delete secret
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
};

export const WorkspaceSecretsSection = ({
  secrets,
  loading,
  error,
  forbidden,
  unavailable,
  retrying,
  onRetry,
  onAdd,
  onEdit,
  onDelete,
}: {
  secrets: readonly Secret[];
  loading: boolean;
  error: unknown;
  forbidden: boolean;
  unavailable: boolean;
  retrying?: boolean;
  onRetry?: () => void;
  onAdd?: () => void;
  onEdit?: (secret: Secret) => void;
  onDelete?: (secret: Secret) => void;
}) => (
  <SectionCard
    title="Workspace secrets"
    description="Write-only encrypted credentials for observability sources, private Hugging Face imports, and experiment loggers. Secret values are never displayed."
    {...(forbidden || unavailable || error ? {} : { contentClassName: "p-0" })}
    actions={
      onAdd ? (
        <Button type="button" size="sm" onClick={onAdd}>
          <Plus />
          Add secret
        </Button>
      ) : null
    }
  >
    {forbidden ? (
      <div
        role="status"
        className="flex items-start gap-2.5 rounded-lg border bg-muted/40 px-4 py-3 text-sm text-muted-foreground"
      >
        <Info className="mt-0.5 size-4 shrink-0" />
        <p>
          Your current permissions do not allow viewing or managing workspace
          secrets (<code className="font-mono text-xs">secrets:read</code> /{" "}
          <code className="font-mono text-xs">secrets:write</code> required).
        </p>
      </div>
    ) : unavailable ? (
      <div
        role="status"
        className="flex items-start gap-2.5 rounded-lg border bg-muted/40 px-4 py-3 text-sm text-muted-foreground"
      >
        <Info className="mt-0.5 size-4 shrink-0" />
        <p>
          Workspace secrets are not enabled on this training server (
          <code className="font-mono text-xs">secrets_unavailable</code>).
        </p>
      </div>
    ) : error ? (
      <LoadFailed
        subject="workspace secrets"
        retrying={Boolean(retrying)}
        onRetry={onRetry ?? (() => {})}
      />
    ) : !loading && secrets.length === 0 ? (
      <div className="flex flex-col items-center justify-center gap-2 px-5 py-10 text-center">
        <KeyRound className="size-5 text-muted-foreground" />
        <p className="text-sm font-medium">No workspace secrets yet</p>
        <p className="max-w-md text-xs text-muted-foreground">
          Add a secret to connect Langfuse, LangSmith, Braintrust, PostHog,
          Phoenix, or private Hugging Face repositories.
        </p>
      </div>
    ) : (
      <div className="overflow-x-auto">
        <Table>
          <TableHeader className="bg-muted/40">
            <TableRow className="hover:bg-transparent">
              <TableHead className="pl-5">Name</TableHead>
              <TableHead>Allowed hosts</TableHead>
              <TableHead>Updated</TableHead>
              <TableHead className="pr-5 text-right">Actions</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {loading ? <SkeletonRows columns={4} rows={3} /> : null}
            {secrets.map((secret) => (
              <TableRow key={secret.name}>
                <TableCell className="pl-5 font-mono text-xs font-medium">
                  {secret.name}
                </TableCell>
                <TableCell>
                  {secret.allowedHosts.length > 0 ? (
                    <div className="flex flex-wrap gap-1">
                      {secret.allowedHosts.map((host) => (
                        <Badge
                          key={host}
                          variant="secondary"
                          className="font-mono text-[11px] font-normal"
                        >
                          {host}
                        </Badge>
                      ))}
                    </div>
                  ) : (
                    <span className="text-xs text-muted-foreground">
                      Default provider hosts
                    </span>
                  )}
                </TableCell>
                <TableCell className="text-xs text-muted-foreground">
                  <Timestamp value={secret.updatedAt} />
                </TableCell>
                <TableCell className="pr-5 text-right">
                  <span className="inline-flex items-center gap-1.5">
                    {onEdit ? (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="h-7 px-2 text-xs"
                        onClick={() => onEdit(secret)}
                      >
                        <Pencil className="size-3" />
                        Update
                      </Button>
                    ) : null}
                    {onDelete ? (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="h-7 px-2 text-xs text-destructive hover:text-destructive"
                        onClick={() => onDelete(secret)}
                      >
                        <Trash2 className="size-3" />
                        Delete
                      </Button>
                    ) : null}
                  </span>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    )}
  </SectionCard>
);

export const ConnectionCapabilitiesCard = ({
  baseURL,
  whoami,
  whoamiLoading,
  whoamiError,
  health,
  healthLoading,
  refreshing,
  onRefresh,
}: {
  baseURL?: string | undefined;
  whoami: WhoamiResponse | null;
  whoamiLoading?: boolean;
  whoamiError?: unknown;
  health: HealthReadyStatus | null;
  healthLoading?: boolean;
  refreshing?: boolean;
  onRefresh?: () => void;
}) => {
  const capabilityEntries = whoami
    ? Object.entries(whoami.capabilities).filter(
        ([, val]) => typeof val === "boolean",
      )
    : [];

  return (
    <SectionCard
      title="Connection & capabilities"
      description="Training API readiness and workspace identity reported by the connected server."
      actions={
        onRefresh ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={refreshing}
            onClick={onRefresh}
          >
            <RefreshCw className={refreshing ? "animate-spin" : undefined} />
            Refresh
          </Button>
        ) : null
      }
    >
      {!whoamiLoading && whoamiError ? (
        <div
          role="alert"
          className="mb-4 flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-xs text-destructive"
        >
          <AlertCircle className="mt-0.5 size-3.5 shrink-0" />
          <span>
            Could not verify workspace identity and capabilities:{" "}
            {gradErrorMessage(whoamiError, "Request failed.")}
          </span>
        </div>
      ) : null}

      <DetailList
        items={[
          {
            label: "Server readiness",
            value: healthLoading ? (
              "Checking…"
            ) : health ? (
              <span className="inline-flex items-center gap-2">
                <StatusBadge
                  label={health.ok ? "Ready" : "Not ready"}
                  tone={health.ok ? "success" : "danger"}
                />
                {!health.ok && health.detail ? (
                  <span className="text-xs text-muted-foreground">
                    {health.detail}
                  </span>
                ) : null}
              </span>
            ) : (
              "—"
            ),
          },
          ...(baseURL
            ? [
                {
                  label: "Endpoint",
                  value: <code className="font-mono text-xs">{baseURL}</code>,
                },
              ]
            : []),
          ...(!whoamiLoading && whoami
            ? [
                {
                  label: "Workspace ID",
                  value: (
                    <span className="inline-flex items-center gap-2">
                      <code className="font-mono text-xs">
                        {whoami.workspaceId}
                      </code>
                      {whoami.workspaceName ? (
                        <span className="text-xs text-muted-foreground">
                          ({whoami.workspaceName})
                        </span>
                      ) : null}
                    </span>
                  ),
                },
                {
                  label: "Deployment mode",
                  value: (
                    <Badge variant="outline" className="font-normal">
                      {whoami.deploymentMode === "cloud"
                        ? "Cloud"
                        : whoami.deploymentMode === "self-hosted"
                          ? "Self-hosted"
                          : whoami.deploymentMode}
                    </Badge>
                  ),
                },
                {
                  label: "Auth kind",
                  value: (
                    <code className="font-mono text-xs">{whoami.authKind}</code>
                  ),
                },
                ...(capabilityEntries.length > 0
                  ? [
                      {
                        label: "Capabilities",
                        value: (
                          <div className="flex flex-wrap gap-1.5">
                            {capabilityEntries.map(([key, enabled]) => (
                              <Badge
                                key={key}
                                variant={enabled ? "secondary" : "outline"}
                                className="font-normal"
                              >
                                {key === "inferenceEvals"
                                  ? "Inference evals"
                                  : key}
                                : {enabled ? "enabled" : "disabled"}
                              </Badge>
                            ))}
                          </div>
                        ),
                      },
                    ]
                  : []),
              ]
            : []),
        ]}
      />
    </SectionCard>
  );
};

const SecretEditorDialog = ({
  open,
  existing,
  saving,
  onOpenChange,
  onSave,
}: {
  open: boolean;
  existing: Secret | null;
  saving: boolean;
  onOpenChange: (open: boolean) => void;
  onSave: (input: {
    name: string;
    value: string;
    allowedHosts?: string[];
  }) => Promise<void>;
}) => {
  const [name, setName] = useState("");
  const [value, setValue] = useState("");
  const [hostsText, setHostsText] = useState("");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setName(existing?.name ?? "");
    setValue("");
    setHostsText(existing?.allowedHosts.join("\n") ?? "");
    setError(null);
  }, [open, existing]);

  const trimmedName = name.trim();
  const validName = Boolean(
    trimmedName && SECRET_NAME_PATTERN.test(trimmedName),
  );
  const canSubmit = !saving && validName && value.length > 0;

  const submit = async () => {
    if (!canSubmit) return;
    setError(null);
    const allowedHosts = parseAllowedHosts(hostsText);
    try {
      await onSave({
        name: trimmedName,
        value,
        ...(allowedHosts.length > 0 ? { allowedHosts } : {}),
      });
    } catch (err) {
      setError(gradErrorMessage(err, "Could not save the secret."));
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>
            {existing
              ? `Update secret ${existing.name}`
              : "Add workspace secret"}
          </DialogTitle>
          <DialogDescription>
            Values are stored encrypted at rest and never returned by any API
            endpoint.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          {error ? (
            <div
              role="alert"
              className="rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-xs text-destructive"
            >
              {error}
            </div>
          ) : null}

          <Field>
            <FieldLabel htmlFor="secret-name">Name</FieldLabel>
            <Input
              id="secret-name"
              className="font-mono text-xs"
              placeholder="langfuse_key"
              value={name}
              disabled={Boolean(existing)}
              onChange={(event) => setName(event.target.value)}
            />
            {name && !validName ? (
              <p className="text-xs text-destructive">
                Use lowercase letters, digits, &quot;.&quot;, &quot;_&quot;, and
                &quot;-&quot;.
              </p>
            ) : (
              <FieldDescription>
                Referenced by dataset sources and private Hugging Face imports.
              </FieldDescription>
            )}
          </Field>

          <Field>
            <FieldLabel htmlFor="secret-value">Value (write-only)</FieldLabel>
            <Input
              id="secret-value"
              type="password"
              autoComplete="new-password"
              placeholder="Paste secret value"
              value={value}
              onChange={(event) => setValue(event.target.value)}
            />
          </Field>

          <Field>
            <FieldLabel htmlFor="secret-allowed-hosts">
              Allowed hosts (optional)
            </FieldLabel>
            <Textarea
              id="secret-allowed-hosts"
              rows={3}
              className="font-mono text-xs"
              placeholder="Leave blank for default public provider hosts, or list one host per line"
              value={hostsText}
              onChange={(event) => setHostsText(event.target.value)}
            />
            <FieldDescription>
              Required only for self-hosted tools (e.g.{" "}
              <code className="font-mono text-xs">langfuse.internal:3000</code>
              ).
            </FieldDescription>
          </Field>
        </div>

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
            disabled={!canSubmit}
            onClick={() => void submit()}
          >
            {saving ? <LoaderCircle className="animate-spin" /> : null}
            {existing ? "Update secret" : "Save secret"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
