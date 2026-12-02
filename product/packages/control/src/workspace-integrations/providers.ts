import type {
  CredentialField,
  IntegrationCredentials,
  WorkspaceIntegrationProvider,
} from "@gradiated/contracts";

import { isBlockedHostname } from "./hosts.js";
import { WorkspaceIntegrationError } from "./errors.js";

// Mirrors grad's PROVIDER_SPECS (server/api/src/integrations/providers.ts).
interface ProviderSpec {
  fields: readonly CredentialField[];
  optional: readonly CredentialField[];
  // The public host; null: the integration must name one.
  defaultHost: string | null;
  // The host can't be changed (the Hugging Face Hub).
  fixedHost?: boolean;
}

export const PROVIDER_SPECS: Readonly<
  Record<WorkspaceIntegrationProvider, ProviderSpec>
> = {
  langfuse: {
    fields: ["public_key", "secret_key"],
    optional: [],
    defaultHost: "https://cloud.langfuse.com",
  },
  langsmith: {
    fields: ["api_key"],
    optional: [],
    defaultHost: "https://api.smith.langchain.com",
  },
  braintrust: {
    fields: ["api_key"],
    optional: [],
    defaultHost: "https://api.braintrust.dev",
  },
  posthog: {
    fields: ["personal_api_key"],
    optional: [],
    defaultHost: "https://us.posthog.com",
  },
  phoenix: { fields: ["api_key"], optional: ["api_key"], defaultHost: null },
  huggingface: {
    fields: ["token"],
    optional: [],
    defaultHost: "https://huggingface.co",
    fixedHost: true,
  },
  wandb: {
    fields: ["api_key"],
    optional: [],
    defaultHost: "https://api.wandb.ai",
  },
  mlflow: { fields: ["token"], optional: ["token"], defaultHost: null },
};

const invalid = (code: string, message: string) =>
  new WorkspaceIntegrationError(422, code, message);

const assertSafeUrl = (raw: string) => {
  const refuse = (why: string) =>
    invalid("integration_host_invalid", `The integration host ${why}`);
  // eslint-disable-next-line no-control-regex
  if (!raw || /[\u0000-\u001f\u007f\s]/.test(raw))
    throw refuse(`must be a valid https URL, got '${raw}'.`);
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw refuse(`must be a valid https URL, got '${raw}'.`);
  }
  // Credentials never travel in plaintext.
  if (url.protocol !== "https:") throw refuse(`must use https, got '${raw}'.`);
  if (url.username || url.password)
    throw refuse(
      "must not embed credentials in the URL; pass them as the integration's credentials instead.",
    );
  if (isBlockedHostname(url.hostname, true))
    throw refuse(
      `cannot target link-local, cloud metadata, or internal addresses ('${url.hostname}').`,
    );
};

/** The integration's base URL: normalised `host`, else the provider's public one. */
export const integrationHost = (
  provider: WorkspaceIntegrationProvider,
  host: string | null | undefined,
): string => {
  const spec = PROVIDER_SPECS[provider];
  if (host === null || host === undefined || host.trim() === "") {
    if (spec.defaultHost) return spec.defaultHost;
    throw invalid(
      "integration_host_required",
      provider === "phoenix"
        ? "A phoenix integration needs a host: your Phoenix Cloud space URL (https://app.phoenix.arize.com/s/SPACE) or your self-hosted Phoenix URL."
        : "An mlflow integration needs a host: the tracking URI of your MLflow server.",
    );
  }
  const value = host.trim().replace(/\/+$/, "");
  assertSafeUrl(value);
  if (spec.fixedHost && value !== spec.defaultHost)
    throw invalid(
      "integration_host_invalid",
      `A ${provider} integration always uses ${spec.defaultHost}; leave host out.`,
    );

  return value;
};

/** The one host an integration's credentials may be sent to (`host[:port]`). */
export const allowedHostsOf = (host: string): string[] => [
  new URL(host).host.toLowerCase(),
];

const describeFields = (provider: WorkspaceIntegrationProvider) =>
  PROVIDER_SPECS[provider].fields
    .map(
      (field) =>
        `'${field}'${PROVIDER_SPECS[provider].optional.includes(field) ? " (optional)" : ""}`,
    )
    .join(" and ");

/**
 * `credentials` for `provider`: no foreign fields, and (unless `partial`)
 * every required one present.
 */
export const checkCredentials = (
  provider: WorkspaceIntegrationProvider,
  credentials: IntegrationCredentials,
  partial = false,
): IntegrationCredentials => {
  const spec = PROVIDER_SPECS[provider];
  const out: IntegrationCredentials = {};
  for (const [field, value] of Object.entries(credentials)) {
    if (value === undefined) continue;
    if (!spec.fields.includes(field as CredentialField))
      throw invalid(
        "integration_credentials_invalid",
        `A ${provider} integration takes ${describeFields(provider)}, not '${field}'.`,
      );
    out[field as CredentialField] = value;
  }
  if (!partial) {
    const missing = spec.fields.filter(
      (field) => !spec.optional.includes(field) && out[field] === undefined,
    );
    if (missing.length > 0)
      throw invalid(
        "integration_credentials_invalid",
        `A ${provider} integration needs credentials ${missing.map((field) => `'${field}'`).join(" and ")}.`,
      );
  }

  return out;
};
