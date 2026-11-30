import { newIdempotencyKey } from "@gradiated/grad";
import type { QueryClient } from "@tanstack/react-query";

import { ApiError } from "@/api/client";
import {
  createGradSession,
  gradBaseUrl,
  publishArtifactVersion,
  trainingTokenQuery,
} from "@/api/grad";
import { errorMessage, httpStatus } from "@/lib/errors";
import {
  uploadAdapterViaGrad,
  type UploadAdapterViaGradInput,
  type UploadedModelVersion,
} from "@/lib/grad/model-upload";

export interface RunGradModelUploadInput extends UploadAdapterViaGradInput {
  apiUrl: string;
  queryClient: QueryClient;
  isFallback?: boolean;
}

// Dynamically imported by UploadModelDialog only when uploading via grad so
// @gradiated/grad stays out of the console's main and tasks chunks.
export const runGradModelUpload = async ({
  apiUrl,
  queryClient,
  isFallback = false,
  ...uploadInput
}: RunGradModelUploadInput): Promise<UploadedModelVersion> => {
  const tokenQuery = trainingTokenQuery(uploadInput.workspaceId);
  const session = createGradSession({
    baseURL: gradBaseUrl(apiUrl, window.location.origin),
    token: async (renew) =>
      (
        await queryClient.fetchQuery(
          renew ? { ...tokenQuery, staleTime: 0 } : tokenQuery,
        )
      ).token,
  });

  try {
    return await uploadAdapterViaGrad(uploadInput, {
      client: {
        baseURL: session.baseURL,
        listBaseModels: (options) => session.grad.api.listBaseModels(options),
        createUpload: (body, options) =>
          session.grad.api.createUpload(body, options),
        createArtifactImport: (body, options) =>
          session.grad.api.createArtifactImport(body, options),
        getArtifactImport: (id, options) =>
          session.grad.api.getArtifactImport(id, options),
      },
      publishVersion: publishArtifactVersion,
      idempotencyKey: newIdempotencyKey,
    });
  } catch (error) {
    // On a 410 fallback from the legacy mutation (which does not carry GRAD_KEY),
    // avoid exposing a grad-originated 401 status that would sign the member out.
    if (
      isFallback &&
      !(error instanceof ApiError) &&
      httpStatus(error) === 401
    ) {
      throw new Error(
        errorMessage(
          error,
          "Training authentication failed. Refresh and try again.",
        ),
        { cause: error },
      );
    }
    throw error;
  }
};
