import { useState } from "react";

import { useCreateIntegration, useUpdateIntegration } from "@/hooks/use-grad";
import { integrationSaveMessage } from "@/lib/grad/errors";
import {
  defaultIntegrationName,
  emptyFormValues,
  enteredCredentials,
  integrationFormError,
  type Integration,
  type IntegrationFormValues,
  type ProviderSpec,
} from "@/lib/grad/integrations";

export type ConnectResult =
  | { integration: Integration; error?: undefined }
  | { integration?: undefined; error: string };

/**
 * One provider's connect form: create the integration, then test it. A test
 * that fails keeps what was saved, so a retry rotates that integration rather
 * than creating another. Settings → Integrations and Add source share it.
 */
export const useIntegrationConnection = (
  initial: {
    spec: ProviderSpec;
    existing: readonly Integration[];
  } | null = null,
) => {
  const create = useCreateIntegration();
  const update = useUpdateIntegration();
  const [values, setValues] = useState<IntegrationFormValues>(emptyFormValues);
  // Set once a created integration failed its test, so a retry rotates it.
  const [created, setCreated] = useState<Integration | null>(null);
  // Fixed when the provider is picked, so a retry after a lost create sends
  // the same name (and finds what that create saved).
  const [generatedName, setGeneratedName] = useState(() =>
    initial ? defaultIntegrationName(initial.spec.id, initial.existing) : "",
  );

  /** Starts a fresh form for `spec`. */
  const start = (spec: ProviderSpec, existing: readonly Integration[]) => {
    setGeneratedName(defaultIntegrationName(spec.id, existing));
    setValues(emptyFormValues());
    setCreated(null);
  };

  const connect = async (spec: ProviderSpec): Promise<ConnectResult> => {
    const problem = integrationFormError(spec, values, Boolean(created));
    if (problem) return { error: problem };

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
        return {
          error: `Saved as ${tested.name}, but the connection test failed: ${
            tested.lastError ?? "the provider rejected the credentials."
          } Check the credentials and retry.`,
        };
      }
      setCreated(null);
      setValues(emptyFormValues());
      return { integration: tested };
    } catch (err) {
      return {
        error: integrationSaveMessage(err, `Could not connect ${spec.name}.`),
      };
    }
  };

  return {
    values,
    setValues,
    created,
    generatedName,
    saving: create.isPending || update.isPending,
    start,
    connect,
  };
};
