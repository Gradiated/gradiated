import { Grad } from "@gradiated/grad";
import { queryOptions } from "@tanstack/react-query";
import createClient from "openapi-fetch";
import { z } from "zod";

import { ApiError, api, requireData } from "@/api/client";
import type { components } from "@/api/schema";
import type { paths as GradDatasetPaths } from "@/api/grad-dataset-schema";
import { authorizedFetch, type TokenSource } from "@/lib/grad/authorized-fetch";
import {
  getActiveTabIdentity,
  SESSION_IDENTITY_HEADER,
  verifyIdentityBeforeWrite,
} from "@/lib/session-sync";

const PRODUCT_API_URL = import.meta.env.VITE_API_URL ?? "";

export const TRAINING_TOKEN_LIFETIME_MS = 10 * 60_000;
export const TRAINING_TOKEN_RENEWAL_MS = 60_000;

const trainingTokenSchema = z.object({
  token: z.string().min(1),
  expires_at: z.string(),
});

export type TrainingToken = z.infer<typeof trainingTokenSchema>;

const productUrl = (path: string) => `${PRODUCT_API_URL}${path}`;

const productJson = async (response: Response) => {
  const body: unknown = await response.json().catch(() => undefined);
  if (!response.ok) throw new ApiError(response.status, body);

  return body;
};

// POST /api/v1/workspaces/{workspace_id}/training-tokens: a ten-minute JWT
// (aud=training) for the signed-in member, minted with Better Auth's jwt().
export const fetchTrainingToken = async (
  workspaceId: string,
): Promise<TrainingToken> => {
  await verifyIdentityBeforeWrite();
  const expectedIdentity = getActiveTabIdentity();
  const headers = expectedIdentity
    ? { [SESSION_IDENTITY_HEADER]: expectedIdentity }
    : undefined;

  return trainingTokenSchema.parse(
    await productJson(
      await fetch(
        productUrl(
          `/api/v1/workspaces/${encodeURIComponent(workspaceId)}/training-tokens`,
        ),
        {
          method: "POST",
          credentials: "include",
          ...(headers ? { headers } : {}),
        },
      ),
    ),
  );
};

export const tokenStaleTime = (expiresAt: string, now: number) =>
  Math.max(Date.parse(expiresAt) - now - TRAINING_TOKEN_RENEWAL_MS, 0);

export const trainingTokenQuery = (
  workspaceId: string,
  fetchToken: (
    workspaceId: string,
  ) => Promise<TrainingToken> = fetchTrainingToken,
) =>
  queryOptions({
    queryKey: ["training-token", workspaceId],
    queryFn: () => fetchToken(workspaceId),
    staleTime: ({ state }) =>
      state.data ? tokenStaleTime(state.data.expires_at, Date.now()) : 0,
    gcTime: TRAINING_TOKEN_LIFETIME_MS,
    retry: false,
  });

export const gradBaseUrl = (apiUrl: string, origin: string) =>
  new URL(apiUrl, origin).toString().replace(/\/+$/, "");

export interface GradSession {
  grad: Grad;
  baseURL: string;
  fetch: typeof globalThis.fetch;
}

export const createGradSession = ({
  baseURL,
  token,
  fetch,
}: {
  baseURL: string;
  token: TokenSource;
  fetch?: typeof globalThis.fetch;
}): GradSession => {
  const authorized = authorizedFetch({
    apiOrigin: new URL(baseURL).origin,
    token,
    ...(fetch ? { fetch } : {}),
  });

  return {
    // The empty key turns off the SDK's own credentials; requests carry the JWT instead.
    grad: new Grad({ baseURL, apiKey: "", fetch: authorized }),
    baseURL,
    fetch: authorized,
  };
};

export const gradDatasetApi = (session: GradSession) =>
  createClient<GradDatasetPaths>({
    baseUrl: session.baseURL,
    fetch: session.fetch,
  });

export type PublishedVersion = Pick<
  components["schemas"]["PublishedTaskVersion"],
  "id" | "name"
> & {
  qualification?: components["schemas"]["PublishedTaskVersion"]["qualification"];
};

export class DeployUnavailableError extends Error {
  constructor() {
    super("Deploying trained artifacts is not available yet.");
    this.name = "DeployUnavailableError";
  }
}

// 405/501 mean the product API has no publish route yet. A 404 is a real
// answer (unknown artifact or model), so its detail is shown.
const UNAVAILABLE_STATUSES = new Set([405, 501]);

// POST /api/v1/workspaces/{ws}/tasks/{task}/versions {artifact: "name@version",
// name} publishes a grad artifact as an unpromoted Version of the Model.
export const publishArtifactVersion = async ({
  workspaceId,
  model,
  artifactId,
  version,
  idempotencyKey,
  signal,
}: {
  workspaceId: string;
  model: string;
  artifactId: string;
  version: string;
  idempotencyKey: string;
  signal?: AbortSignal;
}): Promise<PublishedVersion> => {
  try {
    return await requireData(
      api.POST("/api/v1/workspaces/{workspace_id}/tasks/{task}/versions", {
        params: { path: { workspace_id: workspaceId, task: model } },
        body: {
          artifact: artifactId,
          ...(version ? { name: version } : {}),
        },
        headers: { "Idempotency-Key": idempotencyKey },
        signal: signal ?? null,
      }),
    );
  } catch (error) {
    if (error instanceof ApiError && UNAVAILABLE_STATUSES.has(error.status)) {
      throw new DeployUnavailableError();
    }

    throw error;
  }
};
