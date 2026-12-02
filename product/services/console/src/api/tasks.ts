import { api, requireData, requireOk } from "./client";
import type { components } from "./schema";

export const listTasks = (workspace_id: string, signal?: AbortSignal) =>
  requireData(
    api.GET("/api/v1/workspaces/{workspace_id}/tasks", {
      params: { path: { workspace_id } },
      signal: signal ?? null,
    }),
  );

export const getTask = (
  workspace_id: string,
  task: string,
  signal?: AbortSignal,
) =>
  requireData(
    api.GET("/api/v1/workspaces/{workspace_id}/tasks/{task}", {
      params: { path: { workspace_id, task } },
      signal: signal ?? null,
    }),
  );

export const listTaskVersions = (
  workspace_id: string,
  task: string,
  signal?: AbortSignal,
) =>
  requireData(
    api.GET("/api/v1/workspaces/{workspace_id}/tasks/{task}/versions", {
      params: { path: { workspace_id, task } },
      signal: signal ?? null,
    }),
  );

export const promoteVersion = (
  workspace_id: string,
  task: string,
  version_id: string,
) =>
  requireData(
    api.PUT("/api/v1/workspaces/{workspace_id}/tasks/{task}/production", {
      params: { path: { workspace_id, task } },
      body: { version_id },
    }),
  );

export const getAdapterDownload = (
  workspace_id: string,
  task: string,
  version_id: string,
) =>
  requireData(
    api.GET(
      "/api/v1/workspaces/{workspace_id}/tasks/{task}/versions/{version_id}/adapter",
      {
        params: { path: { workspace_id, task, version_id } },
      },
    ),
  );

export const getAdapterConfiguration = (
  workspace_id: string,
  model_id: string,
  signal?: AbortSignal,
) =>
  requireData(
    api.GET(
      "/api/v1/workspaces/{workspace_id}/adapter-configurations/{model_id}",
      {
        params: { path: { workspace_id, model_id } },
        signal: signal ?? null,
      },
    ),
  );

type VersionPath = { workspace_id: string; task: string; version_id: string };
type VersionFilePath = VersionPath & { file_id: string };

export const getAdapterWeights = (path: VersionPath, signal?: AbortSignal) =>
  requireData(
    api.GET(
      "/api/v1/workspaces/{workspace_id}/tasks/{task}/versions/{version_id}/adapter/weights",
      { params: { path }, signal: signal ?? null },
    ),
  );

export const listVersionFiles = (path: VersionPath, signal?: AbortSignal) =>
  requireData(
    api.GET(
      "/api/v1/workspaces/{workspace_id}/tasks/{task}/versions/{version_id}/files",
      { params: { path }, signal: signal ?? null },
    ),
  );

export const createVersionFile = (
  path: VersionPath,
  body: components["schemas"]["CreateTaskVersionFile"],
) =>
  requireData(
    api.POST(
      "/api/v1/workspaces/{workspace_id}/tasks/{task}/versions/{version_id}/files",
      { params: { path }, body },
    ),
  );

export const completeVersionFile = (path: VersionFilePath) =>
  requireData(
    api.PUT(
      "/api/v1/workspaces/{workspace_id}/tasks/{task}/versions/{version_id}/files/{file_id}",
      { params: { path } },
    ),
  );

export const deleteVersionFile = (path: VersionFilePath) =>
  requireOk(
    api.DELETE(
      "/api/v1/workspaces/{workspace_id}/tasks/{task}/versions/{version_id}/files/{file_id}",
      { params: { path } },
    ),
  );

export const getVersionFileContent = (
  path: VersionFilePath,
  signal?: AbortSignal,
) =>
  requireData(
    api.GET(
      "/api/v1/workspaces/{workspace_id}/tasks/{task}/versions/{version_id}/files/{file_id}/content",
      { params: { path }, signal: signal ?? null },
    ),
  );

export const getVersionFileDownload = (path: VersionFilePath) =>
  requireData(
    api.GET(
      "/api/v1/workspaces/{workspace_id}/tasks/{task}/versions/{version_id}/files/{file_id}/download",
      { params: { path } },
    ),
  );

export const getVersionShare = (path: VersionPath, signal?: AbortSignal) =>
  requireData(
    api.GET(
      "/api/v1/workspaces/{workspace_id}/tasks/{task}/versions/{version_id}/share",
      { params: { path }, signal: signal ?? null },
    ),
  );

export type SharedReportLink = { version_id: string; signature: string };

export const getSharedReport = (link: SharedReportLink, signal?: AbortSignal) =>
  requireData(
    api.GET("/api/v1/shared-reports/{version_id}/{signature}", {
      params: { path: link },
      credentials: "omit",
      signal: signal ?? null,
    }),
  );

export const getSharedReportFileContent = (
  link: SharedReportLink,
  file_id: string,
  signal?: AbortSignal,
) =>
  requireData(
    api.GET(
      "/api/v1/shared-reports/{version_id}/{signature}/files/{file_id}/content",
      {
        params: { path: { ...link, file_id } },
        credentials: "omit",
        signal: signal ?? null,
      },
    ),
  );

export const getSharedAdapterWeights = (
  link: SharedReportLink,
  signal?: AbortSignal,
) =>
  requireData(
    api.GET("/api/v1/shared-reports/{version_id}/{signature}/adapter/weights", {
      params: { path: link },
      credentials: "omit",
      signal: signal ?? null,
    }),
  );

export const getSharedAdapterConfiguration = (
  link: SharedReportLink,
  signal?: AbortSignal,
) =>
  requireData(
    api.GET(
      "/api/v1/shared-reports/{version_id}/{signature}/adapter/configuration",
      {
        params: { path: link },
        credentials: "omit",
        signal: signal ?? null,
      },
    ),
  );

export const getSharedReportFileDownload = (
  link: SharedReportLink,
  file_id: string,
) =>
  requireData(
    api.GET(
      "/api/v1/shared-reports/{version_id}/{signature}/files/{file_id}/download",
      {
        params: { path: { ...link, file_id } },
        credentials: "omit",
      },
    ),
  );
