import { delay, http, HttpResponse } from "msw";

import { defaultIntegrationName, providerSpec } from "@/lib/grad/integrations";
import type { Artifact, Integration, Run, RunEvent } from "@/lib/grad/types";
import {
  artifact,
  baseModels,
  checkpoints,
  datasets,
  evalFailures,
  evals,
  imports,
  integrations,
  plan,
  readyTrainer,
  records,
  runEvents,
  runs,
  sftArtifact,
  sources,
  trainerHistoryOps,
  trainerOps,
  trainers,
  trainerSnapshots,
  usageSummary,
} from "@/stories/grad-fixtures";
import { handlers } from "@/stories/handlers";
import { examplesPage } from "@/stories/run-report-fixtures";

const API = "/grad-api/v1";
// The main API owns integrations; grad only tests them.
const INTEGRATIONS = "/api/v1/workspaces/:workspaceId/integrations";

const noUsage: Integration["usedBy"] = {
  count: 0,
  sources: [],
  imports: [],
  runs: [],
};

// Digits do not follow one rule on the wire (`recall_at_10` but `quality_drop_ci95`).
const WIRE_NAMES: Record<string, string> = {
  costPer1kTasksUsd: "cost_per_1k_tasks_usd",
  recallAt1: "recall_at_1",
  recallAt5: "recall_at_5",
  recallAt10: "recall_at_10",
};

const snake = (key: string) =>
  WIRE_NAMES[key] ??
  key.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`);

// Fixtures use the SDK's camelCase types; the API speaks snake_case. Fixture
// map keys (scores, metrics) are already lowercase, so converting them is a no-op.
export const toWire = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(toWire);
  if (typeof value !== "object" || value === null) return value;

  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => [snake(key), toWire(item)]),
  );
};

const json = (value: unknown, init?: ResponseInit) =>
  HttpResponse.json(toWire(value) as Record<string, unknown>, init);

const page = <T>(data: readonly T[]) => json({ data, nextCursor: null });

const problem = (status: number, code: string, detail: string) =>
  HttpResponse.json(
    { type: "about:blank", title: code, status, code, detail },
    { status, headers: { "Content-Type": "application/problem+json" } },
  );

const sseFrame = (event: RunEvent) =>
  `id: ${event.seq}\nevent: ${event.type}\ndata: ${JSON.stringify(toWire(event))}\n\n`;

const eventStream = (
  events: readonly RunEvent[],
  after: number,
  finished: boolean,
) => {
  const encoder = new TextEncoder();
  const pending = events.filter(
    (event) => event.type === "completed" || event.seq > after,
  );

  return new HttpResponse(
    new ReadableStream({
      start(controller) {
        for (const event of pending)
          controller.enqueue(encoder.encode(sseFrame(event)));
        if (finished) controller.close();
      },
    }),
    { headers: { "Content-Type": "text/event-stream" } },
  );
};

export interface GradStoryOptions {
  runs?: readonly Run[];
  trainers?: typeof trainers;
  datasets?: typeof datasets;
  imports?: typeof imports;
  evals?: typeof evals;
  deploy?: "unavailable" | "published";
  planError?: boolean;
  loading?: boolean;
  integrations?: readonly Integration[];
  /** More artifacts `GET /v1/artifacts/{id}` finds by id (else the default artifact). */
  artifacts?: readonly Artifact[];
  /** The grad server predates `GET /v1/runs/{id}/examples` (it answers 404 route_not_found). */
  noExamplesEndpoint?: boolean;
  /** Held-out examples per run id (`GET /v1/runs/{id}/examples`); null: none recorded. */
  examples?: Readonly<
    Record<string, readonly Record<string, unknown>[] | null>
  >;
}

export const gradHandlers = ({
  runs: runRows = runs,
  trainers: trainerRows = trainers,
  datasets: datasetRows = datasets,
  imports: importRows = imports,
  evals: evalRows = evals,
  deploy = "unavailable",
  planError = false,
  loading = false,
  integrations: integrationRows = integrations,
  examples = {},
  artifacts: artifactRows = [],
  noExamplesEndpoint = false,
}: GradStoryOptions = {}) => {
  const findRun = (id: unknown) => runRows.find((run) => run.id === id);
  const findArtifact = (id: unknown) =>
    [...artifactRows, sftArtifact].find((a) => a.id === id) ?? artifact;

  return [
    http.post("/api/v1/workspaces/:workspaceId/training-tokens", () =>
      HttpResponse.json({
        token: "storybook-training-token",
        expires_at: "2030-01-01T00:00:00Z",
      }),
    ),
    http.post("/api/v1/workspaces/:workspaceId/tasks/:task/versions", () =>
      deploy === "published"
        ? HttpResponse.json(
            {
              id: "00000000-0000-4000-8000-0000000000aa",
              name: artifact.version,
              qualification: { outcome: "pending" },
            },
            { status: 201 },
          )
        : HttpResponse.json(
            { code: "not_implemented", detail: "Not implemented" },
            { status: 501 },
          ),
    ),
    http.get(`${API}/runs`, async () => {
      if (loading) await delay("infinite");

      return page(runRows);
    }),
    http.get(`${API}/runs/:id`, ({ params }) => {
      const run = findRun(params.id);

      return run ? json(run) : problem(404, "not_found", "Run not found");
    }),
    http.get(`${API}/runs/:id/events`, ({ params, request }) => {
      const run = findRun(params.id);
      const events = runEvents[String(params.id)] ?? [];
      const after = Number(request.headers.get("Last-Event-ID") ?? 0);

      if (!run) return problem(404, "not_found", "Run not found");
      if (request.headers.get("Accept") === "text/event-stream")
        return eventStream(events, after, events.at(-1)?.type === "completed");

      return json({
        runId: run.id,
        status: run.status,
        data: events,
        nextCursor: null,
        tailCursor: String(events.length),
      });
    }),
    http.get(`${API}/runs/:id/examples`, ({ params, request }) => {
      if (noExamplesEndpoint)
        return problem(
          404,
          "route_not_found",
          `No route for GET /v1/runs/${String(params.id)}/examples`,
        );
      const run = findRun(params.id);
      if (!run) return problem(404, "not_found", "Run not found");
      // Story reports are grad's wire shape (snake_case), cast to EvalReport.
      const report = run.evalReport as unknown as Record<
        string,
        unknown
      > | null;
      const reported = report?.fallbackModel ?? report?.fallback_model;
      const fallback = typeof reported === "string" ? reported : null;

      return json(
        examplesPage(
          run.id,
          (examples[run.id] as Record<string, unknown>[] | null | undefined) ??
            null,
          new URL(request.url),
          fallback,
        ),
      );
    }),
    http.get(`${API}/runs/:id/checkpoints`, ({ params }) => {
      const run = findRun(params.id);

      return page(run ? checkpoints(run) : []);
    }),
    http.post(`${API}/runs/:id/cancel`, ({ params }) => {
      const run = findRun(params.id);

      return run
        ? json({ ...run, status: "cancelled" })
        : problem(404, "not_found", "Run not found");
    }),
    http.post(`${API}/runs/:id/resume`, ({ params }) => {
      const run = findRun(params.id);

      return run
        ? json({ ...run, status: "queued", phase: "queued" })
        : problem(404, "not_found", "Run not found");
    }),
    http.post(`${API}/runs/plan`, () =>
      planError
        ? problem(
            422,
            "model_exceeds_gpu_memory",
            "qwen3-32b needs about 96 GB of GPU memory for sft at the recipe defaults; v0 trains on one 80 GB GPU.",
          )
        : json(plan),
    ),
    http.post(`${API}/runs`, () => json(runRows[0])),
    http.get(`${API}/artifacts`, async () => {
      if (loading) await delay("infinite");

      return page([artifact]);
    }),
    http.get(`${API}/artifacts/:id/download-url`, ({ params }) => {
      const found = findArtifact(params.id);

      return json({
        url: "https://storage.example.com/artifact.grad.tar.gz",
        expiresAt: "2030-01-01T00:00:00Z",
        sha256: found.sha256,
        sizeBytes: found.sizeBytes,
        filename: `${found.name}-${found.version}.grad.tar.gz`,
      });
    }),
    http.get(`${API}/artifacts/:id`, ({ params }) =>
      json(findArtifact(params.id)),
    ),
    http.get(`${API}/trainers`, async () => {
      if (loading) await delay("infinite");

      return page(trainerRows);
    }),
    http.get(`${API}/trainers/:id`, ({ params }) => {
      const found = trainerRows.find((trainer) => trainer.id === params.id);

      return found
        ? json(found)
        : problem(404, "not_found", "Trainer not found");
    }),
    http.post(`${API}/trainers`, () =>
      json({ ...readyTrainer, mode: "sample", status: "ready" }),
    ),
    http.post(`${API}/trainers/:id/close`, ({ params }) => {
      const found = trainerRows.find((trainer) => trainer.id === params.id);

      return found
        ? json({ ...found, status: "closed", closing: true })
        : problem(404, "not_found", "Trainer not found");
    }),
    http.get(`${API}/trainers/:id/snapshots`, () =>
      json({ data: trainerSnapshots }),
    ),
    http.delete(`${API}/trainers/:id/snapshots/:seq`, ({ params }) =>
      json({
        ...trainerSnapshots[0],
        seq: Number(params.seq),
        status: "released",
      }),
    ),
    http.get(`${API}/trainers/:id/ops`, () =>
      page([...trainerOps, ...trainerHistoryOps]),
    ),
    http.get(`${API}/trainers/:id/ops/:opId`, ({ params }) => {
      const found = [...trainerOps, ...trainerHistoryOps].find(
        (op) => op.id === params.opId,
      );

      return found ? json(found) : problem(404, "not_found", "Op not found");
    }),
    http.get(`${API}/checkpoints/:id`, ({ params }) =>
      json({
        id: String(params.id),
        workspaceId: "00000000-0000-4000-8000-000000000002",
        runId: null,
        trainerId: readyTrainer.id,
        attempt: 1,
        step: 48,
        evalScore: null,
        format: "peft_lora",
        sha256: "9f2c".padEnd(64, "0"),
        sizeBytes: 167_772_160,
        metadata: { tag: "eval-best" },
        best: false,
        final: false,
        expiresAt: "2026-11-27T10:45:00Z",
        createdAt: "2026-11-26T10:45:00Z",
      }),
    ),
    http.post(`${API}/checkpoints/:id/promote`, async ({ request }) => {
      const body = (await request.json().catch(() => ({}))) as {
        name?: string;
      };
      const name = body.name ?? artifact.name;

      return json({
        ...artifact,
        id: `${name}@2026-12-02-1`,
        name,
        version: "2026-12-02-1",
      });
    }),
    http.patch(`${API}/checkpoints/:id`, ({ params }) =>
      json({
        id: String(params.id),
        workspaceId: "00000000-0000-4000-8000-000000000002",
        runId: null,
        trainerId: readyTrainer.id,
        attempt: 1,
        step: 48,
        evalScore: null,
        format: "peft_lora",
        sha256: "9f2c".padEnd(64, "0"),
        sizeBytes: 167_772_160,
        metadata: {},
        best: false,
        final: false,
        expiresAt: null,
        createdAt: "2026-11-26T10:45:00Z",
      }),
    ),
    http.post(`${API}/media`, () =>
      json({
        id: "med_0123456789abcdef01234567",
        kind: "image",
        mime: "image/png",
        sizeBytes: 128,
        sha256: "a".repeat(64),
        createdAt: "2026-11-26T11:00:00Z",
      }),
    ),
    http.get("/api/v1/organizations/:organizationId/github-installations", () =>
      HttpResponse.json({
        status: "installed",
        installations: [
          {
            id: 4201,
            account: "acme",
            account_type: "Organization",
            manage_url:
              "https://github.com/organizations/acme/settings/installations/4201",
            repository_selection: "selected",
            repository_count: 3,
            repositories: ["acme/trainer", "acme/eval-harness", "acme/data"],
          },
        ],
      }),
    ),
    http.get("/api/v1/organizations/:organizationId/engineer-onboarding", () =>
      HttpResponse.json({
        nda: null,
        slack: {
          channel_id: "C0STORYBOOK",
          channel_name: "ext-acme-gradiated",
          status: "pending",
          invited_email: "alex@acme.com",
          invited_at: "2026-11-26T10:00:00.000Z",
        },
        github_installations: [
          { id: 4201, account: "acme", repository_selection: "selected" },
        ],
        contact_channel: "slack",
        submitted_at: "2026-11-26T10:30:00.000Z",
      }),
    ),
    http.get(INTEGRATIONS, () => page(integrationRows)),
    http.post(INTEGRATIONS, async ({ request }) => {
      const body = (await request.json().catch(() => ({}))) as {
        provider?: Integration["provider"];
        name?: string;
        host?: string;
      };
      const provider = body.provider ?? "langfuse";
      return json({
        id: "int_0000000000000000000000ff",
        workspaceId: "00000000-0000-4000-8000-000000000002",
        name: body.name ?? defaultIntegrationName(provider, integrationRows),
        provider,
        host: body.host ?? providerSpec(provider).defaultHost ?? "",
        status: "pending",
        lastError: null,
        lastCheckedAt: null,
        usedBy: noUsage,
        createdAt: "2026-11-26T12:00:00Z",
        updatedAt: "2026-11-26T12:00:00Z",
      });
    }),
    http.post(`${API}/integrations/:name/test`, ({ params }) => {
      const name = String(params.name);
      const found = integrationRows.find((i) => i.name === name);
      return json({
        ...(found ?? { ...integrations[0]!, name, usedBy: noUsage }),
        status: "active",
        lastError: null,
        lastCheckedAt: "2026-11-26T12:00:05Z",
      });
    }),
    http.patch(`${INTEGRATIONS}/:name`, async ({ params, request }) => {
      const found = integrationRows.find((i) => i.name === params.name);
      const body = (await request.json().catch(() => ({}))) as {
        host?: string;
        credentials?: Record<string, string>;
      };
      // New credentials must name the host they are for, as the main API requires.
      if (Object.keys(body.credentials ?? {}).length > 0 && !body.host)
        return problem(
          422,
          "integration_host_required",
          "Send the integration's host with its new credentials.",
        );
      return found
        ? json({ ...found, updatedAt: "2026-11-26T12:00:00Z" })
        : problem(404, "not_found", "Integration not found");
    }),
    http.delete(`${INTEGRATIONS}/:name`, ({ params }) => {
      const found = integrationRows.find((i) => i.name === params.name);
      return found && found.usedBy.count > 0
        ? HttpResponse.json(
            {
              type: "about:blank",
              status: 409,
              code: "integration_in_use",
              detail: `Integration '${found.name}' is in use.`,
              used_by: toWire(found.usedBy),
            },
            { status: 409 },
          )
        : new HttpResponse(null, { status: 204 });
    }),
    http.get(`${API}/base-models`, () => json({ data: baseModels })),
    http.get(`${API}/datasets`, async () => {
      if (loading) await delay("infinite");

      return page(datasetRows);
    }),
    http.get(`${API}/datasets/:name`, ({ params }) => {
      const dataset = datasetRows.find((row) => row.name === params.name);

      return dataset
        ? json(dataset)
        : problem(404, "dataset_not_found", "Dataset not found");
    }),
    http.get(`${API}/datasets/:name/records`, ({ params, request }) => {
      const version = Number(
        new URL(request.url).searchParams.get("version") ?? 3,
      );

      return json({
        dataset: params.name,
        version,
        total: version === 3 ? 12_480 : 9_000,
        data: version === 3 ? records : records.slice(0, 4),
        nextCursor: null,
      });
    }),
    http.get(`${API}/datasets/:name/versions`, ({ params }) => {
      const dataset = datasetRows.find((row) => row.name === params.name);
      if (!dataset)
        return problem(404, "dataset_not_found", "Dataset not found");

      // Only jobs that published a version make a history row.
      const history = importRows.filter(
        (job) =>
          job.dataset === dataset.name &&
          typeof job.datasetVersion === "number",
      );

      return page(
        history.map((job) => ({
          version: job.datasetVersion,
          state: "ready",
          createdAt: job.createdAt,
          readyAt: job.updatedAt,
          recordCount: history
            .filter(
              (entry) =>
                (entry.datasetVersion ?? 0) <= (job.datasetVersion ?? 0),
            )
            .reduce(
              (count, entry) =>
                count + (entry.sync?.new_rows ?? entry.importedCount),
              0,
            ),
          recordCountExact: true,
          jobId: job.id,
          evalId: null,
          kind: job.sync ? "sync" : "import",
          provider: job.source.provider ?? null,
          counts: job.sync
            ? {
                newRows: job.sync.new_rows,
                updatedRows: job.sync.updated_rows,
              }
            : { writtenRows: job.importedCount },
        })),
      );
    }),
    http.get(`${API}/sources`, () => page(sources)),
    http.post(`${API}/sources/:id/sync`, ({ params }) => {
      const source = sources.find((row) => row.id === params.id) ?? sources[0]!;
      const now = new Date().toISOString();

      // A new sync: queued, with nothing imported or published yet.
      return json(
        {
          ...imports[0]!,
          id: "imp_story_sync",
          dataset: source.dataset,
          status: "queued",
          source: {
            kind: "source",
            sourceId: source.id,
            provider: source.provider.kind,
          },
          connector: "langfuse",
          importedCount: 0,
          droppedCount: 0,
          dropReasons: [],
          datasetVersion: null,
          error: null,
          sync: undefined,
          syncRequest: { disposition: "queued", retryAfterSeconds: null },
          createdAt: now,
          updatedAt: now,
        },
        { status: 202 },
      );
    }),
    http.post(`${API}/datasets/:name/sources`, ({ params }) =>
      json({ ...sources[0]!, id: "src_new", dataset: String(params.name) }),
    ),
    http.get(`${API}/imports`, ({ request }) => {
      const dataset = new URL(request.url).searchParams.get("dataset");

      return page(
        dataset
          ? importRows.filter((job) => job.dataset === dataset)
          : importRows,
      );
    }),
    http.post(`${API}/uploads`, () =>
      json({
        uploadId: "f00d".padEnd(64, "0"),
        method: "PUT",
        url: "/storybook-dataset-upload",
        headers: {
          "Content-Length": "1024",
          "x-amz-checksum-sha256": "storybook",
        },
        expiresAt: "2030-01-01T00:00:00Z",
      }),
    ),
    http.put(
      "/storybook-dataset-upload",
      () => new HttpResponse(null, { status: 200 }),
    ),
    http.post(`${API}/datasets`, () =>
      problem(409, "conflict", "Dataset exists"),
    ),
    http.post(`${API}/datasets/:name/imports`, () =>
      json({ ...imports[0], status: "queued" }),
    ),
    http.get(`${API}/evals`, async () => {
      if (loading) await delay("infinite");

      return page(evalRows);
    }),
    http.get(`${API}/evals/:id`, ({ params }) => {
      const evaluation = evalRows.find((row) => row.id === params.id);

      return evaluation
        ? json(evaluation)
        : problem(404, "not_found", "Eval not found");
    }),
    http.get(`${API}/evals/:id/failures`, ({ params, request }) => {
      const model = new URL(request.url).searchParams.get("model");

      return json({
        evalId: params.id,
        data: evalFailures.filter(
          (outcome) => !model || outcome.model === model,
        ),
        nextCursor: null,
      });
    }),
    http.get(`${API}/usage/summary`, ({ request }) =>
      HttpResponse.json(
        usageSummary(
          new URL(request.url).searchParams.get("group_by") ?? "day",
        ),
      ),
    ),
  ];
};

export const gradStoryHandlers = (options?: GradStoryOptions) => [
  ...gradHandlers(options),
  ...handlers,
];
