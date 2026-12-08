import NiceModal from "@ebay/nice-modal-react";
import { QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, RouterProvider } from "@tanstack/react-router";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { http, HttpResponse } from "msw";
import { useEffect, useState, type CSSProperties, type ReactNode } from "react";

import { CLI_SIGNED_IN_KEY } from "@/lib/quickstart";
import { createConsoleRouter } from "@/router";
import { completedRun, datasets, runningRun } from "@/stories/grad-fixtures";
import { gradHandlers, toWire } from "@/stories/grad-handlers";
import {
  acmeAdmin,
  oauthConsentHandlers,
  onboardingCompanyUser,
} from "@/stories/handlers";
import { createStoryQueryClient } from "@/stories/query-client";

/* -- fake data, changed scene by scene ------------------------------------ */

interface FlowData {
  onboarded: boolean;
  cliSignedIn: boolean;
  dataset: boolean;
  run: "none" | "running" | "completed";
  deployed: boolean;
}

const START: FlowData = {
  onboarded: false,
  cliSignedIn: false,
  dataset: false,
  run: "none",
  deployed: false,
};

let flow: FlowData = START;

const GRAD = "/grad-api/v1";
const wire = (value: unknown) =>
  HttpResponse.json(toWire(value) as Record<string, unknown>);

const yodaDataset = {
  ...datasets[0]!,
  id: "ds_yoda",
  name: "yoda_sentences",
  rowCount: 720,
};
const yodaRun = (status: "running" | "completed") => ({
  ...(status === "running" ? runningRun : completedRun),
  id: "run_yoda",
  name: "yoda",
  datasetName: "yoda_sentences",
});
const yodaTask = {
  id: "00000000-0000-4000-8000-0000000000y0",
  name: "yoda",
  base_model_id: "Qwen/Qwen3-0.6B",
  comparison_model_id: null,
  production_version_id: "storybook-version",
};

const flowHandlers = [
  http.get("/api/v1/me", () =>
    HttpResponse.json(flow.onboarded ? acmeAdmin : onboardingCompanyUser),
  ),
  http.get(`${GRAD}/datasets`, () =>
    wire({ data: flow.dataset ? [yodaDataset] : [], nextCursor: null }),
  ),
  http.get(`${GRAD}/runs`, () =>
    wire({
      data: flow.run === "none" ? [] : [yodaRun(flow.run)],
      nextCursor: null,
    }),
  ),
  http.get("/api/v1/workspaces/:workspaceId/tasks", () =>
    HttpResponse.json({
      data: flow.deployed ? [yodaTask] : [],
      next_cursor: null,
    }),
  ),
  http.get("/api/auth/oauth2/public-client", () =>
    HttpResponse.json({ client_name: "grad CLI" }),
  ),
];

/* -- the script ------------------------------------------------------------- */

type Line =
  { kind: "cmd"; text: string } | { kind: "out" | "ok" | "dim"; text: string };

interface Scene {
  title: string;
  caption: string;
  focus: "browser" | "terminal";
  /* A console route, or a page that isn't the console. */
  browser: string | "cli-callback";
  data: Partial<FlowData>;
  /* Applied a moment into the scene, so the page sees it change. */
  later?: Partial<FlowData>;
  terminal?: Line[];
}

const cmd = (text: string): Line => ({ kind: "cmd", text });
const out = (text: string): Line => ({ kind: "out", text });
const ok = (text: string): Line => ({ kind: "ok", text });
const dim = (text: string): Line => ({ kind: "dim", text });

const CONSENT = `/oauth/consent?${new URLSearchParams({
  response_type: "code",
  client_id: "grad-cli",
  redirect_uri: "http://127.0.0.1:53682/callback",
  scope: "training offline_access",
  state: "storybook",
  sig: "storybook",
  exp: "1893456000",
}).toString()}`;

const GRAD_ASCII = [
  "   __ _ _ __ __ _  __| |",
  "  / _` | '__/ _` |/ _` |",
  " | (_| | | | (_| | (_| |",
  "  \\__, |_|  \\__,_|\\__,_|",
  "  |___/   post-training, from your terminal",
];

const SCENES: Scene[] = [
  {
    title: "Sign up",
    caption: "From a Sign up button on gradiated.com, the console's sign-in.",
    focus: "browser",
    browser: "/login",
    data: {},
  },
  {
    title: "Welcome, then set up your organization",
    caption: "The welcome animation plays, then the organization step.",
    focus: "browser",
    browser: "/onboarding",
    data: {},
  },
  {
    title: "Quickstart",
    caption:
      "The browser lays out the six steps and hands over to the terminal.",
    focus: "browser",
    browser: "/quickstart",
    data: { onboarded: true },
  },
  {
    title: "Install the CLI",
    caption: "Copied from step 1.",
    focus: "terminal",
    browser: "/quickstart",
    data: {},
    terminal: [
      cmd("brew install gradiated/tap/grad"),
      dim("==> Installing grad from gradiated/tap"),
      ok("🍺  grad 0.2.0 installed"),
    ],
  },
  {
    title: "grad says hello",
    caption: "First run: the ASCII welcome, then what's about to happen.",
    focus: "terminal",
    browser: "/quickstart",
    data: {},
    terminal: [
      cmd("grad"),
      ...GRAD_ASCII.map(out),
      out(""),
      out("You're about to train a small model to talk like Yoda:"),
      out("  sign in → import data → see the cost → train → deploy"),
    ],
  },
  {
    title: "Sign in from the terminal",
    caption: "grad login opens the browser.",
    focus: "terminal",
    browser: "/quickstart",
    data: {},
    terminal: [
      cmd("grad login"),
      out("Opening your browser to sign in to Gradiated…"),
      dim("Waiting for you to approve in the browser"),
    ],
  },
  {
    title: "Approve the CLI",
    caption: "Already signed in, so it's one click.",
    focus: "browser",
    browser: CONSENT,
    data: {},
  },
  {
    title: "Back to the terminal",
    caption: "The page grad shows after approval.",
    focus: "browser",
    browser: "cli-callback",
    data: { cliSignedIn: true },
  },
  {
    title: "The quickstart ticks off sign-in",
    caption: "The quickstart tab noticed the approval.",
    focus: "browser",
    browser: "/quickstart",
    data: {},
    terminal: [ok("✓ Signed in as alex@acme.com (Acme · Default)")],
  },
  {
    title: "Import a dataset",
    caption: "Copied from step 3.",
    focus: "terminal",
    browser: "/quickstart",
    data: {},
    terminal: [
      cmd(
        "grad datasets import hf dvgodoy/yoda_sentences --split train --column prompt=sentence --column completion=translation_extra",
      ),
      out("Importing dvgodoy/yoda_sentences into dataset yoda_sentences"),
      ok("✓ Dataset yoda_sentences: imported 720 records (version 1)"),
    ],
  },
  {
    title: "The dataset arrives",
    caption: "Step 3 ticks off, with a link to the data.",
    focus: "browser",
    browser: "/quickstart",
    data: { dataset: true },
  },
  {
    title: "See what training will cost",
    caption: "Copied from step 4.",
    focus: "terminal",
    browser: "/quickstart",
    data: {},
    terminal: [
      cmd(
        "grad train --plan --dataset yoda_sentences --name yoda --recipe sft --model qwen/qwen3-0.6b --epochs 3",
      ),
      out("  model     : qwen/qwen3-0.6b"),
      out("  recipe    : sft · 3 epochs · batch 8 · 270 steps"),
      out("  tokens    : ~0.3M"),
      out("  cost      : $0.01 (covered by your free credit)"),
      dim("  Start it by re-running without --plan."),
    ],
  },
  {
    title: "Train",
    caption: "Copied from step 5. The loss goes down.",
    focus: "terminal",
    browser: "/quickstart",
    data: {},
    terminal: [
      cmd(
        "grad train --dataset yoda_sentences --name yoda --recipe sft --model qwen/qwen3-0.6b --epochs 3 --max-cost-usd 1 --wait",
      ),
      out("run_yoda · training"),
      out("  step  45/270  loss 2.41  ████░░░░░░░░░░░░░░░░"),
      out("  step 120/270  loss 1.12  █████████░░░░░░░░░░░"),
    ],
  },
  {
    title: "The browser follows along",
    caption: "Step 5 is in progress, with a link to the live run.",
    focus: "browser",
    browser: "/quickstart",
    data: { run: "running" },
  },
  {
    title: "Trained",
    caption: "The run finishes in the terminal.",
    focus: "terminal",
    browser: "/quickstart",
    data: {},
    terminal: [
      out("  step 270/270  loss 0.38  ████████████████████"),
      ok("✓ Exported artifact yoda@2026-12-08-1"),
    ],
  },
  {
    title: "Deploy or download",
    caption: "Step 5 ticks off; step 6 offers the fork.",
    focus: "browser",
    browser: "/quickstart",
    data: { run: "completed" },
  },
  {
    title: "Deploy",
    caption: "Copied from step 6.",
    focus: "terminal",
    browser: "/quickstart",
    data: {},
    terminal: [
      cmd("grad deploy yoda@latest"),
      dim("Waiting for serving capacity to load and test it…"),
      ok("✓ yoda serves yoda@2026-12-08-1 in production"),
    ],
  },
  {
    title: "Deployed: on to the model",
    caption: "The quickstart sees the deploy and opens the model page.",
    focus: "browser",
    browser: "/quickstart",
    data: {},
    later: { deployed: true },
  },
  {
    title: "Talk to it in the terminal",
    caption: "Or test it in the terminal playground (a TUI, still to design).",
    focus: "terminal",
    browser: "/tasks/yoda",
    data: { deployed: true },
    terminal: [
      cmd("grad chat yoda"),
      out("you  › Tell me about the weather today."),
      ok("yoda › Sunny, the weather today is. Hmm, yes."),
    ],
  },
];

const dataAt = (index: number) =>
  SCENES.slice(0, index + 1).reduce<FlowData>(
    (data, scene) => ({ ...data, ...scene.data }),
    START,
  );

/* -- windows ---------------------------------------------------------------- */

const VIEWPORT = { width: 1280, height: 800 };
const SCALE = 0.62;
const DESK = { width: 1180, height: 560 };
const INK = {
  desk: "#d4d4d4",
  chrome: "#f5f5f5",
  chromeText: "#737373",
  terminalText: "#e5e5e5",
  terminalDim: "#737373",
  terminalOk: "#4ade80",
  dots: ["#f87171", "#facc15", "#4ade80"],
};

const BrowserContent = ({ path }: { path: string }) => {
  const [queryClient] = useState(createStoryQueryClient);
  const [router] = useState(() =>
    createConsoleRouter(createMemoryHistory({ initialEntries: [path] })),
  );

  return (
    <QueryClientProvider client={queryClient}>
      <NiceModal.Provider>
        <RouterProvider router={router} />
      </NiceModal.Provider>
    </QueryClientProvider>
  );
};

const CliCallback = () => (
  <div className="grid h-full place-items-center bg-white font-sans">
    <div className="text-center">
      <h2 className="text-2xl font-semibold">Signed in to grad</h2>
      <p className="mt-2 text-muted-foreground">
        You can close this tab and return to your terminal.
      </p>
    </div>
  </div>
);

const Window = ({
  title,
  focused,
  className,
  style,
  children,
}: {
  title: ReactNode;
  focused: boolean;
  className: string;
  style: CSSProperties;
  children: ReactNode;
}) => (
  <div
    className={`absolute overflow-hidden rounded-xl border shadow-2xl transition-all duration-500 ${className} ${
      focused ? "z-20 opacity-100" : "z-10 opacity-80"
    }`}
    style={style}
  >
    <div
      className="flex h-8 items-center gap-2 border-b px-3 text-xs"
      style={{ background: INK.chrome, color: INK.chromeText }}
    >
      {INK.dots.map((color) => (
        <span
          key={color}
          className="size-3 rounded-full"
          style={{ background: color }}
        />
      ))}
      <span className="ml-3 truncate">{title}</span>
    </div>
    {children}
  </div>
);

const TYPE_MS = 18;
const LINE_MS = 350;

const Terminal = ({
  history,
  current,
  sceneKey,
}: {
  history: Line[];
  current: Line[];
  sceneKey: number;
}) => {
  const [shown, setShown] = useState(0);
  const [typed, setTyped] = useState(0);

  useEffect(() => {
    setShown(0);
    setTyped(0);
  }, [sceneKey]);

  useEffect(() => {
    const line = current[shown];

    if (!line) return;

    if (line.kind === "cmd" && typed < line.text.length) {
      const timer = setTimeout(() => setTyped((n) => n + 2), TYPE_MS);

      return () => clearTimeout(timer);
    }

    const timer = setTimeout(
      () => {
        setShown((n) => n + 1);
        setTyped(0);
      },
      line.kind === "cmd" ? LINE_MS * 2 : LINE_MS,
    );

    return () => clearTimeout(timer);
  }, [current, shown, typed]);

  const visible = [
    ...history,
    ...current.slice(0, shown),
    ...(current[shown]?.kind === "cmd"
      ? [{ kind: "cmd" as const, text: current[shown]!.text.slice(0, typed) }]
      : []),
  ];

  return (
    <div
      className="flex h-full flex-col-reverse overflow-hidden p-4 font-mono leading-5"
      style={{ background: "#141414", color: INK.terminalText, fontSize: 12 }}
    >
      <div>
        {visible.map((line, index) => (
          <div
            key={index}
            className="whitespace-pre-wrap"
            style={{
              color:
                line.kind === "ok"
                  ? INK.terminalOk
                  : line.kind === "dim"
                    ? INK.terminalDim
                    : undefined,
            }}
          >
            {line.kind === "cmd" ? (
              <>
                <span style={{ color: INK.terminalDim }}>~ $ </span>
                {line.text}
              </>
            ) : (
              line.text || " "
            )}
          </div>
        ))}
        <span
          className="inline-block h-4 w-2 animate-pulse align-middle"
          style={{ background: INK.terminalText }}
        />
      </div>
    </div>
  );
};

/* -- the flow --------------------------------------------------------------- */

const AUTOPLAY_MS = 5_000;

const QuickstartFlow = () => {
  const [index, setIndex] = useState(0);
  const [autoplay, setAutoplay] = useState(false);
  const scene = SCENES[index]!;

  /* Set before the browser content mounts, so its first fetch sees it. */
  flow = dataAt(index);
  if (flow.cliSignedIn) localStorage.setItem(CLI_SIGNED_IN_KEY, "storybook");
  else localStorage.removeItem(CLI_SIGNED_IN_KEY);

  useEffect(() => {
    if (!scene.later) return;

    const timer = setTimeout(() => {
      flow = { ...flow, ...scene.later };
    }, 1_500);

    return () => clearTimeout(timer);
  }, [scene]);

  useEffect(() => {
    if (!autoplay || index === SCENES.length - 1) return;

    const timer = setTimeout(() => setIndex((i) => i + 1), AUTOPLAY_MS);

    return () => clearTimeout(timer);
  }, [autoplay, index]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "ArrowRight")
        setIndex((i) => Math.min(i + 1, SCENES.length - 1));
      if (event.key === "ArrowLeft") setIndex((i) => Math.max(i - 1, 0));
    };

    window.addEventListener("keydown", onKey);

    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const history = SCENES.slice(0, index).flatMap((s) => s.terminal ?? []);
  const width = VIEWPORT.width * SCALE;
  const height = VIEWPORT.height * SCALE;
  const url =
    scene.browser === "cli-callback"
      ? "127.0.0.1:53682/callback"
      : `console.gradiated.com${scene.browser.split("?")[0]}`;

  return (
    <div className="flex min-h-svh flex-col" style={{ background: INK.desk }}>
      <div
        className="relative mx-auto mt-6"
        style={{ width: DESK.width, height: DESK.height }}
      >
        <Window
          title={url}
          focused={scene.focus === "browser"}
          className="bg-white"
          style={{ top: 0, left: 0 }}
        >
          <div style={{ width, height }} className="overflow-hidden">
            <div
              style={{
                ...VIEWPORT,
                transform: `scale(${SCALE})`,
                transformOrigin: "top left",
              }}
            >
              {scene.browser === "cli-callback" ? (
                <CliCallback />
              ) : (
                <BrowserContent
                  key={`${index}:${scene.browser}`}
                  path={scene.browser}
                />
              )}
            </div>
          </div>
        </Window>
        <Window
          title="zsh — grad"
          focused={scene.focus === "terminal"}
          className=""
          style={{ top: 150, right: 0, width: 560, height: 400 }}
        >
          <div style={{ height: 368 }}>
            <Terminal
              history={history}
              current={scene.terminal ?? []}
              sceneKey={index}
            />
          </div>
        </Window>
      </div>

      <div
        className="mx-auto mt-6 flex items-center gap-4 rounded-xl bg-white p-4 shadow"
        style={{ width: DESK.width }}
      >
        <div className="min-w-0 flex-1">
          <p className="text-xs text-muted-foreground">
            {index + 1} / {SCENES.length} ·{" "}
            {scene.focus === "browser" ? "Browser" : "Terminal"}
          </p>
          <p className="font-semibold">{scene.title}</p>
          <p className="text-sm text-muted-foreground">{scene.caption}</p>
        </div>
        <button
          type="button"
          className="rounded-md border px-3 py-1.5 text-sm"
          disabled={index === 0}
          onClick={() => setIndex((i) => Math.max(i - 1, 0))}
        >
          Back
        </button>
        <button
          type="button"
          className="rounded-md border px-3 py-1.5 text-sm"
          onClick={() => setAutoplay((on) => !on)}
        >
          {autoplay ? "Pause" : "Play"}
        </button>
        <button
          type="button"
          className="rounded-md px-3 py-1.5 text-sm"
          style={{ background: "#111", color: "#fff" }}
          disabled={index === SCENES.length - 1}
          onClick={() => setIndex((i) => Math.min(i + 1, SCENES.length - 1))}
        >
          Next
        </button>
      </div>
      <div
        className="mx-auto mt-3 mb-6 flex flex-wrap gap-1"
        style={{ width: DESK.width }}
      >
        {SCENES.map((s, i) => (
          <button
            key={s.title}
            type="button"
            title={s.title}
            onClick={() => setIndex(i)}
            className="h-1.5 flex-1 rounded-full"
            style={{
              background:
                i === index
                  ? "#111"
                  : s.focus === "browser"
                    ? "#737373"
                    : "#a3a3a3",
            }}
          />
        ))}
      </div>
    </div>
  );
};

const meta = {
  title: "Flows/Quickstart",
  component: QuickstartFlow,
  parameters: {
    msw: [
      ...flowHandlers,
      ...gradHandlers(),
      ...oauthConsentHandlers(acmeAdmin),
    ],
  },
} satisfies Meta<typeof QuickstartFlow>;

export default meta;

export const BrowserAndTerminal: StoryObj<typeof meta> = {};
