import type {
  Integration,
  IntegrationCredentials,
  IntegrationProvider,
} from "@/lib/grad/types";

export type { Integration, IntegrationProvider };

export interface CredentialField {
  key: keyof IntegrationCredentials;
  label: string;
  optional?: boolean;
  placeholder?: string;
}

export interface ProviderSpec {
  id: IntegrationProvider;
  name: string;
  description: string;
  use: "source" | "import" | "logger";
  credentials: readonly CredentialField[];
  // The public host the server uses when none is given. Absent means the host
  // is required (Phoenix spaces, MLflow tracking servers).
  defaultHost?: string;
  // Hugging Face has one host; the form doesn't offer it.
  fixedHost?: boolean;
  hostLabel: string;
  hostPlaceholder?: string;
  docsUrl: string;
}

const DOCS = "https://gradiated.com/docs/training/integrations";
// Hugging Face, W&B and MLflow are sections of the integrations overview.

// The console's view of each provider: labels, the typed credential fields the
// server accepts, and which use it serves. The server owns host defaults,
// allowed hosts and how credentials are stored.
export const PROVIDERS: readonly ProviderSpec[] = [
  {
    id: "langfuse",
    name: "Langfuse",
    description: "Sync LLM traces, generations, and human/LLM scores.",
    use: "source",
    credentials: [
      { key: "publicKey", label: "Public key", placeholder: "pk-lf-…" },
      { key: "secretKey", label: "Secret key", placeholder: "sk-lf-…" },
    ],
    defaultHost: "https://cloud.langfuse.com",
    hostLabel: "Host",
    docsUrl: `${DOCS}/langfuse`,
  },
  {
    id: "posthog",
    name: "PostHog",
    description: "Import AI generation events and product outcome signals.",
    use: "source",
    credentials: [
      {
        key: "personalApiKey",
        label: "Personal API key",
        placeholder: "phx_…",
      },
    ],
    defaultHost: "https://us.posthog.com",
    hostLabel: "Host",
    docsUrl: `${DOCS}/posthog`,
  },
  {
    id: "langsmith",
    name: "LangSmith",
    description: "Pull LangChain and LangGraph runs with feedback.",
    use: "source",
    credentials: [{ key: "apiKey", label: "API key", placeholder: "lsv2_…" }],
    defaultHost: "https://api.smith.langchain.com",
    hostLabel: "API endpoint",
    docsUrl: `${DOCS}/langsmith`,
  },
  {
    id: "braintrust",
    name: "Braintrust",
    description: "Ingest logged experiment traces and evaluation scores.",
    use: "source",
    credentials: [{ key: "apiKey", label: "API key", placeholder: "sk-…" }],
    defaultHost: "https://api.braintrust.dev",
    hostLabel: "API endpoint",
    docsUrl: `${DOCS}/braintrust`,
  },
  {
    id: "phoenix",
    name: "Arize Phoenix",
    description: "Connect OpenInference spans and trace annotations.",
    use: "source",
    credentials: [{ key: "apiKey", label: "API key", optional: true }],
    hostLabel: "Phoenix URL",
    hostPlaceholder: "https://app.phoenix.arize.com/s/your-space",
    docsUrl: `${DOCS}/phoenix`,
  },
  {
    id: "huggingface",
    name: "Hugging Face",
    description: "Import private or gated datasets and model weights.",
    use: "import",
    credentials: [{ key: "token", label: "Access token", placeholder: "hf_…" }],
    defaultHost: "https://huggingface.co",
    fixedHost: true,
    hostLabel: "Host",
    docsUrl: `${DOCS}/#hugging-face-imports`,
  },
  {
    id: "wandb",
    name: "Weights & Biases",
    description: "Log training metrics to W&B runs.",
    use: "logger",
    credentials: [{ key: "apiKey", label: "API key" }],
    defaultHost: "https://api.wandb.ai",
    hostLabel: "Host",
    docsUrl: `${DOCS}/#training-loggers`,
  },
  {
    id: "mlflow",
    name: "MLflow",
    description: "Log training metrics to an MLflow tracking server.",
    use: "logger",
    credentials: [{ key: "token", label: "Token", optional: true }],
    hostLabel: "Tracking URI",
    hostPlaceholder: "https://mlflow.example.com",
    docsUrl: `${DOCS}/#training-loggers`,
  },
];

export const SOURCE_PROVIDERS = PROVIDERS.filter((p) => p.use === "source");

export const providerSpec = (id: IntegrationProvider): ProviderSpec =>
  PROVIDERS.find((p) => p.id === id) ?? {
    id,
    name: id,
    description: "",
    use: "source",
    credentials: [],
    hostLabel: "Host",
    docsUrl: DOCS,
  };

export const hostRequired = (spec: ProviderSpec) => !spec.defaultHost;

/** The name the server generates when none is given: `langfuse`, then `langfuse-2`, … */
export const defaultIntegrationName = (
  provider: IntegrationProvider,
  existing: readonly Pick<Integration, "name">[],
) => {
  const taken = new Set(existing.map((i) => i.name));
  if (!taken.has(provider)) return provider;
  for (let n = 2; ; n += 1) {
    const candidate = `${provider}-${n}`;
    if (!taken.has(candidate)) return candidate;
  }
};

export const INTEGRATION_NAME_PATTERN = /^[a-z0-9][a-z0-9._-]{0,63}$/;

export interface IntegrationFormValues {
  name: string;
  host: string;
  credentials: Partial<Record<keyof IntegrationCredentials, string>>;
}

export const emptyFormValues = (): IntegrationFormValues => ({
  name: "",
  host: "",
  credentials: {},
});

/**
 * Checks a create (or, with `rotating`, an update) form. Returns the first
 * problem to show, or null when it can be submitted. An update sends only the
 * fields typed, except that a new host needs every credential again.
 */
export const integrationFormError = (
  spec: ProviderSpec,
  values: IntegrationFormValues,
  rotating = false,
): string | null => {
  const name = values.name.trim();
  if (!rotating && name && !INTEGRATION_NAME_PATTERN.test(name)) {
    return "Use lowercase letters, digits, dots, dashes and underscores.";
  }
  const host = values.host.trim();
  if (host && !/^https?:\/\/[^\s/]+/i.test(host)) {
    return `${spec.hostLabel} must be a URL starting with https://`;
  }
  if (!rotating && !host && hostRequired(spec)) {
    return `${spec.hostLabel} is required for ${spec.name}.`;
  }
  if (rotating && !host) return null;
  const missing = spec.credentials.find(
    (field) => !field.optional && !values.credentials[field.key]?.trim(),
  );

  if (!missing) return null;

  return rotating
    ? `A new ${spec.hostLabel.toLowerCase()} needs every credential again: enter the ${missing.label.toLowerCase()}.`
    : `${missing.label} is required.`;
};

/** Only the credential fields the user typed; blank fields are left out. */
export const enteredCredentials = (
  spec: ProviderSpec,
  values: IntegrationFormValues,
): IntegrationCredentials =>
  Object.fromEntries(
    spec.credentials
      .map((field) => [field.key, values.credentials[field.key]?.trim() ?? ""])
      .filter(([, value]) => value),
  ) as IntegrationCredentials;

export const integrationsFor = (
  integrations: readonly Integration[],
  provider: IntegrationProvider,
) => integrations.filter((i) => i.provider === provider);
