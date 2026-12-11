import { TRAINING_BASE_MODELS } from "@gradiated/contracts/model-catalog";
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
import {
  SETTINGS_ROUTES,
  sidebarNavItems,
  TRAINING_ITEMS,
} from "@/components/app-sidebar";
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
import { ImportsTable, syncOutcome } from "@/components/training/sources-table";
import { TrainerStatusBadge } from "@/components/training/status-badge";
import {
  TrainerOpsTable,
  TrainerSnapshotsCard,
} from "@/components/training/trainer-views";
import {
  datasetKeys,
  datasetImportsKey,
  datasetPollInterval,
  isMissingDataset,
  pendingPollInterval,
  importsAhead,
  versionsUnsupported,
  withReadyVersion,
  fetchTrainerOpHistory,
  hasBusyTrainerInPages,
  hasLiveTrainerInPages,
  integrationsQuery,
  saveNewIntegration,
  testSaved,
  trainerActivityKey,
} from "@/hooks/use-grad";
import { ApiError } from "@/api/client";
import type { components as GradDatasetComponents } from "@/api/grad-dataset-schema";
import { httpStatus } from "@/lib/errors";
import { gradErrorMessage, integrationSaveMessage } from "@/lib/grad/errors";
import {
  recordVersions,
  versionRefusal,
  type DatasetVersion,
} from "@/lib/grad/dataset-versions";
import { formatCronSchedule } from "@/lib/grad/format";
import { TRAINER_PAUSED_TOOLTIP } from "@/lib/grad/labels";
import { recordStats, recordToTraceView } from "@/lib/grad/records";
import {
  mergePaginatedUnifiedRuns,
  mergeUnifiedRuns,
  parseRunsSearch,
} from "@/lib/grad/runs-unified";
import {
  defaultIntegrationName,
  enteredCredentials,
  integrationFormError,
  PROVIDERS,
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
  it("lists one navigation, with Usage, Logs and Billing in Settings", () => {
    expect(sidebarNavItems(true).map((item) => [item.label, item.to])).toEqual([
      ["Datasets", "/training/datasets"],
      ["Runs", "/training/runs"],
      ["Models", "/tasks"],
      ["Playground", "/playground"],
      ["API keys", "/api-keys"],
    ]);

    // A build without grad keeps serving: models stay reachable.
    expect(sidebarNavItems(false).map((item) => item.to)).toEqual([
      "/tasks",
      "/playground",
      "/api-keys",
    ]);

    const runsItem = TRAINING_ITEMS.find(
      (item) => item.to === "/training/runs",
    );
    expect(runsItem?.activeRoutes).toEqual([
      "/training/runs",
      "/training/trainers",
    ]);

    expect(SETTINGS_ROUTES).toEqual([
      "/settings",
      "/usage",
      "/logs",
      "/billing",
    ]);
    expect(
      settingsNavGroups(true).map((group) => group.links.map((l) => l.to)),
    ).toEqual([
      [
        "/settings/workspace",
        "/settings/workspace/privacy",
        "/settings/workspace/integrations",
        "/usage",
        "/logs",
      ],
      ["/settings/organization", "/settings/members", "/billing"],
    ]);
  });

  it("lists Integrations in Settings nav only when training is available", () => {
    expect(settingsNavGroups(true)[0]!.links.map((l) => l.to)).toEqual([
      "/settings/workspace",
      "/settings/workspace/privacy",
      "/settings/workspace/integrations",
      "/usage",
      "/logs",
    ]);
    expect(settingsNavGroups(false)[0]!.links.map((l) => l.to)).toEqual([
      "/settings/workspace",
      "/settings/workspace/privacy",
      "/usage",
      "/logs",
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

  it("merges managed and interactive runs chronologically, sample sessions included", () => {
    const allDefault = mergeUnifiedRuns({
      runs: [completedRun, runningRun],
      trainers,
      kind: "all",
    });

    expect(allDefault.some((item) => item.id === sampleTrainer.id)).toBe(true);
    expect(allDefault.some((item) => item.id === readyTrainer.id)).toBe(true);
    expect(allDefault.some((item) => item.id === pausedTrainer.id)).toBe(true);
    expect(allDefault.some((item) => item.id === runningRun.id)).toBe(true);

    // Chronological descending by createdAt
    for (let i = 1; i < allDefault.length; i += 1) {
      expect(Date.parse(allDefault[i - 1]!.createdAt)).toBeGreaterThanOrEqual(
        Date.parse(allDefault[i]!.createdAt),
      );
    }

    const managedOnly = mergeUnifiedRuns({
      runs: [completedRun, runningRun],
      trainers,
      kind: "managed",
    });
    expect(managedOnly.every((item) => item.kind === "managed")).toBe(true);

    const interactiveOnly = mergeUnifiedRuns({
      runs: [completedRun, runningRun],
      trainers,
      kind: "interactive",
    });
    expect(interactiveOnly.map((item) => item.id)).toEqual([
      sampleTrainer.id,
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

    expect(resolvedModelDisplayName("qwen3.5-9b")).toBe("Qwen3.5 9B");
    expect(resolvedModelDisplayName("qwen3.5-2b")).toBe("Qwen3.5 2B");
    expect(resolvedModelDisplayName("qwen3-8b")).toBe("Qwen3 8B");
    expect(resolvedModelDisplayName("qwen/qwen3-8b")).toBe("Qwen3 8B");
    expect(resolvedModelDisplayName("qwen3-0.6b")).toBe("Qwen3 0.6B");
    const modelHtml = renderToStaticMarkup(
      createElement(ModelLabel, { id: "qwen3.5-9b" }),
    );
    expect(modelHtml).toContain("/model-providers/qwen.svg");
    expect(modelHtml).toContain("Qwen3.5 9B");
    const tmModelHtml = renderToStaticMarkup(
      createElement(ModelLabel, { id: "thinkingmachines/inkling-2-mini" }),
    );
    expect(tmModelHtml).toContain("/model-providers/thinkingmachines.svg");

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
  it("lists every provider, with connected integrations' status, last error, usage and actions", () => {
    const html = renderToStaticMarkup(
      createElement(IntegrationsSection, {
        integrations,
        loading: false,
        error: null,
        forbidden: false,
        unavailable: false,
        onConnect: () => {},
        onTest: () => {},
        onRotate: () => {},
        onDelete: () => {},
      }),
    );
    // Every provider the main API accepts, connected or not.
    const escaped = (text: string) => text.replaceAll("&", "&amp;");
    for (const spec of PROVIDERS) {
      expect(html).toContain(escaped(spec.name));
      expect(html).toContain(escaped(spec.description));
    }
    expect(html).not.toMatch(/phoenix/i);
    expect(html).toContain('aria-label="Connect Weights &amp; Biases"');
    expect(html).toContain('aria-label="Connect another Langfuse account"');
    expect(html).toContain("langfuse");
    expect(html).toContain("Connected");
    expect(html).toContain("Failing");
    // The failing reason shows inline.
    expect(html).toContain("personal API key was revoked");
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

    // Nothing connected: still every provider, each with Connect.
    const emptyHtml = renderToStaticMarkup(
      createElement(IntegrationsSection, {
        integrations: [],
        loading: false,
        error: null,
        forbidden: false,
        unavailable: false,
        onConnect: () => {},
      }),
    );
    expect(emptyHtml).not.toContain("No integrations yet");
    expect(emptyHtml.match(/>Connect</g)).toHaveLength(PROVIDERS.length);
    expect(emptyHtml).not.toContain("Actions for");

    // Members see the list without Connect or actions.
    const readOnly = renderToStaticMarkup(
      createElement(IntegrationsSection, {
        integrations,
        loading: false,
        error: null,
        forbidden: false,
        unavailable: false,
      }),
    );
    expect(readOnly).not.toContain(">Connect<");
    expect(readOnly).not.toContain("Actions for");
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
      status: "pending",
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
  it("use an eligible catalog model id and run names the API accepts", () => {
    const eligible = new Set(
      TRAINING_BASE_MODELS.map((model) => model.id.toLowerCase()),
    );
    const cli = startRunSnippet("cli", { dataset: "d".repeat(64) }).code;
    expect(cli).toContain("qwen/qwen3.5-9b");
    const defaultModel = /--model (\S+)/.exec(cli)?.[1];
    expect(defaultModel).toBeDefined();
    expect(eligible.has(defaultModel!.toLowerCase())).toBe(true);
    const names = [...cli.matchAll(/--name (\S+)/g)].map((m) => m[1]!);
    const interactive = startRunSnippet("python-interactive", {
      dataset: "d".repeat(64),
    }).code;
    expect(interactive).toContain('model="qwen/qwen3.5-9b"');
    names.push(
      ...[...interactive.matchAll(/name="([^"]+)"/g)].map((m) => m[1]!),
    );
    expect(names.length).toBeGreaterThan(1);
    for (const name of names) expect(name.length).toBeLessThanOrEqual(64);
  });
});

describe("integrations availability", () => {
  it("makes no integrations request while training is unavailable", async () => {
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
    expect(managed).toContain('recipe=DPORecipe(model="qwen/qwen3.5-9b")');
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
      status: "pending",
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

describe("dataset sync changes", () => {
  type ImportJob = GradDatasetComponents["schemas"]["ImportJob"];
  const sourceSync = (overrides: Partial<ImportJob>): ImportJob => ({
    id: "imp_1",
    workspace_id: "ws",
    dataset: "support",
    status: "completed",
    source: { kind: "source", source_id: "src_1", provider: "langfuse" },
    connector: "langfuse",
    attempt: 1,
    imported_count: 42,
    dropped_count: 0,
    detected_scores: [],
    drop_reasons: [],
    dataset_version: 3,
    error: null,
    created_at: "2026-12-01T00:00:00Z",
    updated_at: "2026-12-01T00:00:00Z",
    ...overrides,
  });
  const stats = (
    overrides: Partial<NonNullable<ImportJob["sync"]>>,
  ): NonNullable<ImportJob["sync"]> => ({
    fetched_traces: 10,
    fetched_scores: 0,
    new_rows: 7,
    updated_rows: 3,
    filtered_rows: 0,
    deferred_rows: 0,
    sampled_out_rows: 0,
    capped_rows: 0,
    error_count: 0,
    from: null,
    to: null,
    reconciled_from: null,
    has_more: false,
    ...overrides,
  });

  it("polls an open dataset page fast until its newest version is ready", () => {
    expect(datasetPollInterval({ version: 2, readyVersion: 1 }, true)).toBe(
      10_000,
    );
    expect(datasetPollInterval({ version: 1, readyVersion: 0 }, true)).toBe(
      10_000,
    );
    // A version still pending after five minutes is polled slowly.
    expect(
      datasetPollInterval({ version: 2, readyVersion: 1 }, true, 5 * 60_000),
    ).toBe(60_000);
    expect(datasetPollInterval(undefined, true)).toBe(false);
    // Without watch (any caller but the dataset page) it doesn't poll.
    expect(datasetPollInterval({ version: 2, readyVersion: 1 }, false)).toBe(
      false,
    );
  });

  it("backs off a version that stays pending", () => {
    expect(pendingPollInterval(0)).toBe(10_000);
    expect(pendingPollInterval(5 * 60_000 - 1)).toBe(10_000);
    expect(pendingPollInterval(5 * 60_000)).toBe(60_000);
  });

  it("keys a dataset's imports apart from the paper imports", () => {
    expect(datasetImportsKey("ws", "paper")).toEqual([
      "grad",
      "ws",
      "imports",
      "dataset",
      "paper",
    ]);
  });

  it("refreshes one dataset's views, not every dataset", () => {
    const keys = Object.values(datasetKeys("ws", "support"));
    expect(keys).toEqual([
      ["grad", "ws", "datasets", "detail", "support"],
      ["grad", "ws", "datasets", "versions", "support"],
      ["grad", "ws", "datasets", "records", "support"],
    ]);
  });

  it("counts an older source sync's records as new, with updates unknown", () => {
    const html = renderToStaticMarkup(
      createElement(ImportsTable, { imports: [sourceSync({})] }),
    );
    const cells = [...html.matchAll(/<td[^>]*>([^<]*)<\/td>/g)].map(
      (match) => match[1],
    );
    expect(cells).toContain("42");
    expect(cells).toContain("—");
  });

  it("says where a sync read from when it has no end", () => {
    const open = renderToStaticMarkup(
      createElement(ImportsTable, {
        imports: [
          sourceSync({ sync: stats({ from: "2026-11-30T00:00:00Z" }) }),
        ],
      }),
    );
    expect(open).toContain("Read from");
    expect(open).not.toContain("through");

    const closed = renderToStaticMarkup(
      createElement(ImportsTable, {
        imports: [sourceSync({ sync: stats({ to: "2026-12-01T00:00:00Z" }) })],
      }),
    );
    expect(closed).toContain("from the beginning");
    expect(closed).toContain("through");
  });

  it("polls an open dataset page slowly for versions published elsewhere", () => {
    expect(datasetPollInterval({ version: 2, readyVersion: 2 }, true)).toBe(
      60_000,
    );
    expect(datasetPollInterval({ version: 3, readyVersion: 2 }, true)).toBe(
      10_000,
    );
  });

  it("treats every version as ready on servers without ready_version", () => {
    const legacy = { version: 4 } as Parameters<typeof withReadyVersion>[0];
    expect(withReadyVersion(legacy).readyVersion).toBe(4);
    expect(datasetPollInterval(legacy as never, true)).toBe(60_000);
    expect(versionsUnsupported(new ApiError(404, {}))).toBe(true);
    expect(
      versionsUnsupported(new ApiError(404, { code: "route_not_found" })),
    ).toBe(true);
    expect(versionsUnsupported(new ApiError(500, {}))).toBe(false);
    expect(
      versionsUnsupported(new ApiError(405, { code: "method_not_allowed" })),
    ).toBe(true);
    expect(versionsUnsupported(new ApiError(404, { code: "not_found" }))).toBe(
      true,
    );
    // A deleted dataset is not an old server.
    const gone = new ApiError(404, { code: "dataset_not_found" });
    expect(versionsUnsupported(gone)).toBe(false);
    expect(isMissingDataset(gone)).toBe(true);
    expect(
      isMissingDataset(new ApiError(404, { code: "route_not_found" })),
    ).toBe(false);
  });

  it("refreshes when the first imports result is ahead of the cached dataset", () => {
    expect(importsAhead(undefined, "d", 4, 3)).toBe(true);
    expect(importsAhead(undefined, "d", 3, 3)).toBe(false);
    expect(importsAhead(undefined, "d", 4, undefined)).toBe(false);
    expect(importsAhead({ dataset: "d", version: 3 }, "d", 4, 4)).toBe(true);
    expect(importsAhead({ dataset: "d", version: 4 }, "d", 4, 3)).toBe(false);
  });

  describe("record versions", () => {
    const summary = (
      version: number,
      state: DatasetVersion["state"],
    ): DatasetVersion => ({
      version,
      state,
      created_at: "2026-12-01T00:00:00Z",
      ready_at: null,
      record_count: null,
      record_count_exact: true,
      kind: "sync",
      job_id: null,
      eval_id: null,
      provider: "langfuse",
      counts: null,
    });
    const history = {
      versions: [
        summary(5, "pending"),
        summary(4, "ready"),
        summary(3, "superseded"),
        summary(2, "ready"),
        summary(1, "superseded"),
        summary(0, "ready"),
      ],
      complete: true,
    };
    const base = { readyVersion: 4, latestVersion: 5, history };

    it("offers only ready versions", () => {
      expect(recordVersions({ ...base, requested: undefined })).toEqual({
        options: [4, 2],
        version: 4,
        notice: null,
      });
      expect(recordVersions({ ...base, requested: 2 }).version).toBe(2);
    });

    it("falls back to the current version for an unreadable link", () => {
      const superseded = recordVersions({ ...base, requested: 3 });
      expect(superseded.version).toBe(4);
      expect(superseded.notice).toContain("Version 3 was folded");
      expect(recordVersions({ ...base, requested: 5 }).notice).toContain(
        "still being prepared",
      );
      expect(recordVersions({ ...base, requested: 9 }).notice).toContain(
        "doesn't exist",
      );
    });

    it("offers only the loaded history pages, plus a requested older version", () => {
      // 120 ready versions; the first page holds 120..71.
      const page = Array.from({ length: 50 }, (_, i) =>
        summary(120 - i, "ready"),
      );
      const partial = {
        readyVersion: 120,
        latestVersion: 120,
        history: { versions: page, complete: false },
      };
      const { options } = recordVersions({ ...partial, requested: undefined });
      expect(options).toHaveLength(50);
      expect(options.at(-1)).toBe(71);
      const older = recordVersions({ ...partial, requested: 12 });
      expect(older.version).toBe(12);
      expect(older.options.at(-1)).toBe(12);
      expect(older.options).toHaveLength(51);
    });

    it("falls back from a version the records API refused, with its reason", () => {
      const partial = {
        ...base,
        history: { versions: history.versions.slice(0, 2), complete: false },
      };
      const refused = recordVersions({
        ...partial,
        requested: 2,
        unreadable: { 2: "Version 2 was superseded." },
      });
      expect(refused).toEqual({
        options: [4],
        version: 4,
        notice: "Version 2 was superseded. Showing version 4, the current one.",
      });
      // The current version is never dropped.
      expect(
        recordVersions({ ...partial, requested: 4, unreadable: { 4: "x" } }),
      ).toMatchObject({ version: 4, notice: null });
    });

    it("lists every version up to the ready one without history", () => {
      const legacy = { ...base, history: undefined };
      expect(
        recordVersions({ ...legacy, requested: undefined }).options,
      ).toEqual([4, 3, 2, 1]);
      expect(recordVersions({ ...legacy, requested: 5 })).toMatchObject({
        version: 4,
        notice: expect.stringContaining("still being prepared"),
      });
    });

    it("treats only version-state codes as a refused version", () => {
      const error = (status: number, code: string, detail: string) =>
        Object.assign(new Error(detail), { status, code, detail });
      expect(
        versionRefusal(
          error(409, "dataset_version_superseded", "Version 3 was superseded."),
        ),
      ).toBe("Version 3 was superseded.");
      expect(
        versionRefusal(error(422, "dataset_version_not_found", "No v9.")),
      ).toBe("No v9.");
      // A missing storage part keeps its own error and recovery guidance.
      const partMissing = error(
        410,
        "dataset_part_missing",
        "A part of this dataset version is missing from object storage (k), so its records can't be read. Push or import them again as a new version.",
      );
      expect(versionRefusal(partMissing)).toBeNull();
      expect(gradErrorMessage(partMissing, "")).toBe(partMissing.detail);
      expect(
        versionRefusal(error(404, "dataset_not_found", "gone")),
      ).toBeNull();
    });
  });

  it("says what Sync now did", () => {
    const job = (
      status: ImportJob["status"],
      sync_request?: ImportJob["sync_request"],
    ) => sourceSync({ status, ...(sync_request ? { sync_request } : {}) });
    expect(
      syncOutcome(
        job("queued", { disposition: "queued", retry_after_seconds: null }),
      ),
    ).toEqual({ started: true, text: "Sync queued" });
    expect(
      syncOutcome(
        job("completed", { disposition: "reused", retry_after_seconds: 42 }),
      ).text,
    ).toBe("Synced recently. Next sync available in 42s.");
    expect(
      syncOutcome(
        job("failed", { disposition: "reused", retry_after_seconds: 12 }),
      ).text,
    ).toBe("The last sync failed. Next sync available in 12s.");
    expect(
      syncOutcome(
        job("running", { disposition: "reused", retry_after_seconds: 30 }),
      ).text,
    ).toBe("A sync is already running.");
    expect(
      syncOutcome(
        job("running", { disposition: "active", retry_after_seconds: null }),
      ).text,
    ).toBe("A sync is already running.");
    // Older servers don't say whether the sync is new: name the job's status.
    expect(syncOutcome(job("queued"))).toEqual({
      started: false,
      text: "Sync requested",
    });
    expect(syncOutcome(job("completed")).text).toBe("Sync requested");
    expect(syncOutcome(job("running")).text).toBe("Sync running");
    expect(syncOutcome(job("failed")).text).toBe("The last sync failed.");
  });
});
