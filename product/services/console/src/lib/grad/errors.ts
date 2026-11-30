import { errorMessage, httpStatus } from "@/lib/errors";

// Actionable user-facing guidance for grad Phase 8-11 error codes. Kept free
// of @gradiated/grad runtime imports so it stays safe to import anywhere.
export const GRAD_ERROR_GUIDANCE = {
  checkpoint_expired:
    "This checkpoint has expired and is no longer available. Clear its TTL or set a longer retention period to keep checkpoints.",
  uncalibrated_model:
    "This model does not have a calibrated default learning rate. Specify an explicit learning rate.",
  unsupported_modality:
    "This model does not support the image or audio input in the request. Choose a multimodal base model.",
  sample_only_trainer:
    "This trainer session was opened in sample-only mode and cannot run training operations.",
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

// Hints the alpha.10+ SDK already appends into Error.message for these codes;
// skip appending our guidance when the SDK message already carries actionable help.
const SDK_HINT_MARKER: Record<GradKnownErrorCode, RegExp> = {
  checkpoint_expired: /ttlS|ttl_s|retention|permanent/i,
  uncalibrated_model: /learning rate|\blr\b/i,
  unsupported_modality: /multimodal/i,
  sample_only_trainer: /trainers\.create|training session|training operations/i,
};

export const gradErrorMessage = (error: unknown, fallback: string): string => {
  const code = gradErrorCode(error);
  const raw = error instanceof Error ? error.message.trim() : "";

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
