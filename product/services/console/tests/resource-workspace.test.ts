import { NotFoundError } from "@gradiated/grad";
import { describe, expect, it } from "vitest";

import { ApiError } from "@/api/client";
import type { Workspace } from "@/api/queries";
import {
  EMPTY_WORKSPACE_RESOLUTION_SCOPE,
  candidateWorkspaces,
  deriveWorkspaceResolution,
  findResourceWorkspace,
  isMissingGradResourceError,
  isMissingResourceError,
  retryWorkspaceResolution,
} from "@/lib/resource-workspace";

const workspace = (
  id: string,
  overrides: Partial<Workspace> = {},
): Workspace => ({
  id,
  organization_id: "org-1",
  name: `Workspace ${id}`,
  is_default: false,
  trace_capture_enabled: true,
  trace_retention_days: 30,
  archived_at: null,
  created_at: "2026-09-01T12:00:00Z",
  updated_at: "2026-09-01T12:00:00Z",
  ...overrides,
});

describe("isMissingResourceError", () => {
  it("recognizes 404 errors from the product API and grad SDK", () => {
    const gradNotFound = new NotFoundError("Run not found", {
      status: 404,
      code: "run_not_found",
      title: "Not Found",
      detail: "Run not found",
      type: "about:blank",
      requestId: undefined,
      method: "GET",
      url: "https://grad.test/v1/runs/run_1",
      headers: new Headers(),
      body: null,
      fieldErrors: [],
      retryAfterMs: undefined,
    });

    expect(
      isMissingResourceError(new ApiError(404, { detail: "Not found" })),
    ).toBe(true);
    expect(isMissingResourceError(gradNotFound)).toBe(true);
    expect(isMissingResourceError({ status: 404 })).toBe(true);
  });

  it("rejects non-404 errors and non-error values", () => {
    expect(isMissingResourceError(new ApiError(500, {}))).toBe(false);
    expect(isMissingResourceError(new ApiError(403, {}))).toBe(false);
    expect(isMissingResourceError(new ApiError(401, {}))).toBe(false);
    expect(isMissingResourceError(new Error("boom"))).toBe(false);
    expect(isMissingResourceError(null)).toBe(false);
    expect(isMissingResourceError(undefined)).toBe(false);
  });
  it("excludes route_not_found in isMissingGradResourceError", () => {
    const missingRoute = new NotFoundError("Route not found", {
      status: 404,
      code: "route_not_found",
      title: "Not Found",
      detail: "Route not found",
      type: "about:blank",
      requestId: undefined,
      method: "GET",
      url: "https://grad.test/v1/trainers/tr_1",
      headers: new Headers(),
      body: null,
      fieldErrors: [],
      retryAfterMs: undefined,
    });
    const missingRun = new NotFoundError("Run not found", {
      status: 404,
      code: "run_not_found",
      title: "Not Found",
      detail: "Run not found",
      type: "about:blank",
      requestId: undefined,
      method: "GET",
      url: "https://grad.test/v1/runs/run_1",
      headers: new Headers(),
      body: null,
      fieldErrors: [],
      retryAfterMs: undefined,
    });

    expect(isMissingGradResourceError(missingRoute)).toBe(false);
    expect(isMissingGradResourceError(missingRun)).toBe(true);
  });
});

describe("candidateWorkspaces", () => {
  it("excludes the current workspace and archived workspaces, ordering default first", () => {
    const ws1 = workspace("ws-1", { name: "Secondary A" });
    const ws2 = workspace("ws-2", { name: "Current" });
    const ws3 = workspace("ws-3", { name: "Default", is_default: true });
    const ws4 = workspace("ws-4", {
      name: "Archived",
      archived_at: "2026-10-01T00:00:00Z",
    });
    const ws5 = workspace("ws-5", { name: "Secondary B" });

    expect(
      candidateWorkspaces([ws1, ws2, ws3, ws4, ws5], "ws-2").map((w) => w.id),
    ).toEqual(["ws-3", "ws-1", "ws-5"]);
  });

  it("returns an empty list when no other active workspaces exist", () => {
    const current = workspace("ws-1", { is_default: true });
    const archived = workspace("ws-2", {
      archived_at: "2026-10-01T00:00:00Z",
    });

    expect(candidateWorkspaces([current, archived], "ws-1")).toEqual([]);
  });
});

describe("deriveWorkspaceResolution", () => {
  const ws1 = workspace("ws-1", { is_default: true });
  const ws2 = workspace("ws-2");
  const all = [ws1, ws2];

  it("resolves synchronously on initial load when the resource is missing", () => {
    const result = deriveWorkspaceResolution({
      scope: EMPTY_WORKSPACE_RESOLUTION_SCOPE,
      attemptKey: "org-1:run:run_1",
      workspaceId: "ws-2",
      workspaces: all,
      missing: true,
    });

    expect(result.shouldResolve).toBe(true);
    expect(result.initialWorkspaceId).toBe("ws-2");
    expect(result.candidates.map((w) => w.id)).toEqual(["ws-1"]);
  });

  it("does not resolve when the user manually switches to another workspace", () => {
    const result = deriveWorkspaceResolution({
      scope: {
        attemptKey: "org-1:run:run_1",
        initialWorkspaceId: "ws-1",
        settled: false,
      },
      attemptKey: "org-1:run:run_1",
      workspaceId: "ws-2",
      workspaces: all,
      missing: true,
    });

    expect(result.shouldResolve).toBe(false);
    expect(result.initialWorkspaceId).toBe("ws-1");
  });

  it("does not re-resolve once the attempt has settled", () => {
    const result = deriveWorkspaceResolution({
      scope: {
        attemptKey: "org-1:run:run_1",
        initialWorkspaceId: "ws-2",
        settled: true,
      },
      attemptKey: "org-1:run:run_1",
      workspaceId: "ws-2",
      workspaces: all,
      missing: true,
    });

    expect(result.shouldResolve).toBe(false);
  });

  it("resets when the organization or resource changes", () => {
    const settledInOrg1 = {
      attemptKey: "org-1:run:run_1",
      initialWorkspaceId: "ws-2",
      settled: true,
    };

    const inOrg2 = deriveWorkspaceResolution({
      scope: settledInOrg1,
      attemptKey: "org-2:run:run_1",
      workspaceId: "ws-2",
      workspaces: all,
      missing: true,
    });

    const newResource = deriveWorkspaceResolution({
      scope: settledInOrg1,
      attemptKey: "org-1:run:run_2",
      workspaceId: "ws-2",
      workspaces: all,
      missing: true,
    });

    expect(inOrg2.shouldResolve).toBe(true);
    expect(newResource.shouldResolve).toBe(true);
  });

  it("skips resolution when the resource is already loaded in the current workspace", () => {
    const result = deriveWorkspaceResolution({
      scope: EMPTY_WORKSPACE_RESOLUTION_SCOPE,
      attemptKey: "org-1:dataset:eval-set",
      workspaceId: "ws-2",
      workspaces: all,
      missing: true,
      found: true,
    });

    expect(result.shouldResolve).toBe(false);
    expect(result.settled).toBe(true);
  });

  it("skips resolution when there is only one workspace or the resource is not missing", () => {
    expect(
      deriveWorkspaceResolution({
        scope: EMPTY_WORKSPACE_RESOLUTION_SCOPE,
        attemptKey: "org-1:run:run_1",
        workspaceId: "ws-1",
        workspaces: [ws1],
        missing: true,
      }).shouldResolve,
    ).toBe(false);

    expect(
      deriveWorkspaceResolution({
        scope: EMPTY_WORKSPACE_RESOLUTION_SCOPE,
        attemptKey: "org-1:run:run_1",
        workspaceId: "ws-2",
        workspaces: all,
        missing: false,
      }).shouldResolve,
    ).toBe(false);
  });
});

describe("findResourceWorkspace", () => {
  it("finds the matching workspace and tolerates errors in other workspaces", async () => {
    const ws1 = workspace("ws-1");
    const ws2 = workspace("ws-2");
    const ws3 = workspace("ws-3");

    const match = await findResourceWorkspace({
      workspaces: [ws1, ws2, ws3],
      probe: async (id) => {
        if (id === "ws-1") throw new ApiError(404, { detail: "Not found" });
        if (id === "ws-2") throw new ApiError(403, { detail: "Forbidden" });

        return { id: "run_1", owner: id };
      },
    });

    expect(match).toEqual({
      workspace: ws3,
      data: { id: "run_1", owner: "ws-3" },
    });
  });

  it("aborts remaining in-flight probes once a match is found", async () => {
    const ws1 = workspace("ws-1");
    const ws2 = workspace("ws-2");
    let ws2Aborted = false;

    const match = await findResourceWorkspace({
      workspaces: [ws1, ws2],
      probe: (id, signal) =>
        new Promise<string | null>((resolve) => {
          if (id === "ws-1") {
            setTimeout(() => resolve("found"), 5);
            return;
          }

          signal.addEventListener("abort", () => {
            ws2Aborted = true;
            resolve(null);
          });
        }),
    });

    expect(match).toEqual({ workspace: ws1, data: "found" });
    expect(ws2Aborted).toBe(true);
  });

  it("preserves candidate order even when a later workspace answers first", async () => {
    const ws1 = workspace("ws-1", { is_default: true });
    const ws2 = workspace("ws-2");
    const ws3 = workspace("ws-3");
    let ws3Aborted = false;

    const match = await findResourceWorkspace({
      workspaces: [ws1, ws2, ws3],
      probe: (id, signal) =>
        new Promise<string | null>((resolve) => {
          if (id === "ws-1") {
            setTimeout(() => resolve("from-default"), 25);
            return;
          }
          if (id === "ws-2") {
            setTimeout(() => resolve("from-secondary"), 5);
            return;
          }

          signal.addEventListener("abort", () => {
            ws3Aborted = true;
            resolve(null);
          });
        }),
    });

    expect(match).toEqual({ workspace: ws1, data: "from-default" });
    expect(ws3Aborted).toBe(true);
  });

  it("resolves immediately on a winning match without waiting for un-abortable sibling probes", async () => {
    const ws1 = workspace("ws-1", { is_default: true });
    const ws2 = workspace("ws-2");
    let ws2Aborted = false;

    const match = await findResourceWorkspace({
      workspaces: [ws1, ws2],
      probe: (id, signal) =>
        new Promise<string | null>((resolve) => {
          if (id === "ws-1") {
            setTimeout(() => resolve("found"), 5);
            return;
          }

          // Intentionally never resolves even after abort (e.g. un-abortable token fetch).
          signal.addEventListener("abort", () => {
            ws2Aborted = true;
          });
        }),
    });

    expect(match).toEqual({ workspace: ws1, data: "found" });
    expect(ws2Aborted).toBe(true);
  });

  it("bounds probe concurrency", async () => {
    const list = Array.from({ length: 8 }, (_, index) =>
      workspace(`ws-${index}`),
    );
    let active = 0;
    let peak = 0;

    const match = await findResourceWorkspace({
      workspaces: list,
      concurrency: 2,
      probe: async (id) => {
        active += 1;
        peak = Math.max(peak, active);
        await new Promise((resolve) => setTimeout(resolve, 5));
        active -= 1;

        return id === "ws-7" ? "hit" : null;
      },
    });

    expect(peak).toBeLessThanOrEqual(2);
    expect(match?.workspace.id).toBe("ws-7");
  });

  it("returns null when no workspace matches or when aborted externally", async () => {
    const ws1 = workspace("ws-1");
    const ws2 = workspace("ws-2");

    expect(
      await findResourceWorkspace({
        workspaces: [ws1, ws2],
        probe: async () => null,
      }),
    ).toBeNull();

    const controller = new AbortController();
    let probeAborted = false;

    const pending = findResourceWorkspace({
      workspaces: [ws1],
      signal: controller.signal,
      probe: (_, signal) =>
        new Promise<string | null>((resolve) => {
          signal.addEventListener("abort", () => {
            probeAborted = true;
            resolve("late-result");
          });
        }),
    });

    controller.abort();

    expect(await pending).toBeNull();
    expect(probeAborted).toBe(true);
  });
});

describe("retryWorkspaceResolution", () => {
  const settled = {
    attemptKey: "run:x",
    initialWorkspaceId: "a",
    settled: true,
  };

  it("restarts a settled search from the current workspace", () => {
    expect(retryWorkspaceResolution(settled, "run:x", "b")).toEqual({
      attemptKey: "run:x",
      initialWorkspaceId: "b",
      settled: false,
    });
  });

  it("restarts a search cut short by a switch to another workspace", () => {
    const cut = { ...settled, settled: false };
    expect(retryWorkspaceResolution(cut, "run:x", "c")).toEqual({
      attemptKey: "run:x",
      initialWorkspaceId: "c",
      settled: false,
    });
  });

  it("leaves a running search, another attempt or no workspace alone", () => {
    const running = { ...settled, settled: false };
    expect(retryWorkspaceResolution(running, "run:x", "a")).toBe(running);
    expect(retryWorkspaceResolution(settled, "run:y", "b")).toBe(settled);
    expect(retryWorkspaceResolution(settled, "run:x", "")).toBe(settled);
  });
});
