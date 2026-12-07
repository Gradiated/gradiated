import { describe, expect, it, vi } from "vitest";

import { MAX_MCP_REQUEST_BYTES } from "../src/request-limits.js";
import trainingCatalog from "../src/tools/grad-tools.generated.json" with { type: "json" };
import { trainingCurve } from "../src/training-curve.js";
import {
  apiKey,
  callTool,
  calls,
  echoed,
  oauthToken,
  rpc,
  testApp,
  workspaceId,
} from "./support/app.js";

describe("shared Grad training tools", () => {
  it("advertises shared arguments and serves the chart as an MCP Apps resource", async () => {
    const { app } = testApp();
    const { result } = await (await rpc(app, "tools/list")).json();
    const advertised = result.tools.filter(({ name }: { name: string }) =>
      name.startsWith("grad_"),
    );
    expect(advertised.map(({ name }: { name: string }) => name)).toEqual(
      trainingCatalog.tools.map(({ name }) => name),
    );
    for (const [index, original] of trainingCatalog.tools.entries()) {
      const hosted = advertised[index];
      expect(hosted.description).toContain("limited to 1 MiB");
      const expected = structuredClone(original.inputSchema) as {
        properties: Record<string, unknown>;
      };
      const actual = structuredClone(hosted.inputSchema);
      if (original.name === "grad_datasets_push") {
        expect(actual.properties.records.maxItems).toBe(1_000);
        expect(actual.properties.records.description).toContain(
          "smaller batches",
        );
        actual.properties.records = expected.properties.records;
      }
      if (
        original.name === "grad_runs_plan" ||
        original.name === "grad_runs_create"
      ) {
        expect(actual.properties.recipe.properties.context_text.maxLength).toBe(
          128_000,
        );
        const recipe = expected.properties
          .recipe as typeof actual.properties.recipe;
        actual.properties.recipe.properties.context_text =
          recipe.properties.context_text;
      }
      expect(actual).toEqual(expected);
    }
    const metrics = advertised.find(
      ({ name }: { name: string }) => name === "grad_runs_metrics",
    );
    expect(metrics._meta.ui.resourceUri).toBe(trainingCurve.uri);

    const list = await (await rpc(app, "resources/list")).json();
    expect(list.result.resources).toEqual([trainingCurve]);
    const read = await (
      await rpc(app, "resources/read", { uri: trainingCurve.uri })
    ).json();
    const [resource] = read.result.contents;
    expect(resource.mimeType).toBe("text/html;profile=mcp-app");
    expect(resource._meta.ui.csp).toEqual({});
    expect(resource.text).toContain("ui/notifications/tool-result");
    expect(resource.text).toContain("Evaluation loss");
  });

  it("accepts a bounded inline batch and rejects oversized training fields", async () => {
    const { app, fetchApi } = testApp({
      api: (url) =>
        url.host === "training.internal"
          ? Response.json({ accepted: true })
          : undefined,
    });
    const batch = Array.from({ length: 1_000 }, () => ({ prompt: "demo" }));
    const good = await callTool(app, "grad_datasets_push", {
      name: "test",
      records: batch,
    });
    expect(good.structuredContent).toEqual({ accepted: true });
    const tooMany = await callTool(app, "grad_datasets_push", {
      name: "test",
      records: [...batch, { prompt: "extra" }],
    });
    expect(tooMany.isError).toBe(true);
    expect(tooMany.content[0].text).toContain("at most 1000 inline records");

    const largeRecipe = {
      name: "test",
      dataset: "test",
      recipe: { kind: "sft", context_text: "a".repeat(128_001) },
    };
    for (const name of ["grad_runs_plan", "grad_runs_create"]) {
      const result = await callTool(app, name, largeRecipe);
      expect(result.isError).toBe(true);
      expect(result.content[0].text).toContain(
        "recipe.context_text is limited to 128000",
      );
    }
    expect(calls(fetchApi, "/v1/datasets/test/records")).toHaveLength(1);
    expect(calls(fetchApi, "/v1/runs/plan")).toHaveLength(0);
    expect(calls(fetchApi, "/v1/runs")).toHaveLength(0);
  });

  it("explains the aggregate byte limit when the record count is within the schema", async () => {
    const { app, fetchApi } = testApp();
    const response = await rpc(app, "tools/call", {
      name: "grad_datasets_push",
      arguments: {
        name: "test",
        records: [{ prompt: "é".repeat(MAX_MCP_REQUEST_BYTES / 2) }],
      },
    });
    expect(response.status).toBe(413);
    expect(await response.json()).toMatchObject({
      error: { message: expect.stringContaining("1 MiB") },
    });
    expect(fetchApi).not.toHaveBeenCalled();
  });

  it("uses the caller's workspace key, sends the same filters and supports pagination", async () => {
    const page = {
      available: true,
      data: [{ id: "e1", fold: "report" }],
      next_cursor: "next",
      total: 26,
    };
    const { app, fetchApi } = testApp({
      api: (url) =>
        url.host === "training.internal" ? Response.json(page) : undefined,
    });
    const args = {
      id: "run_123",
      fold: "report",
      q: "a b",
      filter: "disagree",
    };
    const result = await callTool(app, "grad_runs_examples", args);
    expect(result.structuredContent).toEqual(page);
    expect(echoed(result)).toEqual(page);

    const [input, init] = calls(fetchApi, "/v1/runs/run_123/examples")[0]!;
    const url = new URL(String(input));
    expect(url.host).toBe("training.internal");
    expect(Object.fromEntries(url.searchParams)).toEqual({
      fold: "report",
      q: "a b",
      filter: "disagree",
      limit: "10",
    });
    expect(new Headers(init?.headers).get("authorization")).toBe(
      `Bearer ${apiKey}`,
    );
    expect(init?.redirect).toBe("error");

    await callTool(app, "grad_runs_examples", {
      ...args,
      limit: 3,
      cursor: "next",
    });
    const [next] = calls(fetchApi, "/v1/runs/run_123/examples")[1]!;
    expect(new URL(String(next)).searchParams.get("limit")).toBe("3");
    expect(new URL(String(next)).searchParams.get("cursor")).toBe("next");
  });

  it("leaves transport headroom for the longest trainer operation poll", async () => {
    const { app, fetchApi } = testApp();
    const timeout = vi.spyOn(AbortSignal, "timeout");
    try {
      const result = await callTool(app, "grad_trainers_operations", {
        id: "trn_123",
        wait: 30,
      });
      expect(result.isError).toBeUndefined();
      const [input] = calls(fetchApi, "/v1/trainers/trn_123/ops")[0]!;
      expect(new URL(String(input)).searchParams.get("wait")).toBe("30");
      expect(timeout.mock.lastCall?.[0]).toBeGreaterThan(35_000);
    } finally {
      timeout.mockRestore();
    }
  });

  it("forwards the write body and key and rejects OAuth or invalid paths before training", async () => {
    const { app, fetchApi } = testApp();
    const result = await callTool(app, "grad_runs_resume", {
      id: "run_123",
      max_cost_usd: 2,
      idempotency_key: "resume-123",
    });
    expect(result.isError).toBeUndefined();
    const [, init] = calls(fetchApi, "/v1/runs/run_123/resume")[0]!;
    expect(init?.method).toBe("POST");
    expect(JSON.parse(String(init?.body))).toEqual({ max_cost_usd: 2 });
    expect(new Headers(init?.headers).get("idempotency-key")).toBe(
      "resume-123",
    );

    const oauth = await callTool(
      app,
      "grad_runs_get",
      { id: "run_123" },
      oauthToken,
    );
    expect(oauth.isError).toBe(true);
    expect(oauth.content[0].text).toContain("workspace API key");
    const path = await callTool(app, "grad_runs_get", { id: ".." });
    expect(path.isError).toBe(true);
    const workspace = await callTool(app, "grad_runs_get", {
      id: "run_123",
      workspace_id: workspaceId,
    });
    expect(workspace.isError).toBe(true);
    expect(
      fetchApi.mock.calls.filter(
        ([url]) => new URL(String(url)).host === "training.internal",
      ),
    ).toHaveLength(1);
  });
});
