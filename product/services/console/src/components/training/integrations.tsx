import { Timestamp } from "@/components/timestamp";
import { StatusBadge } from "@/components/training/status-badge";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  hostRequired,
  type Integration,
  type IntegrationFormValues,
  type IntegrationProvider,
  type ProviderSpec,
} from "@/lib/grad/integrations";
import type { Tone } from "@/lib/grad/labels";
import { cn } from "@/lib/utils";

const PROVIDER_LOGO: Record<IntegrationProvider, string> = {
  langfuse: "/integrations/langfuse.svg",
  posthog: "/integrations/posthog.svg",
  langsmith: "/integrations/langsmith.svg",
  braintrust: "/integrations/braintrust.svg",
  phoenix: "/integrations/phoenix.svg",
  huggingface: "/integrations/huggingface.svg",
  wandb: "/integrations/wandb.svg",
  mlflow: "/integrations/mlflow.svg",
};

// Phoenix's logo is full colour; the others are single-colour and need inverting in dark mode.
const FULL_COLOUR_LOGOS = new Set<IntegrationProvider>(["phoenix"]);

export const ProviderIcon = ({
  provider,
  className,
}: {
  provider: IntegrationProvider;
  className?: string;
}) => {
  const src = PROVIDER_LOGO[provider] ?? PROVIDER_LOGO.langfuse;

  return (
    <span
      className={cn(
        "grid size-8 shrink-0 place-items-center rounded-md border bg-muted/40 text-foreground",
        className,
      )}
    >
      <img
        src={src}
        alt=""
        aria-hidden="true"
        className={cn(
          "size-5 shrink-0",
          !FULL_COLOUR_LOGOS.has(provider) && "dark:invert",
        )}
      />
    </span>
  );
};

/** A list of providers to choose from; each row is a button. */
export const ProviderPicker = ({
  providers,
  onPick,
}: {
  providers: readonly ProviderSpec[];
  onPick: (provider: ProviderSpec) => void;
}) => (
  <div className="divide-y rounded-lg border">
    {providers.map((provider) => (
      <button
        key={provider.id}
        type="button"
        onClick={() => onPick(provider)}
        className="flex w-full items-center gap-3 px-4 py-3 text-left transition-colors first:rounded-t-lg last:rounded-b-lg hover:bg-muted/50 focus-visible:bg-muted/50 focus-visible:outline-none"
      >
        <ProviderIcon provider={provider.id} />
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-medium">{provider.name}</span>
          <span className="block text-xs text-muted-foreground">
            {provider.description}
          </span>
        </span>
      </button>
    ))}
  </div>
);

export const INTEGRATION_STATUS: Record<
  Integration["status"] | "revoked",
  { label: string; tone: Tone }
> = {
  pending: { label: "Not verified", tone: "neutral" },
  active: { label: "Connected", tone: "success" },
  failing: { label: "Failing", tone: "danger" },
  revoked: { label: "Removed", tone: "neutral" },
};

export const IntegrationStatus = ({
  integration,
}: {
  integration: Pick<Integration, "status" | "lastError" | "lastCheckedAt">;
}) => (
  <div className="space-y-1">
    <StatusBadge
      {...(INTEGRATION_STATUS[integration.status] ?? {
        label: integration.status,
        tone: "neutral",
      })}
    />
    {integration.status === "failing" && integration.lastError ? (
      <p className="text-xs text-destructive">{integration.lastError}</p>
    ) : null}
    {integration.lastCheckedAt ? (
      <p className="text-xs text-muted-foreground">
        Checked <Timestamp value={integration.lastCheckedAt} />
      </p>
    ) : null}
  </div>
);

const plural = (count: number, one: string) =>
  `${count} ${one}${count === 1 ? "" : "s"}`;

/**
 * What uses an integration, for the "Used by" column and the reason delete is
 * disabled: "1 source (support-traces), 1 run (nightly-sft)". Null when
 * nothing does.
 */
export const integrationUsage = (
  integration: Pick<Integration, "usedBy">,
): string | null => {
  const { count, sources, imports, runs } = integration.usedBy;
  if (count === 0) return null;
  const datasets = [...new Set(sources.map((s) => s.dataset))];
  const parts = [
    sources.length
      ? `${plural(sources.length, "source")} (${datasets.join(", ")})`
      : null,
    imports.length ? plural(imports.length, "running import") : null,
    runs.length
      ? `${plural(runs.length, "run")} (${runs.map((r) => r.name).join(", ")})`
      : null,
  ].filter(Boolean);
  // The server lists at most 100 of each kind.
  const listed = sources.length + imports.length + runs.length;
  if (count > listed) parts.push(`${count - listed} more`);

  return parts.join(", ");
};

/**
 * The typed fields for one provider: name and host (create only), then each
 * credential as a write-only input. With `rotating`, blank credentials are
 * kept as they are.
 */
export const IntegrationFields = ({
  spec,
  values,
  onChange,
  namePlaceholder,
  rotating = false,
  idPrefix = "integration",
}: {
  spec: ProviderSpec;
  values: IntegrationFormValues;
  onChange: (values: IntegrationFormValues) => void;
  namePlaceholder?: string;
  rotating?: boolean;
  idPrefix?: string;
}) => {
  const id = (key: string) => `${idPrefix}-${key}`;
  const required = hostRequired(spec);
  const showHost = !spec.fixedHost;

  return (
    <div className="space-y-4">
      {rotating ? null : (
        <Field>
          <FieldLabel htmlFor={id("name")}>Name (optional)</FieldLabel>
          <Input
            id={id("name")}
            className="font-mono text-xs"
            placeholder={namePlaceholder ?? spec.id}
            value={values.name}
            onChange={(event) =>
              onChange({ ...values, name: event.target.value })
            }
          />
          <FieldDescription>
            How sources and runs refer to this connection.
          </FieldDescription>
        </Field>
      )}

      {showHost ? (
        <Field>
          <FieldLabel htmlFor={id("host")}>
            {spec.hostLabel}
            {required && !rotating ? "" : " (optional)"}
          </FieldLabel>
          <Input
            id={id("host")}
            type="url"
            className="font-mono text-xs"
            placeholder={spec.hostPlaceholder ?? spec.defaultHost}
            value={values.host}
            onChange={(event) =>
              onChange({ ...values, host: event.target.value })
            }
          />
          <FieldDescription>
            {rotating
              ? "Leave blank to keep the current one. A new one needs every credential again."
              : spec.defaultHost
                ? "Leave blank for the hosted service; set it for a self-hosted or regional instance."
                : "Credentials are only ever sent here."}
          </FieldDescription>
        </Field>
      ) : null}

      {spec.credentials.map((field) => (
        <Field key={field.key}>
          <FieldLabel htmlFor={id(field.key)}>
            {field.label}
            {field.optional ? " (optional)" : ""}
          </FieldLabel>
          <Input
            id={id(field.key)}
            type="password"
            autoComplete="new-password"
            placeholder={
              rotating
                ? "Leave blank to keep the current value"
                : field.placeholder
            }
            value={values.credentials[field.key] ?? ""}
            onChange={(event) =>
              onChange({
                ...values,
                credentials: {
                  ...values.credentials,
                  [field.key]: event.target.value,
                },
              })
            }
          />
        </Field>
      ))}
      <p className="text-xs text-muted-foreground">
        Credentials are encrypted and never shown again.
      </p>
    </div>
  );
};
