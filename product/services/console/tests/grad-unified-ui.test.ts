import { QueryClient, QueryObserver } from "@tanstack/react-query";
import { createMemoryHistory } from "@tanstack/react-router";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.hoisted(() => {
  // The main API client captures fetch and its base URL when it is created:
  // give it an absolute base (Request rejects relative URLs in Node) and route
  // fetch through a swappable stub so tests can answer its requests.
  process.env.VITE_API_URL = "https://console.test";
  const realFetch = globalThis.fetch;
  Object.defineProperty(globalThis, "__apiFetch", {
    value: { impl: realFetch },
    writable: true,
    configurable: true,
  });
  globalThis.fetch = ((...args: Parameters<typeof fetch>) =>
    (
      globalThis as unknown as { __apiFetch: { impl: typeof fetch } }
    ).__apiFetch.impl(...args)) as typeof fetch;
  const loc = {
    origin: "https://console.test",
    href: "https://console.test/",
    pathname: "/",
    search: "",
    hash: "",
    host: "console.test",
    hostname: "console.test",
    protocol: "https:",
  };
  if (typeof globalThis.location === "undefined") {
    Object.defineProperty(globalThis, "location", {
      value: loc,
      configurable: true,
    });
  }
  if (typeof globalThis.window === "undefined") {
    Object.defineProperty(globalThis, "window", {
      value: {
        location: loc,
        document: { cookie: "" },
        addEventListener: () => {},
        removeEventListener: () => {},
      },
      configurable: true,
    });
  }
});

import {
  createIntegration,
  deleteIntegration,
  IntegrationInUseError,
  listIntegrations,
  updateIntegration,
} from "@/api/integrations";
import { sidebarNavGroups, TRAINING_ITEMS } from "@/components/app-sidebar";
import { ModelLabel, resolvedModelDisplayName } from "@/components/model-label";
import {
  formatTimestamp,
  formatTimestampTooltip,
  Timestamp,
} from "@/components/timestamp";
import {
  pushDatasetSnippet,
  startRunSnippet,
} from "@/components/training/cli-command-dialogs";
import { EvalReportCard } from "@/components/training/eval-report-card";
import { PlanSummary } from "@/components/training/plan-summary";
import { RecordInspectorPanel } from "@/components/training/records-preview";
import { sourceIdempotencyKey } from "@/components/training/add-source-dialog";
import { integrationUsage } from "@/components/training/integrations";
import { TrainerStatusBadge } from "@/components/training/status-badge";
import {
  TrainerOpsTable,
  TrainerSnapshotsCard,
} from "@/components/training/trainer-views";
import {
  fetchTrainerOpHistory,
  hasBusyTrainerInPages,
  hasLiveTrainerInPages,
  integrationsQuery,
  saveNewIntegration,
  testSaved,
  trainerActivityKey,
} from "@/hooks/use-grad";
import { ApiError } from "@/api/client";
import { httpStatus } from "@/lib/errors";
import { integrationsAvailability } from "@/lib/grad/config";
import { integrationSaveMessage } from "@/lib/grad/errors";
import { formatCronSchedule } from "@/lib/grad/format";
import { TRAINER_PAUSED_TOOLTIP } from "@/lib/grad/labels";
import { recordStats, recordToTraceView } from "@/lib/grad/records";
import {
  countHiddenSampleSessions,
  mergePaginatedUnifiedRuns,
  mergeUnifiedRuns,
  parseRunsSearch,
} from "@/lib/grad/runs-unified";
import {
  defaultIntegrationName,
  enteredCredentials,
  integrationFormError,
  providerSpec,
  SOURCE_PROVIDERS,
} from "@/lib/grad/integrations";
import {
  emptySourceForm,
  sampleRate,
  sourceFilters,
  sourceFormError,
} from "@/lib/grad/source-form";
import {
  adapterLabel,
  busyFraction,
  formatComputeMs,
  formatSecs,
  isBusyTrainer,
  isEndedTrainer,
  opOutcome,
  parseCustomTtl,
  trainerStatusNote,
  validateMetadataJson,
} from "@/lib/grad/trainers";
import type { EvalReport, PlanRunResponse, TrainerOp } from "@/lib/grad/types";
import {
  GithubRow,
  SlackRow,
} from "@/pages/settings/organization-integrations";
import { settingsNavGroups } from "@/pages/settings/settings-layout";
import {
  RunsFeedContent,
  RunsPartialFailureBanner,
} from "@/pages/training/runs-page";
import { IntegrationsSection } from "@/pages/settings/integrations-settings-page";
import { createConsoleRouter } from "@/router";
import {
  agenticTrajectoryRecord,
  completedRun,
  integrations,
  pausedTrainer,
  plan,
  preferencePairRecord,
  readyTrainer,
  runningRun,
  sampleTrainer,
  trainerOps,
  trainers,
  trainerSnapshots,
} from "@/stories/grad-fixtures";

describe("sidebar navigation, unified settings/usage, and redirects", () => {
  it("renames Research to Training and replaces /tasks with the 3 grad items when enabled", () => {
    expect(TRAINING_ITEMS.map((item) => [item.label, item.to])).toEqual([
      ["Datasets", "/training/datasets"],
      ["Runs", "/training/runs"],
      ["Artifacts", "/training/artifacts"],
    ]);

    const gradGroups = sidebarNavGroups(true);
    expect(gradGroups.map((g) => g.label)).toEqual(["Training", "Inference"]);
    expect(gradGroups[0]!.items.map((item) => item.to)).toEqual([
      "/training/datasets",
      "/training/runs",
      "/training/artifacts",
    ]);
    expect(gradGroups[0]!.items.some((item) => item.to === "/tasks")).toBe(
      false,
    );

    const legacyGroups = sidebarNavGroups(false);
    expect(legacyGroups.map((g) => g.label)).toEqual(["Training", "Inference"]);
    expect(legacyGroups[0]!.items.map((item) => item.to)).toEqual(["/tasks"]);

    const runsItem = TRAINING_ITEMS.find(
      (item) => item.to === "/training/runs",
    );
    expect(runsItem?.activeRoutes).toEqual([
      "/training/runs",
      "/training/trainers",
    ]);
  });

  it("lists Integrations in Settings nav only with the grad-integrations flag", () => {
    expect(settingsNavGroups(true)[0]!.links.map((l) => l.to)).toEqual([
      "/settings/workspace",
      "/settings/workspace/privacy",
      "/settings/workspace/integrations",
    ]);
    expect(settingsNavGroups(false)[0]!.links.map((l) => l.to)).toEqual([
      "/settings/workspace",
      "/settings/workspace/privacy",
    ]);
  });

  it("redirects /training/trainers, /training/settings, and /training/usage to unified routes", () => {
    const history = createMemoryHistory({
      initialEntries: ["/training/trainers"],
    });
    const router = createConsoleRouter(history);

    const readRedirect = (path: string) => {
      const route =
        router.routesByPath[path as keyof typeof router.routesByPath];
      expect(route).toBeDefined();
      let thrown: unknown;
      try {
        (route.options.beforeLoad as () => void)();
      } catch (err) {
        thrown = err;
      }
      return thrown;
    };

    expect(readRedirect("/training/trainers")).toMatchObject({
      options: { to: "/training/runs", search: { kind: "interactive" } },
    });
    expect(readRedirect("/training/settings")).toMatchObject({
      options: { to: "/settings/workspace/integrations" },
    });
    expect(readRedirect("/training/usage")).toMatchObject({
      options: { to: "/usage", search: { tab: "training" } },
    });
  });
});

describe("unified runs filtering, sorting, and Paused copy", () => {
  it("validates ?kind query param", () => {
    expect(parseRunsSearch({})).toEqual({});
    expect(parseRunsSearch({ kind: "managed" })).toEqual({ kind: "managed" });
    expect(parseRunsSearch({ kind: "interactive" })).toEqual({
      kind: "interactive",
    });
    expect(parseRunsSearch({ kind: "invalid" })).toEqual({});
  });

  it("merges managed and interactive runs chronologically and hides sample sessions by default", () => {
    const allDefault = mergeUnifiedRuns({
      runs: [completedRun, runningRun],
      trainers,
      kind: "all",
      showSamples: false,
    });

    expect(allDefault.some((item) => item.id === sampleTrainer.id)).toBe(false);
    expect(allDefault.some((item) => item.id === readyTrainer.id)).toBe(true);
    expect(allDefault.some((item) => item.id === pausedTrainer.id)).toBe(true);
    expect(allDefault.some((item) => item.id === runningRun.id)).toBe(true);

    // Chronological descending by createdAt
    for (let i = 1; i < allDefault.length; i += 1) {
      expect(Date.parse(allDefault[i - 1]!.createdAt)).toBeGreaterThanOrEqual(
        Date.parse(allDefault[i]!.createdAt),
      );
    }

    expect(countHiddenSampleSessions(trainers, "all", false)).toBe(1);
    expect(countHiddenSampleSessions(trainers, "all", true)).toBe(0);
    expect(countHiddenSampleSessions(trainers, "managed", false)).toBe(0);

    const allWithSamples = mergeUnifiedRuns({
      runs: [completedRun, runningRun],
      trainers,
      kind: "all",
      showSamples: true,
    });
    expect(allWithSamples.some((item) => item.id === sampleTrainer.id)).toBe(
      true,
    );

    const managedOnly = mergeUnifiedRuns({
      runs: [completedRun, runningRun],
      trainers,
      kind: "managed",
      showSamples: true,
    });
    expect(managedOnly.every((item) => item.kind === "managed")).toBe(true);

    const interactiveOnly = mergeUnifiedRuns({
      runs: [completedRun, runningRun],
      trainers,
      kind: "interactive",
      showSamples: false,
    });
    expect(interactiveOnly.map((item) => item.id)).toEqual([
      readyTrainer.id,
      pausedTrainer.id,
    ]);
  });

  it("renders Paused badge and tooltip for parked status without stale Parked copy", () => {
    const html = renderToStaticMarkup(
      createElement(TrainerStatusBadge, { status: "parked" }),
    );
    expect(html).toContain("Paused");
    expect(html).toContain(TRAINER_PAUSED_TOOLTIP);
    expect(html).not.toMatch(/\bParked\b/i);

    const note = trainerStatusNote(pausedTrainer);
    expect(note).toBe(TRAINER_PAUSED_TOOLTIP);
    expect(note).not.toMatch(/\bParked\b/i);
  });

  it("holds back older items from feed B behind unfetched newer items from feed A until feed A advances", () => {
    const runAt = (id: string, createdAt: string) => ({
      ...runningRun,
      id,
      createdAt,
    });
    const trainerAt = (id: string, createdAt: string) => ({
      ...readyTrainer,
      id,
      createdAt,
    });

    const page1Runs = [
      runAt("run_100", "2026-11-26T12:00:00Z"),
      runAt("run_090", "2026-11-26T11:00:00Z"),
      runAt("run_080", "2026-11-26T10:00:00Z"),
    ];
    const allTrainers = [
      trainerAt("trn_095", "2026-11-26T11:30:00Z"),
      trainerAt("trn_050", "2026-11-26T07:00:00Z"),
      trainerAt("trn_040", "2026-11-26T06:00:00Z"),
    ];

    // Feed A (runs) still has a next page; older trainers (050, 040) must be held back
    // behind the 10:00Z watermark so unfetched newer runs aren't skipped past them.
    const beforeAdvance = mergePaginatedUnifiedRuns({
      runs: page1Runs,
      trainers: allTrainers,
      kind: "all",
      showSamples: false,
      runsHasNextPage: true,
      trainersHasNextPage: false,
    });
    expect(beforeAdvance.items.map((item) => item.id)).toEqual([
      "run_100",
      "trn_095",
      "run_090",
      "run_080",
    ]);
    expect(beforeAdvance.heldBackCount).toBe(2);
    expect(beforeAdvance.advanceFeeds).toEqual({
      runs: true,
      trainers: false,
    });

    // After feed A fetches page 2 (07:30Z, 05:00Z) and completes, global ordering is exact.
    const afterAdvance = mergePaginatedUnifiedRuns({
      runs: [
        ...page1Runs,
        runAt("run_070", "2026-11-26T07:30:00Z"),
        runAt("run_030", "2026-11-26T05:00:00Z"),
      ],
      trainers: allTrainers,
      kind: "all",
      showSamples: false,
      runsHasNextPage: false,
      trainersHasNextPage: false,
    });
    expect(afterAdvance.items.map((item) => item.id)).toEqual([
      "run_100",
      "trn_095",
      "run_090",
      "run_080",
      "run_070",
      "trn_050",
      "trn_040",
      "run_030",
    ]);
    expect(afterAdvance.heldBackCount).toBe(0);
    expect(afterAdvance.watermarkMs).toBeNull();
  });

  it("advances only the feed sitting at the newest watermark when both feeds are paginated", () => {
    const runAt = (id: string, createdAt: string) => ({
      ...runningRun,
      id,
      createdAt,
    });
    const trainerAt = (id: string, createdAt: string) => ({
      ...readyTrainer,
      id,
      createdAt,
    });

    const merged = mergePaginatedUnifiedRuns({
      runs: [
        runAt("run_100", "2026-11-26T12:00:00Z"),
        runAt("run_080", "2026-11-26T10:00:00Z"),
      ],
      trainers: [
        trainerAt("trn_095", "2026-11-26T11:30:00Z"),
        trainerAt("trn_050", "2026-11-26T07:00:00Z"),
      ],
      kind: "all",
      showSamples: false,
      runsHasNextPage: true,
      trainersHasNextPage: true,
    });

    expect(merged.items.map((item) => item.id)).toEqual([
      "run_100",
      "trn_095",
      "run_080",
    ]);
    expect(merged.heldBackCount).toBe(1);
    expect(merged.advanceFeeds).toEqual({ runs: true, trainers: false });
  });

  it("surfaces partial feed failures instead of misleading empty state in All view", () => {
    const managedFailedEmpty = renderToStaticMarkup(
      createElement(RunsFeedContent, {
        kind: "all",
        items: [],
        loading: false,
        managedFailed: true,
        interactiveFailed: false,
        retrying: false,
        onRetryManaged: () => {},
        onRetryInteractive: () => {},
        hasMore: false,
        loadingMore: false,
        onLoadMore: () => {},
      }),
    );
    expect(managedFailedEmpty).toContain("managed runs");
    expect(managedFailedEmpty).not.toContain("No runs yet");

    const interactiveFailedEmpty = renderToStaticMarkup(
      createElement(RunsFeedContent, {
        kind: "all",
        items: [],
        loading: false,
        managedFailed: false,
        interactiveFailed: true,
        retrying: false,
        onRetryManaged: () => {},
        onRetryInteractive: () => {},
        hasMore: false,
        loadingMore: false,
        onLoadMore: () => {},
      }),
    );
    expect(interactiveFailedEmpty).toContain("interactive runs");
    expect(interactiveFailedEmpty).not.toContain("No runs yet");

    const partialBanner = renderToStaticMarkup(
      createElement(RunsPartialFailureBanner, {
        failedFeed: "managed",
        retrying: false,
        onRetry: () => {},
      }),
    );
    expect(partialBanner).toContain("Failed to load managed runs");
    expect(partialBanner).toContain("Showing interactive runs only");
    expect(partialBanner).toContain("Retry");
  });

  it("polls trainers whenever any loaded page contains a busy trainer", () => {
    expect(
      hasBusyTrainerInPages([
        { data: [pausedTrainer, sampleTrainer] },
        { data: [readyTrainer] },
      ]),
    ).toBe(true);
    expect(
      hasBusyTrainerInPages([
        { data: [pausedTrainer] },
        { data: [sampleTrainer] },
      ]),
    ).toBe(false);
    expect(hasBusyTrainerInPages(undefined)).toBe(false);
  });
});

describe("interactive run detail helpers and views", () => {
  it("computes trainer utilization, status helpers, TTL/metadata validation, and op outcomes", () => {
    expect(busyFraction(readyTrainer.utilization)).toBeCloseTo(
      (412.5 + 228) / 780,
    );
    expect(busyFraction({ trainS: 0, sampleS: 0, readyS: 0 })).toBeNull();
    expect(isBusyTrainer(readyTrainer)).toBe(true);
    expect(isBusyTrainer(pausedTrainer)).toBe(false);
    expect(isEndedTrainer(sampleTrainer)).toBe(true);
    expect(adapterLabel(readyTrainer)).toBe("LoRA r32 α64");
    expect(formatSecs(412.5)).toBe("6m 53s");
    expect(formatComputeMs(840)).toBe("840ms");

    expect(parseCustomTtl("300")).toEqual({ ok: true, seconds: 300 });
    expect(parseCustomTtl("100").ok).toBe(false);
    expect(validateMetadataJson('{"tag":"best"}').ok).toBe(true);
    expect(validateMetadataJson("[1,2]").ok).toBe(false);

    expect(opOutcome(trainerOps[0]!)).toContain(
      "checkpoint ckpt_0123456789abcdef01234567",
    );
    expect(opOutcome(trainerOps[1]!)).toContain("loss 0.412");

    const renderOp: TrainerOp = {
      ...trainerOps[0]!,
      type: "render",
      result: {
        type: "render",
        data: [
          {
            tokens: { dtype: "int32", b64: "" },
            weights: { dtype: "float32", b64: "" },
            truncated: false,
          },
        ],
      },
    };
    expect(opOutcome(renderOp)).toBe("1 rendered datum");
  });

  it("renders TrainerSnapshotsCard and TrainerOpsTable with actions", () => {
    const snapshotsHtml = renderToStaticMarkup(
      createElement(TrainerSnapshotsCard, {
        trainer: readyTrainer,
        snapshots: trainerSnapshots,
        onRelease: () => {},
      }),
    );
    expect(snapshotsHtml).toContain("@118");
    expect(snapshotsHtml).toContain("Release");

    const opsHtml = renderToStaticMarkup(
      createElement(TrainerOpsTable, {
        ops: trainerOps,
        loading: false,
      }),
    );
    expect(opsHtml).toContain("save_state");
    expect(opsHtml).not.toContain("Edit TTL");
    expect(opsHtml).toContain("forward_backward");
  });

  it("formats timestamps, cron schedules, model labels, trajectory viewer, and CLI snippets", () => {
    const now = new Date("2026-11-28T12:00:00Z");
    expect(formatTimestamp("2026-11-26T06:00:00Z", now)).toBe("Nov 26, 06:00");
    expect(formatTimestamp("2026-11-28T11:45:00Z", now)).toBe("15m ago");
    expect(formatTimestampTooltip("2026-11-26T06:00:00Z")).toContain(
      "2026-11-26T06:00:00.000Z",
    );
    const tsHtml = renderToStaticMarkup(
      createElement(Timestamp, { value: "2026-11-26T06:00:00Z", now }),
    );
    expect(tsHtml).toContain("Nov 26, 06:00");
    expect(tsHtml).toContain("2026-11-26T06:00:00.000Z");
    expect(tsHtml).not.toContain(">Nov 26, 06:00 UTC<");

    expect(formatCronSchedule("0 */6 * * *").label).toBe("Every 6 hours");
    expect(formatCronSchedule("*/30 * * * *").label).toBe("Every 30 min");
    expect(formatCronSchedule("0 0 * * *").label).toBe("Daily at 00:00");
    expect(formatCronSchedule("15 4 1,15 * *").label).toBe("15 4 1,15 * *");

    expect(resolvedModelDisplayName("qwen3-8b")).toBe("Qwen3 8B");
    expect(resolvedModelDisplayName("qwen3-1.7b")).toBe("Qwen3 1.7B");
    const modelHtml = renderToStaticMarkup(
      createElement(ModelLabel, { id: "qwen3-8b" }),
    );
    expect(modelHtml).toContain("/model-providers/qwen.svg");
    expect(modelHtml).toContain("Qwen3 8B");

    const agenticTrace = recordToTraceView(agenticTrajectoryRecord);
    expect(agenticTrace.kind).toBe("trace");
    expect(recordStats(agenticTrajectoryRecord)).toMatchObject({
      kind: "trace",
      toolCalls: 3,
      hasReasoning: true,
    });
    const traceHtml = renderToStaticMarkup(
      createElement(RecordInspectorPanel, { record: agenticTrajectoryRecord }),
    );
    expect(traceHtml).toContain("Lookup subscription");
    expect(traceHtml).toContain("Issue refund");
    expect(traceHtml).toContain("Thought");
    expect(traceHtml).toContain("Raw JSON");

    const prefHtml = renderToStaticMarkup(
      createElement(RecordInspectorPanel, { record: preferencePairRecord }),
    );
    expect(prefHtml).toContain("Chosen");
    expect(prefHtml).toContain("Rejected");

    expect(SOURCE_PROVIDERS.map((i) => [i.name, i.docsUrl])).toEqual([
      ["Langfuse", "https://gradiated.com/docs/training/integrations/langfuse"],
      ["PostHog", "https://gradiated.com/docs/training/integrations/posthog"],
      [
        "LangSmith",
        "https://gradiated.com/docs/training/integrations/langsmith",
      ],
      [
        "Braintrust",
        "https://gradiated.com/docs/training/integrations/braintrust",
      ],
      [
        "Arize Phoenix",
        "https://gradiated.com/docs/training/integrations/phoenix",
      ],
    ]);

    expect(pushDatasetSnippet("cli", "support-traces").code).toContain(
      "grad datasets push support-traces ./records.jsonl",
    );
    expect(
      startRunSnippet("cli", { dataset: "support-traces" }).code,
    ).toContain("grad runs create");
    expect(startRunSnippet("python-interactive").code).toContain(
      "client.trainers.create(",
    );
  });
});

describe("integrations settings and the add-source form", () => {
  it("renders integrations with status, usage, and an actions menu", () => {
    const html = renderToStaticMarkup(
      createElement(IntegrationsSection, {
        integrations,
        loading: false,
        error: null,
        forbidden: false,
        unavailable: false,
        onAdd: () => {},
        onTest: () => {},
        onRotate: () => {},
        onDelete: () => {},
      }),
    );
    expect(html).toContain("langfuse");
    expect(html).toContain("Connected");
    expect(html).toContain("Failing");
    // The failing reason is a tooltip, not inline text.
    expect(html).not.toContain("personal API key was revoked");
    expect(html).toContain("Not verified");
    expect(html).toContain("1 source");
    expect(html).not.toContain("(support-traces)");
    expect(html).toContain("Not used");
    expect(html).toContain('aria-label="Actions for langfuse"');
    // No secret names, allowed hosts, or PK:SK formats anywhere.
    expect(html).not.toMatch(/secret|allowed host|pk:sk/i);

    const forbiddenHtml = renderToStaticMarkup(
      createElement(IntegrationsSection, {
        integrations: [],
        loading: false,
        error: new Error("Forbidden"),
        forbidden: true,
        unavailable: false,
      }),
    );
    expect(forbiddenHtml).toContain("Ask a workspace admin");

    const unavailableHtml = renderToStaticMarkup(
      createElement(IntegrationsSection, {
        integrations: [],
        loading: false,
        error: new Error("Not implemented"),
        forbidden: false,
        unavailable: true,
      }),
    );
    expect(unavailableHtml).toContain("Integrations aren&#x27;t available yet");

    const emptyHtml = renderToStaticMarkup(
      createElement(IntegrationsSection, {
        integrations: [],
        loading: false,
        error: null,
        forbidden: false,
        unavailable: false,
        onAdd: () => {},
      }),
    );
    expect(emptyHtml).toContain("No integrations yet");
    expect(emptyHtml).toContain("Add integration");
  });

  it("summarizes usage across sources, imports, and runs", () => {
    const usedBy = {
      count: 5,
      sources: [
        { id: "src_a", dataset: "support" },
        { id: "src_b", dataset: "support" },
      ],
      imports: [{ id: "imp_c" }],
      runs: [{ id: "run_d", name: "nightly-sft" }],
    };
    expect(integrationUsage({ usedBy })).toBe(
      "2 sources, 1 running import, 1 run, 1 more",
    );
    expect(
      integrationUsage({
        usedBy: { count: 0, sources: [], imports: [], runs: [] },
      }),
    ).toBeNull();
  });

  it("validates the typed provider forms and sends only entered credentials", () => {
    const langfuse = providerSpec("langfuse");
    const mlflow = providerSpec("mlflow");
    const blank = { name: "", host: "", credentials: {} };

    expect(integrationFormError(langfuse, blank)).toBe(
      "Public key is required.",
    );
    expect(
      integrationFormError(langfuse, {
        ...blank,
        credentials: { publicKey: "pk", secretKey: "sk" },
      }),
    ).toBeNull();
    expect(
      integrationFormError(langfuse, {
        ...blank,
        name: "Langfuse Prod",
        credentials: { publicKey: "pk", secretKey: "sk" },
      }),
    ).toBe("Use lowercase letters, digits, dots, dashes and underscores.");
    expect(integrationFormError(mlflow, blank)).toBe(
      "Tracking URI is required for MLflow.",
    );
    expect(
      integrationFormError(mlflow, { ...blank, host: "mlflow.internal" }),
    ).toBe("Tracking URI must be a URL starting with https://");
    expect(
      integrationFormError(mlflow, {
        ...blank,
        host: "https://mlflow.internal",
      }),
    ).toBeNull();
    // Rotating sends only what was typed, but a new host needs every credential.
    expect(integrationFormError(mlflow, blank, true)).toBeNull();
    expect(
      integrationFormError(
        langfuse,
        { ...blank, credentials: { secretKey: "sk" } },
        true,
      ),
    ).toBeNull();
    expect(
      integrationFormError(
        langfuse,
        {
          ...blank,
          host: "https://langfuse.internal",
          credentials: { secretKey: "sk" },
        },
        true,
      ),
    ).toBe("A new host needs every credential again: enter the public key.");
    expect(integrationFormError(providerSpec("phoenix"), blank)).toBe(
      "Phoenix URL is required for Arize Phoenix.",
    );

    expect(
      enteredCredentials(langfuse, {
        ...blank,
        credentials: { publicKey: " pk ", secretKey: "" },
      }),
    ).toEqual({ publicKey: "pk" });

    expect(defaultIntegrationName("langfuse", [])).toBe("langfuse");
    expect(
      defaultIntegrationName("langfuse", [
        { name: "langfuse" },
        { name: "langfuse-2" },
      ]),
    ).toBe("langfuse-3");
  });

  it("builds source filters, schedule, and sampling from the form", () => {
    const form = {
      ...emptySourceForm(),
      tags: "prod, support ,",
      environment: " production ",
      hasFeedback: true,
      minScore: "0.5",
      samplePercent: "25",
    };
    expect(sourceFilters(form)).toEqual({
      tags: ["prod", "support"],
      environment: "production",
      has_feedback: true,
      min_score: 0.5,
    });
    expect(sourceFilters(emptySourceForm())).toEqual({});
    expect(sampleRate(form)).toBe(0.25);
    expect(sourceFormError("langfuse", form)).toBeNull();
    expect(sourceFormError("posthog", form)).toBe("Project ID is required.");
    expect(sourceFormError("posthog", { ...form, project: "abc" })).toBe(
      "The PostHog project ID is a number.",
    );
    expect(sourceFormError("braintrust", form)).toBe("Project is required.");
    expect(
      sourceFormError("langfuse", { ...form, samplePercent: "0" }),
    ).not.toBeNull();
  });

  it("talks to the main API for integrations through the generated client", async () => {
    const wire = (name: string) => ({
      id: `int_${name}`,
      workspace_id: "ws_1",
      name,
      provider: "langfuse",
      host: "https://cloud.langfuse.com",
      status: "untested",
      last_error: null,
      last_checked_at: null,
      used_by: { count: 0, sources: [], imports: [], runs: [] },
      created_at: "2026-12-02T12:00:00Z",
      updated_at: "2026-12-02T12:00:00Z",
    });
    const calls: Array<{ url: string; method: string; body?: unknown }> = [];
    const respond = (status: number, body?: unknown) =>
      new Response(body === undefined ? null : JSON.stringify(body), {
        status,
        headers: { "Content-Type": "application/json" },
      });
    const stub = globalThis as unknown as {
      __apiFetch: { impl: typeof fetch };
    };
    const real = stub.__apiFetch.impl;
    stub.__apiFetch.impl = async (input) => {
      const request = input as Request;
      const url = new URL(request.url);
      const method = request.method;
      const text = await request.text();
      calls.push({
        url: url.pathname + url.search,
        method,
        ...(text ? { body: JSON.parse(text) } : {}),
      });
      if (method === "GET" && !url.search.includes("cursor="))
        return respond(200, { data: [wire("langfuse")], next_cursor: "c2" });
      if (method === "GET")
        return respond(200, { data: [wire("langfuse-2")], next_cursor: null });
      if (method === "POST") return respond(201, wire("langfuse"));
      if (method === "PATCH") return respond(200, wire("langfuse"));
      return respond(409, {
        code: "integration_in_use",
        detail: "Integration 'langfuse' is used by sources src_1 (support).",
        used_by: {
          count: 1,
          sources: [{ id: "src_1", dataset: "support" }],
          imports: [],
          runs: [],
        },
      });
    };
    try {
      const listed = await listIntegrations("ws_1");
      expect(listed.map((i) => i.name)).toEqual(["langfuse", "langfuse-2"]);
      expect(listed[0]).toMatchObject({ workspaceId: "ws_1", lastError: null });
      expect(calls[0]).toMatchObject({
        url: "/api/v1/workspaces/ws_1/integrations?limit=200",
        method: "GET",
      });
      expect(calls[1]!.url).toContain("cursor=c2");

      await createIntegration("ws_1", {
        provider: "langfuse",
        credentials: { publicKey: "pk", secretKey: "sk" },
      });
      expect(calls.at(-1)).toMatchObject({
        url: "/api/v1/workspaces/ws_1/integrations",
        method: "POST",
        body: {
          provider: "langfuse",
          credentials: { public_key: "pk", secret_key: "sk" },
        },
      });

      // Rotations name the host the credentials are for.
      await updateIntegration("ws_1", "langfuse", {
        host: "https://cloud.langfuse.com",
        credentials: { secretKey: "sk2" },
      });
      expect(calls.at(-1)).toMatchObject({
        url: "/api/v1/workspaces/ws_1/integrations/langfuse",
        method: "PATCH",
        body: {
          host: "https://cloud.langfuse.com",
          credentials: { secret_key: "sk2" },
        },
      });

      const refused = await deleteIntegration("ws_1", "langfuse").catch(
        (error: unknown) => error,
      );
      expect(refused).toBeInstanceOf(IntegrationInUseError);
      expect(httpStatus(refused)).toBe(409);
      expect(integrationUsage(refused as IntegrationInUseError)).toBe(
        "1 source",
      );
    } finally {
      stub.__apiFetch.impl = real;
    }
  });

  it("explains a concurrent change and a rotation grad wasn't told about", () => {
    expect(
      integrationSaveMessage(
        new ApiError(409, { code: "integration_changed", detail: "x" }),
        "fallback",
      ),
    ).toContain("changed elsewhere");
    expect(
      integrationSaveMessage(
        new ApiError(503, { code: "training_unavailable", detail: "x" }),
        "fallback",
      ),
    ).toContain("credentials are saved");
    expect(
      integrationFormError(providerSpec("mlflow"), {
        name: "",
        host: "http://mlflow.example.com",
        credentials: {},
      }),
    ).toBe("Tracking URI must be a URL starting with https://");
  });
});

describe("start-run snippets", () => {
  it("use the catalog model id and run names the API accepts", () => {
    const cli = startRunSnippet("cli", { dataset: "d".repeat(64) }).code;
    expect(cli).toContain("qwen/qwen3-8b");
    const names = [...cli.matchAll(/--name (\S+)/g)].map((m) => m[1]!);
    const interactive = startRunSnippet("python-interactive", {
      dataset: "d".repeat(64),
    }).code;
    names.push(
      ...[...interactive.matchAll(/name="([^"]+)"/g)].map((m) => m[1]!),
    );
    expect(names.length).toBeGreaterThan(1);
    for (const name of names) expect(name.length).toBeLessThanOrEqual(64);
  });
});

describe("organization integrations on Settings → Integrations", () => {
  it("shows GitHub installations with their manage links and the Slack channel's status", () => {
    const github = renderToStaticMarkup(
      createElement(GithubRow, {
        installations: [
          {
            id: 4201,
            account: "acme",
            account_type: "Organization",
            manage_url:
              "https://github.com/organizations/acme/settings/installations/4201",
            repository_selection: "selected",
            repository_count: 3,
            repositories: [],
          },
        ],
        failed: false,
        retrying: false,
        onRetry: () => {},
      }),
    );
    expect(github).toContain("Connected");
    expect(github).toContain("3 repositories");
    expect(github).toContain(
      'href="https://github.com/organizations/acme/settings/installations/4201"',
    );
    expect(github).toContain("Install on another account");

    const none = renderToStaticMarkup(
      createElement(GithubRow, {
        installations: [],
        failed: false,
        retrying: false,
        onRetry: () => {},
      }),
    );
    expect(none).toContain("Not installed");
    expect(none).toContain("Install GitHub app");

    const slack = (status: "pending" | "active" | null) =>
      renderToStaticMarkup(
        createElement(SlackRow, {
          organizationId: "org_1",
          organizationName: "Acme",
          email: "alex@acme.com",
          onboarding: {
            nda: null,
            slack: status
              ? {
                  channel_id: "C1",
                  channel_name: "ext-acme-gradiated",
                  status,
                  invited_email: "alex@acme.com",
                  invited_at: "2026-11-26T10:00:00.000Z",
                }
              : null,
            github_installations: [],
            contact_channel: null,
            submitted_at: null,
          },
          failed: false,
          retrying: false,
          onRetry: () => {},
          onInvited: () => {},
        }),
      );
    expect(slack(null)).toContain("Not connected");
    expect(slack(null)).toContain("Invite to Slack");
    expect(slack("pending")).toContain("Invited");
    expect(slack("pending")).toContain("Resend invite");
    expect(slack("active")).toContain("Connected");
    expect(slack("active")).toContain("#ext-acme-gradiated");
    expect(slack("active")).not.toContain("Resend invite");
  });
});

describe("the grad-integrations flag", () => {
  it("makes integrations available only with training and the flag both on", () => {
    expect(integrationsAvailability(true, true)).toBe(true);
    expect(integrationsAvailability(true, false)).toBe(false);
    expect(integrationsAvailability(false, true)).toBe(false);
    expect(integrationsAvailability("loading", true)).toBe("loading");
    expect(integrationsAvailability(true, "loading")).toBe("loading");
    expect(integrationsAvailability("loading", false)).toBe(false);
  });

  it("makes no integrations request while the flag is off", async () => {
    const stub = globalThis as unknown as {
      __apiFetch: { impl: typeof fetch };
    };
    const real = stub.__apiFetch.impl;
    const requested: string[] = [];
    stub.__apiFetch.impl = async (input) => {
      requested.push((input as Request).url);
      return Response.json({ data: [], next_cursor: null });
    };
    const client = new QueryClient();
    const observe = async (available: boolean) => {
      const observer = new QueryObserver(
        client,
        integrationsQuery("ws_1", available),
      );
      const unsubscribe = observer.subscribe(() => {});
      await new Promise((resolve) => setTimeout(resolve, 20));
      unsubscribe();
    };
    try {
      await observe(false);
      expect(requested).toEqual([]);

      await observe(true);
      expect(requested).toHaveLength(1);
      expect(requested[0]).toContain("/api/v1/workspaces/ws_1/integrations");
    } finally {
      stub.__apiFetch.impl = real;
      client.clear();
    }
  });
});

describe("review fixes for the training UI", () => {
  it("keeps polling trainers that haven't ended", () => {
    const page = (status: string) => ({
      data: [{ ...readyTrainer, status } as typeof readyTrainer],
    });
    expect(hasLiveTrainerInPages([page("parked")])).toBe(true);
    expect(hasLiveTrainerInPages([page("ready")])).toBe(true);
    expect(hasLiveTrainerInPages([page("closed")])).toBe(false);
    expect(hasLiveTrainerInPages(undefined)).toBe(false);
  });

  it("reads ?samples=1 to show sample sessions", () => {
    expect(parseRunsSearch({ samples: "1" })).toEqual({ samples: true });
    expect(parseRunsSearch({ kind: "interactive", samples: true })).toEqual({
      kind: "interactive",
      samples: true,
    });
    expect(parseRunsSearch({ samples: "no" })).toEqual({});
  });

  it("sends small sample percentages as entered", () => {
    expect(sampleRate({ ...emptySourceForm(), samplePercent: "0.001" })).toBe(
      0.00001,
    );
  });

  it("reuses the source create key for the same inputs only", () => {
    const inputs = { dataset: "d", integration: "langfuse", source: { a: 1 } };
    const key = sourceIdempotencyKey("salt", inputs);
    expect(sourceIdempotencyKey("salt", { ...inputs })).toBe(key);
    expect(
      sourceIdempotencyKey("salt", { ...inputs, integration: "langfuse-2" }),
    ).not.toBe(key);
    expect(key.length).toBeLessThanOrEqual(255);
  });

  it("builds Python snippets the SDK accepts", () => {
    const managed = startRunSnippet("python-managed", {
      dataset: "support",
      recipe: "dpo",
    }).code;
    expect(managed).toContain("from grad.recipes import DPORecipe");
    expect(managed).toContain('dataset=client.datasets.get("support")');
    expect(managed).toContain('recipe=DPORecipe(model="qwen/qwen3-8b")');
    // "Start a run from this checkpoint" passes the promoted artifact.
    for (const tab of ["python-interactive", "python-managed"] as const) {
      const continued = startRunSnippet(tab, {
        dataset: "support",
        model: "support-sft@2026-11-24-1",
      }).code;
      expect(continued).toContain(
        'model=client.artifacts.get("support-sft@2026-11-24-1")',
      );
    }
    const interactive = startRunSnippet("python-interactive").code;
    expect(interactive).toMatch(/^batch = \[/m);
    expect(interactive).toContain("optim_step(optim.AdamW(");
  });

  it("loads the whole op history for the charts, capped", async () => {
    const op = (n: number) => ({ id: `op_${n}` }) as unknown as TrainerOp;
    const calls: Array<string | undefined> = [];
    const result = await fetchTrainerOpHistory(async ({ cursor }) => {
      calls.push(cursor);
      return cursor
        ? { data: [op(3)], nextCursor: null }
        : { data: [op(1), op(2)], nextCursor: "c2" };
    });
    expect(calls).toEqual([undefined, "c2"]);
    expect(result).toEqual({ ops: [op(1), op(2), op(3)], capped: false });
  });
});

describe("interactive run detail refresh", () => {
  it("changes the activity key when the trainer does work", () => {
    const key = trainerActivityKey(readyTrainer);
    expect(trainerActivityKey({ ...readyTrainer })).toBe(key);
    expect(
      trainerActivityKey({ ...readyTrainer, step: readyTrainer.step + 1 }),
    ).not.toBe(key);
    expect(
      trainerActivityKey({
        ...readyTrainer,
        usage: {
          ...readyTrainer.usage,
          costUsd: readyTrainer.usage.costUsd + 1,
        },
      }),
    ).not.toBe(key);
  });
});

describe("retrying a create that may have been saved", () => {
  it("updates the integration a lost create saved instead of creating another", async () => {
    const stub = globalThis as unknown as {
      __apiFetch: { impl: typeof fetch };
    };
    const real = stub.__apiFetch.impl;
    const methods: string[] = [];
    let saved = false;
    const wire = {
      id: "int_1",
      workspace_id: "ws_1",
      name: "langfuse",
      provider: "langfuse",
      host: "https://cloud.langfuse.com",
      status: "untested",
      last_error: null,
      last_checked_at: null,
      used_by: { count: 0, sources: [], imports: [], runs: [] },
      created_at: "2026-12-02T12:00:00Z",
      updated_at: "2026-12-02T12:00:00Z",
    };
    stub.__apiFetch.impl = async (input) => {
      const request = input as Request;
      methods.push(request.method);
      if (request.method === "POST") {
        saved = true;
        throw new TypeError("Failed to fetch"); // committed, answer lost
      }
      if (request.method === "GET")
        return saved
          ? Response.json(wire)
          : Response.json({ code: "integration_not_found" }, { status: 404 });
      return Response.json(wire); // PATCH
    };
    try {
      const unsure = new Set<string>();
      const body = {
        provider: "langfuse" as const,
        name: "langfuse",
        credentials: { publicKey: "pk", secretKey: "sk" },
      };
      await expect(saveNewIntegration("ws_1", body, unsure)).rejects.toThrow(
        "Failed to fetch",
      );
      expect(unsure.has("langfuse")).toBe(true);
      const retried = await saveNewIntegration("ws_1", body, unsure);
      expect(retried.name).toBe("langfuse");
      expect(methods).toEqual(["POST", "GET", "PATCH"]);
      expect(unsure.size).toBe(0);
    } finally {
      stub.__apiFetch.impl = real;
    }
  });
});

describe("integration tests that fail to run", () => {
  it("keeps the saved integration, reported as failing, when the test request fails", async () => {
    const saved = integrations[2]!;
    const session = {
      baseURL: "https://grad.example.com",
      fetch: globalThis.fetch,
      grad: {
        api: {
          testIntegration: async () => {
            throw new TypeError("Failed to fetch");
          },
        },
      } as never,
    };
    const result = await testSaved(session, saved);
    expect(result).toMatchObject({
      name: saved.name,
      status: "failing",
      lastError: "Failed to fetch",
    });

    expect(pushDatasetSnippet("cli", "support-traces").code).toContain(
      "grad datasets import hf org/dataset-repo --name support-traces",
    );
  });
});

describe("rich router EvalReportCard and PlanSummary rendering", () => {
  it("renders all additive PR #29 router diagnostics and stays compatible with legacy reports", () => {
    const richReport: EvalReport = {
      metricName: "eval_loss",
      selectedStep: 400,
      bestStep: 400,
      finalStep: 500,
      trainRecords: 800,
      evalRecords: 200,
      warnings: [],
      evalLoss: 0.29,
      selection_eval_loss: 0.27,
      heldout_eval_loss: 0.29,
      candidates: ["qwen3-8b", "gpt-4.1-mini"],
      fallbackModel: "gpt-4.1-mini",
      fallbackQuality: 0.85,
      routesAnyTraffic: true,
      paretoSummary: {
        targetMaxDrop: 0.02,
        routedQuality: 0.84,
        qualityDrop: 0.01,
        qualityDropCi95: [0.002, 0.018],
        offloadRate: 0.6,
        costSavingsPct: 0.48,
        ece: 0.025,
        threshold: null,
        temperature: 1,
        policy: "utility",
        lambda: 12.5,
      },
      candidate_breakdown: {
        "qwen3-8b": {
          routed_share: 0.6,
          routed_count: 120,
          mean_quality: 0.8,
          routed_quality: 0.83,
          mean_cost_usd: 0.0004,
          ece: 0.022,
        },
        "gpt-4.1-mini": {
          routed_share: 0.4,
          routed_count: 80,
          mean_quality: 0.85,
          routed_quality: 0.855,
          mean_cost_usd: 0.002,
          ece: 0.018,
        },
      },
      baselines: {
        fallback: { quality: 0.85, mean_cost_usd: 0.002 },
        router: {
          quality: 0.84,
          mean_cost_usd: 0.00104,
          quality_drop: 0.01,
          offload_rate: 0.6,
          cost_savings_pct: 0.48,
        },
        oracle: {
          quality: 0.87,
          mean_cost_usd: 0.0008,
          quality_drop: -0.02,
          offload_rate: 0.75,
          cost_savings_pct: 0.6,
        },
      },
      pareto_curve: [
        {
          policy: "utility",
          lambda: 12.5,
          threshold: null,
          routed_quality: 0.84,
          quality_drop: 0.01,
          offload_rate: 0.6,
          cost_savings_pct: 0.48,
        },
      ],
      truncation_stats: {
        max_seq_len: 2048,
        truncation_side: "left",
        total_prompts: 200,
        truncated_prompts: 6,
        truncated_pct: 0.03,
        token_length_p50: 380,
        token_length_p95: 1510,
        token_length_max: 2300,
      },
    };

    const html = renderToStaticMarkup(
      createElement(EvalReportCard, {
        kind: "router",
        report: richReport,
        checkpointEvals: [],
      }),
    );

    expect(html).toContain("Utility (λ = 12.5)");
    expect(html).toContain("Selection eval loss");
    expect(html).toContain("Held-out eval loss");
    expect(html).toContain("Baselines comparison");
    expect(html).toContain("Trained router");
    expect(html).toContain("Oracle");
    expect(html).toContain("Candidate breakdown");
    expect(html).toContain("Pareto frontier");
    expect(html).toContain("Prompt truncation");
    expect(html).toContain("2,048 tokens (left-truncated)");

    const legacyHtml = renderToStaticMarkup(
      createElement(EvalReportCard, {
        kind: "router",
        report: {
          metricName: "eval_loss",
          selectedStep: 100,
          bestStep: 100,
          finalStep: 100,
          trainRecords: 100,
          evalRecords: 20,
          warnings: [],
          evalLoss: 0.35,
          fallbackModel: "gpt-4.1-mini",
        },
        checkpointEvals: [],
      }),
    );
    expect(legacyHtml).toContain("Training results");
    expect(legacyHtml).not.toContain("Candidate breakdown");
  });

  it("renders optional PR #31 router_summary in PlanSummary", () => {
    const routerPlan = {
      ...plan,
      router_summary: {
        sampled: false,
        total_groups: 500,
        complete_groups: 480,
        partial_groups: 20,
        fallback_model: "gpt-4.1-mini",
        missing_fallback_groups: 4,
        missing_cost_records: 0,
        all_candidates_priced: true,
        per_model: {
          "qwen3-8b": {
            records: 495,
            groups: 495,
            mean_score: 0.81,
            missing_cost_records: 0,
          },
        },
        split_counts: {
          train_groups: 360,
          selection_groups: 60,
          heldout_groups: 60,
        },
        session_skew: {
          unique_sessions: 90,
          top_session_share: 0.08,
          max_session_records: 40,
        },
        estimated_prompt_tokens: {
          p50: 250,
          p95: 1200,
          max: 1980,
          estimated_truncated_groups: 2,
          max_seq_len: 2048,
          truncation_side: "left",
          estimation_method: "chars_div_4",
        },
      },
    } as unknown as PlanRunResponse;

    const html = renderToStaticMarkup(
      createElement(PlanSummary, { plan: routerPlan }),
    );
    expect(html).toContain("Router data health");
    expect(html).toContain("480 complete · 20 partial (500 total)");
    expect(html).toContain("All candidates priced");
    expect(html).toContain("360 train · 60 selection · 60 held-out");
    expect(html).toContain("90 sessions");
    expect(html).toContain("p50 250");
  });
});
