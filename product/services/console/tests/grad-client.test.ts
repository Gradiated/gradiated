import { afterEach, describe, expect, it, vi } from "vitest";

import {
  DeployUnavailableError,
  createGradSession,
  fetchTrainingToken,
  gradDatasetApi,
  publishArtifactVersion,
  tokenStaleTime,
  trainingTokenQuery,
} from "@/api/grad";
import { ApiError, api } from "@/api/client";
import { authorizedFetch } from "@/lib/grad/authorized-fetch";
import {
  GRAD_KEY,
  gradKeys,
  isGradKey,
  trainingAvailability,
} from "@/lib/grad/config";

const API = "https://api.gradiated.test";

interface Sent {
  url: string;
  authorization: string | null;
  lastEventId: string | null;
}

const fakeFetch = (respond: (url: string, attempt: number) => Response) => {
  const sent: Sent[] = [];
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const url = input instanceof Request ? input.url : String(input);
    const headers = new Headers(init?.headers);
    sent.push({
      url,
      authorization: headers.get("Authorization"),
      lastEventId: headers.get("Last-Event-ID"),
    });

    return respond(url, sent.length);
  };

  return { fetch, sent };
};

const tokens = () => {
  const calls: boolean[] = [];
  const token = async (renew: boolean) => {
    calls.push(renew);

    return renew ? "renewed-token" : "first-token";
  };

  return { token, calls };
};

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("authorizedFetch", () => {
  it("sends the training token to grad's API only", async () => {
    const { fetch, sent } = fakeFetch(() => new Response("{}"));
    const authed = authorizedFetch({
      apiOrigin: API,
      token: tokens().token,
      fetch,
    });

    await authed(`${API}/v1/runs`);
    await authed("https://bucket.s3.amazonaws.com/upload?X-Amz-Signature=abc", {
      method: "PUT",
    });

    expect(sent.map((request) => request.authorization)).toEqual([
      "Bearer first-token",
      null,
    ]);
  });

  it("renews the token once after a 401", async () => {
    const { fetch, sent } = fakeFetch(
      (_, attempt) => new Response("{}", { status: attempt === 1 ? 401 : 200 }),
    );
    const source = tokens();
    const authed = authorizedFetch({
      apiOrigin: API,
      token: source.token,
      fetch,
    });

    const response = await authed(`${API}/v1/runs`);

    expect(response.status).toBe(200);
    expect(source.calls).toEqual([false, true]);
    expect(sent.at(-1)?.authorization).toBe("Bearer renewed-token");
  });

  it("resends a request body after renewing the token", async () => {
    const bodies: string[] = [];
    const authorizations: (string | null)[] = [];
    const fetch: typeof globalThis.fetch = async (input, init) => {
      // Like the browser's fetch, sending reads (and so consumes) the body.
      const request = new Request(input, init);
      bodies.push(await request.text());
      authorizations.push(request.headers.get("Authorization"));

      return bodies.length === 1
        ? Response.json({}, { status: 401 })
        : Response.json(
            {
              id: "imp_1",
              status: "queued",
              sync_request: { disposition: "queued" },
            },
            { status: 202 },
          );
    };
    const session = createGradSession({
      baseURL: API,
      token: tokens().token,
      fetch,
    });

    const { data, response } = await gradDatasetApi(session).POST(
      "/v1/sources/{id}/sync",
      {
        params: {
          path: { id: "src_1" },
          header: { "Idempotency-Key": "key-1" },
        },
        body: { full: false },
      },
    );

    expect(response.status).toBe(202);
    expect(data?.id).toBe("imp_1");
    expect(bodies).toEqual(['{"full":false}', '{"full":false}']);
    expect(authorizations).toEqual([
      "Bearer first-token",
      "Bearer renewed-token",
    ]);
  });

  it("returns a second 401 instead of retrying forever", async () => {
    const { fetch, sent } = fakeFetch(
      () => new Response("{}", { status: 401 }),
    );
    const authed = authorizedFetch({
      apiOrigin: API,
      token: tokens().token,
      fetch,
    });

    expect((await authed(`${API}/v1/runs`)).status).toBe(401);
    expect(sent).toHaveLength(2);
  });

  it("turns a refused token into a 401 the SDK does not retry", async () => {
    const { fetch, sent } = fakeFetch(() => new Response("{}"));
    const authed = authorizedFetch({
      apiOrigin: API,
      token: async () => {
        throw new Error("Not a member of this workspace.");
      },
      fetch,
    });

    const response = await authed(`${API}/v1/runs`);

    expect(response.status).toBe(401);
    await expect(response.json()).resolves.toMatchObject({
      code: "training_token_unavailable",
      detail: "Not a member of this workspace.",
    });
    expect(sent).toHaveLength(0);
  });
});

describe("tokenStaleTime", () => {
  it("renews a minute before the token expires", () => {
    const now = Date.parse("2026-11-27T12:00:00Z");

    expect(tokenStaleTime("2026-11-27T12:05:00Z", now)).toBe(4 * 60_000);
    expect(tokenStaleTime("2026-11-27T12:00:30Z", now)).toBe(0);
  });
});

describe("createGradSession", () => {
  it("calls grad through the SDK with the JWT and decodes snake_case", async () => {
    const { fetch, sent } = fakeFetch(() =>
      Response.json({
        data: [{ id: "run_1", dataset_name: "support", cost_usd: 1.5 }],
        next_cursor: null,
      }),
    );
    const { grad } = createGradSession({
      baseURL: `${API}/grad`,
      token: tokens().token,
      fetch,
    });

    const page = await grad.api.listRuns({ limit: 5 });

    expect(sent[0]).toMatchObject({
      url: `${API}/grad/v1/runs?limit=5`,
      authorization: "Bearer first-token",
    });
    expect(page.data[0]).toMatchObject({
      id: "run_1",
      datasetName: "support",
      costUsd: 1.5,
    });
  });

  it("resumes run events after the last seen event", async () => {
    const frame = (seq: number, data: object) =>
      `id: ${seq}\nevent: ${"type" in data ? String(data.type) : ""}\ndata: ${JSON.stringify(data)}\n\n`;
    const body = [
      frame(42, {
        type: "warning",
        run_id: "run_1",
        seq: 42,
        attempt: 1,
        timestamp: "2026-11-27T12:00:00Z",
        step: 10,
        message: "slow",
      }),
      frame(42, {
        type: "completed",
        run_id: "run_1",
        seq: 42,
        attempt: 1,
        timestamp: "2026-11-27T12:00:01Z",
        status: "completed",
        run: { id: "run_1", status: "completed" },
      }),
    ].join("");
    const { fetch, sent } = fakeFetch(
      () =>
        new Response(body, {
          headers: { "Content-Type": "text/event-stream" },
        }),
    );
    const { grad } = createGradSession({
      baseURL: API,
      token: tokens().token,
      fetch,
    });
    const seen: string[] = [];

    for await (const event of grad.runs.events("run_1", {
      follow: true,
      headers: { "Last-Event-ID": "41" },
    })) {
      seen.push(event.type);
    }

    expect(sent[0]?.lastEventId).toBe("41");
    expect(seen).toEqual(["warning", "completed"]);
  });

  it("reads the usage summary through the SDK", async () => {
    const { fetch, sent } = fakeFetch(() =>
      Response.json({
        from: "2026-11-01T00:00:00Z",
        to: "2026-11-28T00:00:00Z",
        cost_usd: 12.5,
        tokens: 1000,
        records: 3,
        by_kind: [
          { kind: "training", cost_usd: 12.5, tokens: 1000, records: 3 },
        ],
        top_runs: [
          {
            id: "run_1",
            name: "support",
            kind: "training",
            cost_usd: 12.5,
            tokens: 1000,
          },
        ],
        top_evals: [],
        group_by: "model",
        groups: [{ key: "qwen3-8b", cost_usd: 12.5, tokens: 1000, records: 3 }],
      }),
    );
    const session = createGradSession({
      baseURL: API,
      token: tokens().token,
      fetch,
    });

    const summary = await session.grad.api.getUsageSummary({
      from: "2026-11-01",
      to: "2026-11-27",
      groupBy: "model",
    });

    expect(sent[0]?.url).toBe(
      `${API}/v1/usage/summary?from=2026-11-01&to=2026-11-27&group_by=model`,
    );
    expect(summary).toMatchObject({
      costUsd: 12.5,
      byKind: [{ kind: "training", costUsd: 12.5 }],
      topRuns: [{ id: "run_1", costUsd: 12.5 }],
      groups: [{ key: "qwen3-8b", costUsd: 12.5 }],
    });
  });

  it("raises the SDK's error for a failed usage summary", async () => {
    const { fetch } = fakeFetch(() =>
      Response.json(
        { code: "forbidden", detail: "Missing scope runs:read" },
        { status: 403 },
      ),
    );
    const session = createGradSession({
      baseURL: API,
      token: tokens().token,
      fetch,
    });

    await expect(
      session.grad.api.getUsageSummary({
        from: "2026-11-01",
        to: "2026-11-27",
        groupBy: "day",
      }),
    ).rejects.toMatchObject({ status: 403, code: "forbidden" });
  });

  it("gets a presigned download URL and never sends the token to storage", async () => {
    const { fetch, sent } = fakeFetch((url) =>
      url.startsWith(API)
        ? Response.json({
            url: "https://bucket.s3.amazonaws.com/artifacts/ws/abc?X-Amz-Signature=sig",
            expires_at: "2026-11-28T12:15:00Z",
            sha256: "a".repeat(64),
            size_bytes: 10,
            filename: "support@2026-11-26-1.grad.tar.gz",
          })
        : new Response("bundle"),
    );
    const session = createGradSession({
      baseURL: API,
      token: tokens().token,
      fetch,
    });

    const download = await session.grad.api.getArtifactDownloadUrl(
      "support@2026-11-26-1",
    );
    await session.fetch(download.url);

    expect(sent[0]?.url).toBe(
      `${API}/v1/artifacts/support%402026-11-26-1/download-url`,
    );
    expect(sent[0]?.authorization).toBe("Bearer first-token");
    expect(sent[1]?.authorization).toBeNull();
  });
});

describe("product API calls", () => {
  it("fetches a training token for the workspace", async () => {
    const fetch = vi.fn(async () =>
      Response.json({ token: "jwt", expires_at: "2026-11-27T12:05:00Z" }),
    );
    vi.stubGlobal("fetch", fetch);

    await expect(fetchTrainingToken("ws-1")).resolves.toEqual({
      token: "jwt",
      expires_at: "2026-11-27T12:05:00Z",
    });
    expect(fetch).toHaveBeenCalledWith(
      "/api/v1/workspaces/ws-1/training-tokens",
      { method: "POST", credentials: "include" },
    );
  });

  it("reports a refused token as an ApiError", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        Response.json({ detail: "Not a member" }, { status: 403 }),
      ),
    );

    await expect(fetchTrainingToken("ws-1")).rejects.toBeInstanceOf(ApiError);
  });

  it.each([405, 501])(
    "treats %i from publish as not available yet",
    async (status) => {
      vi.spyOn(api, "POST").mockResolvedValue({
        data: undefined,
        error: undefined,
        response: new Response(null, { status }),
      } as Awaited<ReturnType<typeof api.POST>>);

      await expect(
        publishArtifactVersion({
          workspaceId: "ws-1",
          model: "support",
          artifactId: "art_1",
          version: "2026-11-26-1",
          idempotencyKey: "key",
        }),
      ).rejects.toBeInstanceOf(DeployUnavailableError);
    },
  );

  it("shows a 404 from publish as the server's answer", async () => {
    const error = { code: "not_found", detail: "The artifact was not found." };
    vi.spyOn(api, "POST").mockResolvedValue({
      data: undefined,
      error,
      response: Response.json(error, { status: 404 }),
    } as Awaited<ReturnType<typeof api.POST>>);

    await expect(
      publishArtifactVersion({
        workspaceId: "ws-1",
        model: "support",
        artifactId: "support@2026-11-26-1",
        version: "2026-11-26-1",
        idempotencyKey: "key",
      }),
    ).rejects.toMatchObject({
      status: 404,
      message: "The artifact was not found.",
    });
  });

  it("publishes an artifact as a model version", async () => {
    const published = {
      id: "ver_1",
      name: "2026-11-26-1",
      status: "unavailable",
      qualification: { outcome: "pending" as const },
    };
    const post = vi.spyOn(api, "POST").mockResolvedValue({
      data: published,
      error: undefined,
      response: Response.json(published, { status: 201 }),
    } as Awaited<ReturnType<typeof api.POST>>);
    const controller = new AbortController();

    await expect(
      publishArtifactVersion({
        workspaceId: "ws-1",
        model: "support",
        artifactId: "support@2026-11-26-1",
        version: "2026-11-26-1",
        idempotencyKey: "key",
        signal: controller.signal,
      }),
    ).resolves.toMatchObject({
      id: "ver_1",
      name: "2026-11-26-1",
      qualification: { outcome: "pending" },
    });

    expect(post).toHaveBeenCalledWith(
      "/api/v1/workspaces/{workspace_id}/tasks/{task}/versions",
      {
        params: { path: { workspace_id: "ws-1", task: "support" } },
        body: {
          artifact: "support@2026-11-26-1",
          name: "2026-11-26-1",
        },
        headers: { "Idempotency-Key": "key" },
        signal: controller.signal,
      },
    );
  });

  it("surfaces publish refusals such as a taken model name", async () => {
    const error = {
      code: "model_name_taken",
      detail: "Another workspace owns this name.",
    };
    vi.spyOn(api, "POST").mockResolvedValue({
      data: undefined,
      error,
      response: Response.json(error, { status: 409 }),
    } as Awaited<ReturnType<typeof api.POST>>);

    await expect(
      publishArtifactVersion({
        workspaceId: "ws-1",
        model: "support",
        artifactId: "art_1",
        version: "v1",
        idempotencyKey: "key",
      }),
    ).rejects.toMatchObject({ status: 409, code: "model_name_taken" });
  });
});

describe("training availability", () => {
  it("follows grad's URL: no flag gates it", () => {
    expect(trainingAvailability(undefined)).toBe(false);
    expect(trainingAvailability("")).toBe(false);
    expect(trainingAvailability("https://api.gradiated.com")).toBe(true);
  });
});

describe("401s from grad", () => {
  it("never sign the member out of the console", () => {
    expect(isGradKey(gradKeys.runs("ws-1"))).toBe(true);
    expect(isGradKey(gradKeys.run("ws-1", "run_1"))).toBe(true);
    expect(isGradKey([...gradKeys.all("ws-1"), "usage"])).toBe(true);
    expect(isGradKey(GRAD_KEY)).toBe(true);
  });

  it("but a refused product session still does", () => {
    expect(isGradKey(trainingTokenQuery("ws-1").queryKey)).toBe(false);
    expect(isGradKey(["me"])).toBe(false);
    expect(isGradKey(undefined)).toBe(false);
  });
});
