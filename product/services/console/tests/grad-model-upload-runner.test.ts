import { QueryClient } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ApiError } from "@/api/client";
import { httpStatus } from "@/lib/errors";

const grad = vi.hoisted(() => ({
  api: {
    listBaseModels: vi.fn(),
    createUpload: vi.fn(),
    createArtifactImport: vi.fn(),
    getArtifactImport: vi.fn(),
  },
  publishArtifactVersion: vi.fn(),
}));

vi.mock("@/api/grad", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/grad")>()),
  createGradSession: () => ({
    baseURL: "https://grad.gradiated.test",
    grad: { api: grad.api },
  }),
  publishArtifactVersion: grad.publishArtifactVersion,
}));

const { runGradModelUpload } = await import("@/lib/grad/model-upload-runner");

const run = (
  resume: { existingArtifactId: string } | { existingImportJobId: string } = {
    existingArtifactId: "support-triage@2026-11-30-1",
  },
) =>
  runGradModelUpload({
    apiUrl: "https://grad.gradiated.test",
    queryClient: new QueryClient(),
    workspaceId: "ws_1",
    taskName: "support-triage",
    versionName: "v1",
    baseModelId: "Qwen/Qwen3-8B",
    config: new Blob(["{}"]),
    weights: new Blob(["weights"]),
    ...resume,
  });

describe("runGradModelUpload", () => {
  beforeEach(() => {
    vi.stubGlobal("window", { location: { origin: "https://console.test" } });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  // The upload mutation has no grad key, so the console's mutation cache sends
  // any 401 it sees through session recovery. A product API 401 must keep its
  // status; a grad 401 (refused training token) must not sign the member out.
  it("keeps a product API 401 from publishing so the console recovers the session", async () => {
    const expired = new ApiError(401, {
      code: "unauthorized",
      detail: "Session expired.",
    });
    grad.publishArtifactVersion.mockRejectedValue(expired);

    await expect(run()).rejects.toBe(expired);
  });

  it("strips the status from a grad 401 so it does not sign the member out", async () => {
    grad.api.getArtifactImport.mockRejectedValue(
      Object.assign(new Error("Training token refused."), { status: 401 }),
    );

    const error: unknown = await run({ existingImportJobId: "imp_1" }).catch(
      (failure: unknown) => failure,
    );

    expect(error).toBeInstanceOf(Error);
    expect(httpStatus(error)).toBeUndefined();
    expect((error as Error).message).toBe("Training token refused.");
  });
});
