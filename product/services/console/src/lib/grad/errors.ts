import { errorMessage, httpStatus } from "@/lib/errors";

// Actionable user-facing guidance for grad error codes. Kept free of
// @gradiated/grad runtime imports so it stays safe to import anywhere.
export const GRAD_ERROR_GUIDANCE = {
  checkpoint_expired:
    "This checkpoint has expired and is no longer available. Clear its TTL or set a longer retention period to keep checkpoints.",
  uncalibrated_model:
    "This model does not have a calibrated default learning rate. Specify an explicit learning rate.",
  unsupported_modality:
    "This model does not support the image or audio input in the request. Choose a multimodal base model.",
  sample_only_trainer:
    "This trainer session was opened in sample-only mode and cannot run training operations.",
  inference_unavailable:
    "Server-side inference evaluations and model judges are not enabled for this workspace. Submit local model outputs instead.",
  dataset_part_missing:
    "Part of this dataset version is missing from storage, so its records can't be read and retrying won't help. Push or import the records again as a new version.",
} as const satisfies Record<string, string>;

export type GradKnownErrorCode = keyof typeof GRAD_ERROR_GUIDANCE;

export const gradErrorCode = (error: unknown): string | undefined => {
  if (typeof error !== "object" || error === null || !("code" in error)) {
    return undefined;
  }

  return typeof error.code === "string" && error.code ? error.code : undefined;
};

const isKnownGradErrorCode = (code: string): code is GradKnownErrorCode =>
  code in GRAD_ERROR_GUIDANCE;

export const isCheckpointExpiredError = (error: unknown): boolean =>
  gradErrorCode(error) === "checkpoint_expired" || httpStatus(error) === 410;

export const isSeqConflictError = (error: unknown): boolean =>
  httpStatus(error) === 409 && gradErrorCode(error) === "seq_conflict";

/**
 * Why saving an integration failed, for the forms. A concurrent change and a
 * rotation grad wasn't told about get their own advice.
 */
export const integrationSaveMessage = (
  error: unknown,
  fallback: string,
): string => {
  const code = gradErrorCode(error);
  if (code === "integration_changed") {
    return "This integration changed elsewhere while you were editing it. It has been reloaded: check it and try again.";
  }
  if (code === "training_unavailable") {
    return "The new credentials are saved, but the training service couldn't be told to resume the sources that use them. Save again shortly; sending them again is safe.";
  }

  return gradErrorMessage(error, fallback);
};

// The main API has no encryption key for integration credentials (503
// integrations_unavailable), or a server without a credential store (501).
export const isIntegrationsUnavailableError = (error: unknown): boolean =>
  httpStatus(error) === 501 ||
  gradErrorCode(error) === "integrations_unavailable";

/** True when an HTTP 4xx (except 408/429) indicates a definite client error that should not be retried blindly. */
export const isDefiniteClientError = (error: unknown): boolean => {
  const status = httpStatus(error);

  return (
    status !== undefined &&
    status >= 400 &&
    status < 500 &&
    status !== 408 &&
    status !== 429
  );
};

// Skip appending guidance when the SDK error message already carries actionable help.
const SDK_HINT_MARKER: Record<GradKnownErrorCode, RegExp> = {
  checkpoint_expired: /ttlS|ttl_s|retention|permanent/i,
  uncalibrated_model: /learning rate|\blr\b/i,
  unsupported_modality: /multimodal/i,
  sample_only_trainer: /trainers\.create|training session|training operations/i,
  inference_unavailable: /not enabled|unavailable|local|capabilities|settings/i,
  dataset_part_missing: /push or import|new version/i,
};

// Strip self-hosted env-var hints if an older server sends them on Cloud.
const SELF_HOSTED_INFERENCE_HINT =
  /GRAD_INFERENCE_BASE_URL|GRAD_JUDGE_BASE_URL|grad local up/i;

export const gradErrorMessage = (error: unknown, fallback: string): string => {
  const code = gradErrorCode(error);
  const raw = error instanceof Error ? error.message.trim() : "";

  if (code === "inference_unavailable") {
    if (!raw || SELF_HOSTED_INFERENCE_HINT.test(raw)) {
      return GRAD_ERROR_GUIDANCE.inference_unavailable;
    }
    if (SDK_HINT_MARKER.inference_unavailable.test(raw)) return raw;

    return `${raw.replace(/\.$/, "")}. ${GRAD_ERROR_GUIDANCE.inference_unavailable}`;
  }

  if (code && isKnownGradErrorCode(code)) {
    if (!raw) return GRAD_ERROR_GUIDANCE[code];
    if (SDK_HINT_MARKER[code].test(raw)) return raw;

    return `${raw.replace(/\.$/, "")}. ${GRAD_ERROR_GUIDANCE[code]}`;
  }

  if (httpStatus(error) === 410) {
    return raw
      ? SDK_HINT_MARKER.checkpoint_expired.test(raw)
        ? raw
        : `${raw.replace(/\.$/, "")}. ${GRAD_ERROR_GUIDANCE.checkpoint_expired}`
      : GRAD_ERROR_GUIDANCE.checkpoint_expired;
  }

  return errorMessage(error, fallback);
};
