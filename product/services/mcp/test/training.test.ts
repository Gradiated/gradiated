import { OAuthError } from "@gradiated/auth";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { Transport } from "@modelcontextprotocol/sdk/shared/transport.js";
import { describe, expect, it, vi } from "vitest";

import { MAX_MCP_REQUEST_BYTES } from "../src/request-limits.js";
import trainingCatalog from "../src/tools/grad-tools.generated.json" with { type: "json" };
import { trainingCurve } from "../src/training-curve.js";
import {
  apiKey,
  callTool,
  calls,
  delegatedTrainingToken,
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

  it("uses one OAuth connection for product, runs and charts", async () => {
    const exchangeTrainingToken = vi.fn(async () => delegatedTrainingToken);
    const runs = {
      data: [{ id: "run_123", name: "support" }],
      next_cursor: null,
    };
    const series = { run_id: "run_123", data: [{ step: 1, loss: 0.7 }] };
    const task = {
      name: "support",
      id: "0198ae70-0000-7000-8000-000000000001",
      base_model_id: null,
      comparison_model_id: null,
      production_version_id: null,
    };
    const { app, fetchApi } = testApp({
      exchangeTrainingToken,
      api: (url) => {
        if (url.pathname === "/v1/runs") return Response.json(runs);
        if (url.pathname === "/v1/runs/run_123/metrics")
          return Response.json(series);
        if (url.pathname.endsWith("/tasks/support")) return Response.json(task);
      },
    });

    const client = new Client({ name: "test", version: "1" });
    const transport = new StreamableHTTPClientTransport(
      new URL("https://mcp.gradiated.com/mcp"),
      {
        fetch: async (input, init) => app.request(String(input), init),
        requestInit: { headers: { Authorization: `Bearer ${oauthToken}` } },
      },
    );
    await client.connect(transport as Transport);
    try {
      const { tools } = await client.listTools();
      expect(
        tools.find(({ name }) => name === "grad_runs_metrics")?._meta?.ui,
      ).toEqual({ resourceUri: trainingCurve.uri });
      const product = await client.callTool({
        name: "get_task",
        arguments: { task_name: "support" },
      });
      expect(product.structuredContent).toEqual(task);
      expect(
        (await client.callTool({ name: "grad_runs_list" })).structuredContent,
      ).toEqual(runs);
      expect(
        (
          await client.callTool({
            name: "grad_runs_metrics",
            arguments: { id: "run_123" },
          })
        ).structuredContent,
      ).toEqual(series);
      expect(
        (await client.readResource({ uri: trainingCurve.uri })).contents[0]
          ?.mimeType,
      ).toBe(trainingCurve.mimeType);
    } finally {
      await client.close();
    }

    expect(exchangeTrainingToken.mock.calls).toEqual([
      [oauthToken],
      [oauthToken],
    ]);
    for (const path of ["/v1/runs", "/v1/runs/run_123/metrics"]) {
      const [, init] = calls(fetchApi, path)[0]!;
      expect(new Headers(init?.headers).get("authorization")).toBe(
        `Bearer ${delegatedTrainingToken}`,
      );
    }
    const [, productCall] = calls(
      fetchApi,
      `/api/v1/workspaces/${workspaceId}/tasks/support`,
    )[0]!;
    expect(new Headers(productCall?.headers).get("authorization")).toBe(
      `Bearer ${oauthToken}`,
    );
  });

  it("rejects a refused OAuth exchange before sending a training write", async () => {
    const { app, fetchApi } = testApp({
      exchangeTrainingToken: async () => {
        throw new OAuthError("invalid_grant", 400);
      },
    });
    const result = await callTool(
      app,
      "grad_runs_resume",
      { id: "run_123" },
      oauthToken,
    );
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain("verify your OAuth session");
    expect(calls(fetchApi, "/v1/runs/run_123/resume")).toHaveLength(0);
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

  it("forwards the write body and key and checks paths before training", async () => {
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
