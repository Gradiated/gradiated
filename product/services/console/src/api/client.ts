import createClient from "openapi-fetch";

import {
  getActiveTabIdentity,
  SESSION_IDENTITY_HEADER,
  verifyIdentityBeforeWrite,
} from "@/lib/session-sync";
import type { components, paths } from "./schema";

type ProblemField = keyof Pick<
  components["schemas"]["Problem"],
  "detail" | "code" | "request_id"
>;

interface FetchResult<T> {
  data?: T;
  error?: unknown;
  response: Response;
}

const IDENTITY_EXEMPT_PATHS = new Set([
  "/api/v1/admin/impersonations/stop",
  "/api/v1/invitations/preview",
]);

export const api = createClient<paths>({
  baseUrl: import.meta.env.VITE_API_URL ?? "",
  credentials: "include",
});

api.use({
  async onRequest({ request }) {
    if (request.method === "GET" || request.method === "HEAD") return request;
    if (request.headers.has("authorization")) return request;

    const origin =
      typeof window !== "undefined"
        ? window.location.origin
        : "http://127.0.0.1";
    const pathname = new URL(request.url, origin).pathname;
    if (
      !pathname.startsWith("/api/v1/") ||
      IDENTITY_EXEMPT_PATHS.has(pathname)
    ) {
      return request;
    }

    await verifyIdentityBeforeWrite();
    const expectedIdentity = getActiveTabIdentity();
    if (expectedIdentity) {
      request.headers.set(SESSION_IDENTITY_HEADER, expectedIdentity);
    }
    return request;
  },
});

export class ApiError extends Error {
  readonly status: number;
  readonly code: string | undefined;
  readonly requestId: string | undefined;

  constructor(status: number, body: unknown) {
    super(
      problemField(body, "detail") ?? `Request failed with status ${status}`,
    );
    this.name = "ApiError";
    this.status = status;
    this.code = problemField(body, "code");
    this.requestId = problemField(body, "request_id");
  }
}

const problemField = (
  body: unknown,
  field: ProblemField,
): string | undefined => {
  if (typeof body !== "object" || body === null) return undefined;

  const value: unknown = Reflect.get(body, field);

  return typeof value === "string" ? value : undefined;
};

export const requireData = async <T>(
  request: Promise<FetchResult<T>>,
): Promise<T> => {
  const { data, error, response } = await request;
  if (data !== undefined) return data;

  throw new ApiError(response.status, error);
};

export const requireOk = async (
  request: Promise<FetchResult<unknown>>,
): Promise<void> => {
  const { error, response } = await request;
  if (response.ok) return;

  throw new ApiError(response.status, error);
};

export const needsStaffSessionRecovery = (error: unknown) =>
  error instanceof ApiError &&
  error.status === 401 &&
  error.code === "staff_session_recovery_required";

export const isSessionIdentityMismatch = (error: unknown) =>
  error instanceof ApiError &&
  error.status === 409 &&
  error.code === "session_identity_mismatch";
