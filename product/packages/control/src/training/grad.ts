import { z } from "zod";
import {
  ARTIFACT_SOURCES,
  GradArtifactIdSchema,
  GradIntegrationUsageResponseSchema,
  UuidSchema,
  type IntegrationUsage,
} from "@gradiated/contracts";
import { ControlServiceError } from "../errors.js";

const ApiArtifactSchema = z
  .object({
    id: GradArtifactIdSchema,
    workspace_id: z.string().min(1),
    name: z.string().min(1).max(64),
    version: z.string().min(1).max(128),
    format: z.string().min(1),
    recipe_kind: z.string().min(1),
    base_model: z.string().min(1),
    sha256: z.string().regex(/^[0-9a-f]{64}$/),
    size_bytes: z.number().int().positive(),
    manifest: z.record(z.string(), z.unknown()),
    provenance: z.object({ source: z.enum(ARTIFACT_SOURCES) }).passthrough(),
  })
  .passthrough();

const Sha256Schema = z.string().regex(/^[0-9a-f]{64}$/);

// Where the bundle is stored. Releases before grad 0.2.0-alpha.4 keep their
// job-prefix key (`ws/<ws>/jobs/…`); newer ones live at `artifacts/<ws>/<sha256>`.
const StoredObjectSchema = z
  .object({
    key: z
      .string()
      .min(1)
      .max(1024)
      .regex(/^[A-Za-z0-9._/-]+$/)
      .refine((key) =>
        key.split("/").every((part) => part && part !== "." && part !== ".."),
      ),
    sha256: Sha256Schema,
    checksum_sha256: z.string().min(1),
    checksum_type: z.literal("FULL_OBJECT"),
    size_bytes: z.number().int().positive(),
  })
  .passthrough();

/** An artifact key is the workspace's own: under `artifacts/<ws>/` or `ws/<ws>/`. */
export const isWorkspaceObjectKey = (key: string, workspaceId: string) =>
  key.startsWith(`artifacts/${workspaceId}/`) ||
  key.startsWith(`ws/${workspaceId}/`);

// The API manifest is a hint; the bundle's own manifest.json is authoritative.
export const GradArtifactSchema = z
  .object({ artifact: ApiArtifactSchema, object: StoredObjectSchema })
  .passthrough()
  .refine(
    ({ artifact, object }) =>
      object.sha256 === artifact.sha256 &&
      object.checksum_sha256 ===
        Buffer.from(object.sha256, "hex").toString("base64") &&
      isWorkspaceObjectKey(object.key, artifact.workspace_id),
    "The stored object does not match the artifact.",
  )
  .transform(({ artifact, object }) => ({
    id: artifact.id,
    workspace_id: artifact.workspace_id,
    name: artifact.name,
    version: artifact.version,
    format: artifact.format,
    recipe_kind: artifact.recipe_kind,
    base_model: artifact.base_model,
    key: object.key,
    sha256: object.sha256,
    size_bytes: object.size_bytes,
    source: artifact.provenance.source,
    manifest: artifact.manifest,
  }));
export type GradArtifact = z.output<typeof GradArtifactSchema>;

const ProblemSchema = z.object({ code: z.string().optional() }).passthrough();

const notServable = () =>
  new GradArtifactError(
    "artifact_not_servable",
    "This artifact cannot be published.",
  );

// The scopes grad-server's internal routes check.
export type GradScope =
  "artifacts:pin" | "integrations:usage" | "integrations:rotated";

export type GradArtifacts = {
  resolve(workspaceId: string, reference: string): Promise<GradArtifact | null>;
};

export class GradArtifactError extends Error {
  constructor(
    readonly code: "artifact_not_servable" | "artifact_checksum_mismatch",
    message: string,
  ) {
    super(message);
    this.name = "GradArtifactError";
  }
}

const unavailable = (cause?: unknown) =>
  new ControlServiceError(
    "unavailable",
    "The training service is unavailable. Try again shortly.",
    cause,
  );

type GradConnection = {
  baseUrl: string;
  // The bearer for one workspace-scoped call: a service JWT (`sub = service:<name>`).
  authorization: (call: {
    workspaceId: string;
    scopes: readonly GradScope[];
  }) => Promise<string>;
  fetch?: typeof fetch;
  timeoutMs?: number;
};

// One call to grad's internal listener; network failures become `unavailable`.
const gradCaller = ({
  baseUrl,
  authorization,
  fetch: request = fetch,
  timeoutMs = 10_000,
}: GradConnection) => {
  return async (
    method: "GET" | "POST" | "PUT" | "DELETE",
    path: string,
    workspaceId: string,
    scopes: readonly GradScope[],
    body?: unknown,
  ) => {
    let response: Response;
    try {
      const token = await authorization({ workspaceId, scopes });
      response = await request(new URL(path, baseUrl), {
        method,
        headers: {
          authorization: `Bearer ${token}`,
          accept: "application/json",
          ...(body === undefined ? {} : { "content-type": "application/json" }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        redirect: "error",
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (error) {
      throw unavailable(error);
    }

    const text = await response.text().catch(() => "");
    let json: unknown = undefined;
    try {
      json = text ? JSON.parse(text) : undefined;
    } catch {
      json = undefined;
    }
    return { status: response.status, json };
  };
};

const workspacePath = (workspaceId: string) =>
  `/internal/v1/workspaces/${encodeURIComponent(UuidSchema.parse(workspaceId))}`;

/**
 * grad-server's internal artifact routes. `authorization` returns the bearer for
 * a call scoped to one workspace: a service JWT (`sub = service:inference`).
 */
export const createGradArtifacts = (
  connection: GradConnection,
): GradArtifacts => {
  const call = gradCaller(connection);

  const artifact = (json: unknown) => {
    const parsed = GradArtifactSchema.safeParse(json);
    if (!parsed.success) throw unavailable(parsed.error);

    return parsed.data;
  };

  return {
    async resolve(workspaceId, reference) {
      const { status, json } = await call(
        "GET",
        `${workspacePath(workspaceId)}/artifacts/${encodeURIComponent(reference)}`,
        workspaceId,
        ["artifacts:pin"],
      );
      if (status === 404) return null;
      const problemCode = ProblemSchema.safeParse(json).data?.code;
      if (status === 409 && problemCode === "artifact_checksum_mismatch")
        throw new GradArtifactError(
          "artifact_checksum_mismatch",
          "The stored bundle has no full-object SHA-256 checksum matching the artifact. Ask the training team to repair it.",
        );
      if (
        status === 409 ||
        (status === 410 && problemCode === "checkpoint_expired") ||
        (status === 422 && problemCode === "artifact_not_servable")
      )
        throw notServable();
      if (status !== 200) throw unavailable(new Error(`resolve ${status}`));

      const resolved = artifact(json);
      if (resolved.workspace_id !== workspaceId) return null;

      return resolved;
    },
  };
};

export type GradIntegrations = {
  // What uses the integration: sources, and imports and runs not finished.
  usage(workspaceId: string, integrationId: string): Promise<IntegrationUsage>;
  // Credentials changed: grad resumes the paused sources that use it. Idempotent.
  rotated(workspaceId: string, integrationId: string): Promise<void>;
};

const RotatedSchema = z.object({ resumed: z.array(z.string()) }).passthrough();

/**
 * grad-server's internal integration routes. Any failure, including an
 * unexpected answer, is `unavailable`: the caller can't know what uses the
 * integration or whether grad heard about the change.
 */
export const createGradIntegrations = (
  connection: GradConnection,
): GradIntegrations => {
  const call = gradCaller(connection);
  const path = (workspaceId: string, integrationId: string) =>
    `${workspacePath(workspaceId)}/integrations/${encodeURIComponent(integrationId)}`;

  return {
    async usage(workspaceId, integrationId) {
      const { status, json } = await call(
        "GET",
        `${path(workspaceId, integrationId)}/usage`,
        workspaceId,
        ["integrations:usage"],
      );
      const parsed = GradIntegrationUsageResponseSchema.safeParse(json);
      if (status !== 200 || !parsed.success)
        throw unavailable(new Error(`integration usage ${status}`));

      return parsed.data.used_by;
    },

    async rotated(workspaceId, integrationId) {
      const { status, json } = await call(
        "POST",
        `${path(workspaceId, integrationId)}/rotated`,
        workspaceId,
        ["integrations:rotated"],
      );
      if (status !== 200 || !RotatedSchema.safeParse(json).success)
        throw unavailable(new Error(`integration rotated ${status}`));
    },
  };
};
