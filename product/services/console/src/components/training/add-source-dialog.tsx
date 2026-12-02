import { newIdempotencyKey } from "@gradiated/grad";
import {
  ArrowLeft,
  Check,
  ExternalLink,
  LoaderCircle,
  Plus,
} from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { OptionSelect } from "@/components/option-select";
import {
  IntegrationFields,
  IntegrationStatus,
  ProviderIcon,
  ProviderPicker,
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
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import {
  useCreateIntegration,
  useCreateSource,
  useIntegrations,
  useUpdateIntegration,
} from "@/hooks/use-grad";
import { gradErrorMessage, integrationSaveMessage } from "@/lib/grad/errors";
import {
  defaultIntegrationName,
  emptyFormValues,
  enteredCredentials,
  integrationFormError,
  integrationsFor,
  SOURCE_PROVIDERS,
  type Integration,
  type IntegrationFormValues,
  type ProviderSpec,
} from "@/lib/grad/integrations";
import {
  emptySourceForm,
  projectField,
  SCHEDULE_OPTIONS,
  sampleRate,
  sourceFilters,
  sourceFormError,
  type SourceFormValues,
} from "@/lib/grad/source-form";
import { cn } from "@/lib/utils";
import { LoadFailed } from "@/pages/console-page";

/** `salt` plus a hash of the create's inputs (Idempotency-Key: up to 255 visible ASCII). */
export const sourceIdempotencyKey = (salt: string, inputs: unknown) => {
  let hash = 0x811c9dc5;
  for (const char of JSON.stringify(inputs)) {
    hash ^= char.codePointAt(0) ?? 0;
    hash = Math.imul(hash, 0x01000193);
  }

  return `${salt}-${(hash >>> 0).toString(16)}`;
};

type Step = "provider" | "integration" | "configure";

const NEW = "__new__";

/**
 * Connects an observability provider to one dataset without leaving the
 * console: pick a provider, pick or create its integration, then set filters,
 * schedule and sampling. Creating the source starts its first sync.
 */
export const AddSourceDialog = ({
  dataset,
  open,
  onOpenChange,
}: {
  dataset: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) => {
  const integrations = useIntegrations();
  const createIntegration = useCreateIntegration();
  const updateIntegration = useUpdateIntegration();
  const createSource = useCreateSource();

  const [step, setStep] = useState<Step>("provider");
  const [spec, setSpec] = useState<ProviderSpec | null>(null);
  const [choice, setChoice] = useState<string>(NEW);
  // Set once the inline form created an integration whose test failed, so a
  // retry rotates that integration instead of creating another.
  const [created, setCreated] = useState<Integration | null>(null);
  const [form, setForm] = useState<IntegrationFormValues>(emptyFormValues);
  // Fixed when the provider is picked, so retries send the same name.
  const [generatedName, setGeneratedName] = useState("");
  const [source, setSource] = useState<SourceFormValues>(emptySourceForm);
  // One idempotency key per logical create: the same inputs (after Back,
  // or a retry after a lost response) reuse it; changed inputs get another.
  const [keySalt] = useState(newIdempotencyKey);
  const [error, setError] = useState<string | null>(null);

  const all = integrations.data ?? [];
  const existing = spec ? integrationsFor(all, spec.id) : [];
  const connecting = createIntegration.isPending || updateIntegration.isPending;

  const pickProvider = (next: ProviderSpec) => {
    const own = integrationsFor(all, next.id);
    setSpec(next);
    setGeneratedName(defaultIntegrationName(next.id, all));
    setChoice(own[0]?.name ?? NEW);
    setCreated(null);
    setForm(emptyFormValues());
    setSource(emptySourceForm());
    setError(null);
    setStep("integration");
  };

  const back = () => {
    setError(null);
    setStep(step === "configure" ? "integration" : "provider");
  };

  const connect = async () => {
    if (!spec) return;
    if (choice !== NEW) {
      setError(null);
      setStep("configure");
      return;
    }
    const problem = integrationFormError(spec, form, Boolean(created));
    if (problem) {
      setError(problem);
      return;
    }
    setError(null);
    const host = form.host.trim();
    const credentials = enteredCredentials(spec, form);
    try {
      const tested = created
        ? await updateIntegration.mutateAsync({
            integration: created,
            host,
            credentials,
          })
        : await createIntegration.mutateAsync({
            provider: spec.id,
            name: form.name.trim() || generatedName,
            ...(host ? { host } : {}),
            credentials,
          });
      if (tested.status === "failing") {
        setCreated(tested);
        setError(
          `Saved as ${tested.name}, but the connection test failed: ${
            tested.lastError ?? "the provider rejected the credentials."
          } Check the credentials and try again.`,
        );
        return;
      }
      toast.success(`Connected ${spec.name} as ${tested.name}`);
      setChoice(tested.name);
      setCreated(null);
      setForm(emptyFormValues());
      setStep("configure");
    } catch (err) {
      setError(integrationSaveMessage(err, `Could not connect ${spec.name}.`));
    }
  };

  const create = async () => {
    if (!spec || choice === NEW) return;
    const problem = sourceFormError(spec.id, source);
    if (problem) {
      setError(problem);
      return;
    }
    setError(null);
    const project = source.project.trim();
    try {
      const { syncError } = await createSource.mutateAsync({
        dataset,
        idempotencyKey: sourceIdempotencyKey(keySalt, {
          dataset,
          integration: choice,
          source,
        }),
        provider: {
          kind: spec.id,
          integration: choice,
          ...(project ? { project } : {}),
          filters: sourceFilters(source),
        },
        schedule: source.schedule === "manual" ? null : source.schedule,
        sampleRate: sampleRate(source),
      });
      if (syncError) {
        toast.warning(
          `${spec.name} source added, but its first sync didn't start: ${gradErrorMessage(
            syncError,
            "try Sync now.",
          )}`,
        );
      } else {
        toast.success(`${spec.name} source added; the first sync has started`);
      }
      onOpenChange(false);
    } catch (err) {
      setError(gradErrorMessage(err, "Could not create the source."));
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>
            {spec && step !== "provider"
              ? `Add a ${spec.name} source`
              : "Add a trace source"}
          </DialogTitle>
          <DialogDescription>
            {step === "provider"
              ? `Sync traces and feedback from an observability tool into ${dataset}.`
              : step === "integration"
                ? `Choose the ${spec?.name} account to read from, or connect one.`
                : "Choose which traces to sync and how often."}
          </DialogDescription>
        </DialogHeader>

        {error ? (
          <div
            role="alert"
            className="rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-xs text-destructive"
          >
            {error}
          </div>
        ) : null}

        {step === "provider" ? (
          integrations.isPending ? (
            <div className="space-y-2" aria-label="Loading integrations">
              <Skeleton className="h-14 w-full" />
              <Skeleton className="h-14 w-full" />
              <Skeleton className="h-14 w-full" />
            </div>
          ) : integrations.isError ? (
            // Without the list, the next step would hide saved accounts and
            // invite a duplicate integration.
            <LoadFailed
              subject="integrations"
              retrying={integrations.isFetching}
              onRetry={() => void integrations.refetch()}
            />
          ) : (
            <ProviderPicker
              providers={SOURCE_PROVIDERS}
              onPick={pickProvider}
            />
          )
        ) : null}

        {step === "integration" && spec ? (
          <div className="space-y-4">
            {existing.length ? (
              <IntegrationChoices
                integrations={existing}
                spec={spec}
                value={choice}
                onChange={(next) => {
                  setError(null);
                  setChoice(next);
                }}
              />
            ) : null}
            {choice === NEW ? (
              <IntegrationFields
                spec={spec}
                values={form}
                onChange={setForm}
                rotating={Boolean(created)}
                namePlaceholder={generatedName}
                idPrefix="source-integration"
              />
            ) : null}
          </div>
        ) : null}

        {step === "configure" && spec ? (
          <SourceFields spec={spec} values={source} onChange={setSource} />
        ) : null}

        <DialogFooter className="flex flex-wrap items-center justify-between gap-2">
          {spec ? (
            <a
              href={spec.docsUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
            >
              {spec.name} setup guide
              <ExternalLink aria-hidden="true" className="size-3" />
            </a>
          ) : (
            <a
              href="https://gradiated.com/docs/training/integrations"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
            >
              Integrations guide
              <ExternalLink aria-hidden="true" className="size-3" />
            </a>
          )}
          <div className="flex gap-2">
            {step !== "provider" ? (
              <Button type="button" variant="outline" onClick={back}>
                <ArrowLeft />
                Back
              </Button>
            ) : null}
            {step === "integration" ? (
              <Button
                type="button"
                disabled={connecting || integrations.isPending}
                onClick={() => void connect()}
              >
                {connecting ? <LoaderCircle className="animate-spin" /> : null}
                {choice === NEW
                  ? created
                    ? "Retry connection"
                    : "Connect and test"
                  : "Continue"}
              </Button>
            ) : null}
            {step === "configure" ? (
              <Button
                type="button"
                disabled={createSource.isPending}
                onClick={() => void create()}
              >
                {createSource.isPending ? (
                  <LoaderCircle className="animate-spin" />
                ) : null}
                Create source
              </Button>
            ) : null}
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

const IntegrationChoices = ({
  integrations,
  spec,
  value,
  onChange,
}: {
  integrations: readonly Integration[];
  spec: ProviderSpec;
  value: string;
  onChange: (value: string) => void;
}) => (
  <div
    role="radiogroup"
    aria-label={`${spec.name} integration`}
    className="divide-y rounded-lg border"
  >
    {integrations.map((integration) => (
      <ChoiceRow
        key={integration.name}
        selected={value === integration.name}
        onSelect={() => onChange(integration.name)}
      >
        <ProviderIcon provider={integration.provider} />
        <span className="min-w-0 flex-1">
          <span className="block font-mono text-xs font-medium">
            {integration.name}
          </span>
          {integration.host ? (
            <span className="block truncate text-xs text-muted-foreground">
              {integration.host}
            </span>
          ) : null}
        </span>
        <IntegrationStatus
          integration={{ ...integration, lastCheckedAt: null }}
        />
      </ChoiceRow>
    ))}
    <ChoiceRow selected={value === NEW} onSelect={() => onChange(NEW)}>
      <span className="grid size-8 shrink-0 place-items-center rounded-md border border-dashed text-muted-foreground">
        <Plus className="size-4" />
      </span>
      <span className="text-sm">Connect another {spec.name} account</span>
    </ChoiceRow>
  </div>
);

const ChoiceRow = ({
  selected,
  onSelect,
  children,
}: {
  selected: boolean;
  onSelect: () => void;
  children: React.ReactNode;
}) => (
  <button
    type="button"
    role="radio"
    aria-checked={selected}
    onClick={onSelect}
    className={cn(
      "flex w-full items-center gap-3 px-4 py-3 text-left transition-colors first:rounded-t-lg last:rounded-b-lg hover:bg-muted/50 focus-visible:bg-muted/50 focus-visible:outline-none",
      selected && "bg-muted/60",
    )}
  >
    {children}
    <Check
      aria-hidden="true"
      className={cn("size-4 shrink-0", selected ? "opacity-100" : "opacity-0")}
    />
  </button>
);

const SourceFields = ({
  spec,
  values,
  onChange,
}: {
  spec: ProviderSpec;
  values: SourceFormValues;
  onChange: (values: SourceFormValues) => void;
}) => {
  const project = projectField(spec.id);
  const set = <K extends keyof SourceFormValues>(
    key: K,
    value: SourceFormValues[K],
  ) => onChange({ ...values, [key]: value });

  return (
    <div className="space-y-4">
      <Field>
        <FieldLabel htmlFor="source-project">{project.label}</FieldLabel>
        <Input
          id="source-project"
          placeholder={project.placeholder}
          value={values.project}
          onChange={(event) => set("project", event.target.value)}
        />
      </Field>

      <div className="grid gap-4 sm:grid-cols-2">
        <Field>
          <FieldLabel htmlFor="source-tags">Tags (optional)</FieldLabel>
          <Input
            id="source-tags"
            placeholder="prod, support"
            value={values.tags}
            onChange={(event) => set("tags", event.target.value)}
          />
          <FieldDescription>Traces must carry every tag.</FieldDescription>
        </Field>
        <Field>
          <FieldLabel htmlFor="source-environment">
            Environment (optional)
          </FieldLabel>
          <Input
            id="source-environment"
            placeholder="production"
            value={values.environment}
            onChange={(event) => set("environment", event.target.value)}
          />
        </Field>
      </div>

      <div className="flex items-start justify-between gap-4 rounded-lg border px-4 py-3">
        <div>
          <FieldLabel htmlFor="source-has-feedback">
            Only traces with feedback
          </FieldLabel>
          <p className="mt-0.5 text-xs text-muted-foreground">
            A score or a correction. Feedback that arrives later still counts.
          </p>
        </div>
        <Switch
          id="source-has-feedback"
          checked={values.hasFeedback}
          onCheckedChange={(checked) => set("hasFeedback", checked)}
        />
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <Field>
          <FieldLabel htmlFor="source-min-score">
            Minimum score (optional)
          </FieldLabel>
          <Input
            id="source-min-score"
            inputMode="decimal"
            placeholder="0.5"
            value={values.minScore}
            onChange={(event) => set("minScore", event.target.value)}
          />
          <FieldDescription>Every score must reach it.</FieldDescription>
        </Field>
        <Field>
          <FieldLabel htmlFor="source-sample">Sample (% of traces)</FieldLabel>
          <Input
            id="source-sample"
            inputMode="decimal"
            value={values.samplePercent}
            onChange={(event) => set("samplePercent", event.target.value)}
          />
        </Field>
      </div>

      <Field>
        <FieldLabel>Schedule</FieldLabel>
        <OptionSelect
          label="Schedule"
          value={values.schedule}
          options={SCHEDULE_OPTIONS}
          onValueChange={(value) => set("schedule", value)}
        />
      </Field>
    </div>
  );
};
