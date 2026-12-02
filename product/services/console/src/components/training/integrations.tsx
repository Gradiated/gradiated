import { Activity, Boxes, FlaskConical } from "lucide-react";
import type { ReactNode } from "react";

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

const LangfuseIcon = () => (
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.8"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
    className="size-4 shrink-0"
  >
    <path d="M5 5v14h14" />
    <path d="M9 14l4-5 3 3 3-4" />
  </svg>
);

const PostHogIcon = () => (
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.8"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
    className="size-4 shrink-0"
  >
    <path d="M4 15c0-4 3.5-7 8-7s8 3 8 7" />
    <path d="M4 15h16" />
    <path d="M7 8l1-3m4 3V4m5 4 1-3" />
    <circle cx="15.5" cy="12" r="0.8" fill="currentColor" />
  </svg>
);

const LangSmithIcon = () => (
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.8"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
    className="size-4 shrink-0"
  >
    <rect x="4" y="4" width="6" height="6" rx="1.5" />
    <rect x="14" y="14" width="6" height="6" rx="1.5" />
    <path d="M10 7h3a2 2 0 0 1 2 2v5" />
    <path d="M7 10v5a2 2 0 0 0 2 2h5" />
  </svg>
);

const BraintrustIcon = () => (
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.8"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
    className="size-4 shrink-0"
  >
    <circle cx="12" cy="12" r="8" />
    <path d="M9 9.5c0-1.1.9-2 2-2h1.5a2 2 0 0 1 0 4H10" />
    <path d="M10 11.5h2.2a2.2 2.2 0 0 1 0 4.5H9.5" />
    <path d="M9.5 7.5v8.5" />
  </svg>
);

const PhoenixIcon = () => (
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.8"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
    className="size-4 shrink-0"
  >
    <path d="M12 3c2 3 5 4.5 5 8.5a5 5 0 0 1-10 0C7 7.5 10 6 12 3Z" />
    <path d="M12 11v7" />
    <path d="M9.5 16.5L12 18l2.5-1.5" />
  </svg>
);

const lucide = (Icon: typeof Activity) => {
  const Wrapped = () => (
    <Icon aria-hidden="true" className="size-4 shrink-0" strokeWidth={1.8} />
  );

  return Wrapped;
};

const PROVIDER_ICON: Record<IntegrationProvider, () => ReactNode> = {
  langfuse: LangfuseIcon,
  posthog: PostHogIcon,
  langsmith: LangSmithIcon,
  braintrust: BraintrustIcon,
  phoenix: PhoenixIcon,
  huggingface: lucide(Boxes),
  wandb: lucide(Activity),
  mlflow: lucide(FlaskConical),
};

export const ProviderIcon = ({
  provider,
  className,
}: {
  provider: IntegrationProvider;
  className?: string;
}) => {
  const Icon = PROVIDER_ICON[provider] ?? PROVIDER_ICON.langfuse;

  return (
    <span
      className={cn(
        "grid size-8 shrink-0 place-items-center rounded-md border bg-muted/40 text-foreground",
        className,
      )}
    >
      <Icon />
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

const STATUS: Record<Integration["status"], { label: string; tone: Tone }> = {
  ok: { label: "Connected", tone: "success" },
  failing: { label: "Failing", tone: "danger" },
  untested: { label: "Not tested", tone: "neutral" },
};

export const IntegrationStatus = ({
  integration,
}: {
  integration: Pick<Integration, "status" | "lastError" | "lastCheckedAt">;
}) => (
  <div className="space-y-1">
    <StatusBadge
      {...(STATUS[integration.status] ?? {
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
