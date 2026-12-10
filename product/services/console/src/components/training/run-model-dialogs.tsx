import { Link } from "@tanstack/react-router";
import { ArrowUpRight, Download } from "@/components/pixel-icons";
import { useState, type ReactNode } from "react";

import { CodeSnippet } from "@/components/code-snippet";
import { CopyStateIcon } from "@/components/copy-state-icon";
import { ModelLabel } from "@/components/model-label";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useCopyToClipboard } from "@/hooks/use-copy-to-clipboard";
import { useDownloadArtifact } from "@/hooks/use-grad";
import { usePrivateModelName } from "@/hooks/use-private-model-name";
import type { ArtifactDeployment } from "@/hooks/use-tasks";
import { extractRouterDiagnostics, formatShare } from "@/lib/grad/eval-report";
import { formatBytes } from "@/lib/grad/format";
import {
  decisionGo,
  decisionPython,
  decisionReportOf,
  decisionRust,
  decisionTypeScript,
  deployName,
  routerCandidates,
  routerGo,
  routerPython,
  routerRust,
  routerTypeScript,
  runModelId,
  SHOW_SDK_SNIPPETS,
  type DecisionQuestion,
  type ModelShape,
} from "@/lib/grad/run-report";
import type { Artifact, Run } from "@/lib/grad/types";
import { highlightCode, type HighlightLanguage } from "@/lib/highlight";
import { cn } from "@/lib/utils";

type Language = "python" | "typescript" | "go" | "rust";

const LANGUAGES = [
  { value: "python", label: "Python" },
  { value: "typescript", label: "TypeScript" },
  { value: "go", label: "Go" },
  { value: "rust", label: "Rust" },
] as const;

const INSTALL: Record<Language, string> = {
  python: "pip install grad-sdk",
  typescript: "npm install @gradiated/grad zod",
  go: "go get github.com/Gradiated/grad/sdks/go@latest",
  // The examples call the crate `grad`, as grad's Rust docs name it.
  rust: [
    "cargo add grad-sdk --rename grad",
    "cargo add schemars serde_json",
    "cargo add serde --features derive",
  ].join("\n"),
};

const ROUTER_CODE: Record<
  Language,
  (model: string, candidates: string[]) => string
> = {
  python: routerPython,
  typescript: routerTypeScript,
  go: routerGo,
  rust: routerRust,
};

const DECISION_CODE: Record<
  Language,
  (model: string, questions: Record<string, DecisionQuestion>) => string
> = {
  python: decisionPython,
  typescript: decisionTypeScript,
  go: decisionGo,
  rust: decisionRust,
};

const Detail = ({
  label,
  className,
  children,
}: {
  label: string;
  className?: string;
  children: ReactNode;
}) => (
  <div className={className}>
    <dt className="text-xs text-muted-foreground">{label}</dt>
    <dd className="mt-1">{children}</dd>
  </div>
);

const Step = ({
  n,
  title,
  children,
}: {
  n: number;
  title: string;
  children: ReactNode;
}) => (
  <li className="space-y-2">
    <p className="text-sm font-medium">
      <span className="mr-2 text-muted-foreground tabular-nums">{n}.</span>
      {title}
    </p>
    {children}
  </li>
);

export const DownloadRunArtifactDialog = ({
  run,
  shape,
  artifact,
  onClose,
}: {
  run: Run;
  shape: ModelShape;
  artifact: Artifact;
  onClose: () => void;
}) => {
  const download = useDownloadArtifact();
  const models = run.evalReport
    ? (extractRouterDiagnostics(run.evalReport)?.candidateBreakdown ?? [])
    : [];
  const questions = Object.entries(
    decisionReportOf(run.evalReport)?.questions ?? {},
  );
  const ref = `${artifact.name}@${artifact.version}`;

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        className="max-h-[90dvh] grid-cols-[minmax(0,1fr)] overflow-y-auto sm:max-w-xl"
        onOpenAutoFocus={(event) => event.preventDefault()}
      >
        <DialogHeader>
          <DialogTitle>Download weights</DialogTitle>
          <DialogDescription>
            Run it on your own infrastructure.
          </DialogDescription>
        </DialogHeader>

        <dl className="grid grid-cols-2 gap-x-6 gap-y-3 border-t pt-4 text-sm">
          <Detail label="Base model">
            <ModelLabel id={runModelId(run)} />
          </Detail>
          <Detail label="Size">
            <span className="tabular-nums">
              {formatBytes(artifact.sizeBytes)}
            </span>
          </Detail>
        </dl>

        {shape === "router" && models.length ? (
          <div className="space-y-2">
            <p className="text-xs text-muted-foreground">Routes between</p>
            <ul className="divide-y rounded-lg border text-sm">
              {models.map((m) => (
                <li
                  key={m.model}
                  className="flex items-center justify-between gap-4 px-3 py-2"
                >
                  <ModelLabel id={m.model} />
                  <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                    {m.routedShare === null
                      ? null
                      : `${formatShare(m.routedShare)} of traffic`}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        ) : null}

        {shape === "decision" && questions.length ? (
          <div className="space-y-2">
            <p className="text-xs text-muted-foreground">Answers</p>
            <ul className="divide-y rounded-lg border text-sm">
              {questions.map(([name, q]) => (
                <li key={name} className="px-3 py-2">
                  {q.text ?? name}
                </li>
              ))}
            </ul>
          </div>
        ) : null}

        <div className="space-y-2">
          <CodeSnippet
            code={`grad artifacts download ${ref} --output ./${artifact.name}`}
            language="bash"
            value="cli"
            options={[{ value: "cli", label: "CLI" }]}
            onValueChange={() => undefined}
            copyText="Copy command"
          />
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Close
          </Button>
          <Button
            disabled={download.isPending}
            onClick={() => download.mutate(artifact.id)}
          >
            <Download className="size-4" />
            {download.isPending ? "Preparing…" : "Download"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

const CodeBlock = ({
  code,
  language,
}: {
  code: string;
  language: HighlightLanguage;
}) => {
  const { state, copy } = useCopyToClipboard();

  return (
    <div className="code-snippet flex min-w-0 items-start overflow-hidden rounded-lg">
      <pre className="max-h-80 min-w-0 flex-1 overflow-auto py-2.5 pl-3 font-mono text-[11px] leading-5">
        <code
          dangerouslySetInnerHTML={{ __html: highlightCode(code, language) }}
        />
      </pre>
      <Button
        variant="ghost"
        size="icon-xs"
        className="m-1.5 shrink-0 text-(--code-muted) hover:bg-white/10 hover:text-(--code-fg)"
        aria-label={state === "copied" ? "Copied" : "Copy"}
        onClick={() => void copy(code)}
      >
        <CopyStateIcon state={state} />
      </Button>
    </div>
  );
};

const LanguageSwitch = ({
  value,
  onChange,
}: {
  value: Language;
  onChange: (value: Language) => void;
}) => (
  <div
    role="radiogroup"
    aria-label="Language"
    className="inline-flex rounded-md bg-muted p-0.5"
  >
    {LANGUAGES.map((l) => (
      <button
        key={l.value}
        type="button"
        role="radio"
        aria-checked={value === l.value}
        onClick={() => onChange(l.value)}
        className={cn(
          "rounded-[5px] px-2 py-1 text-xs transition-colors",
          value === l.value
            ? "bg-background text-foreground shadow-xs"
            : "text-muted-foreground hover:text-foreground",
        )}
      >
        {l.label}
      </button>
    ))}
  </div>
);

export const DeployRunDialog = ({
  run,
  shape,
  deployment,
  onClose,
}: {
  run: Run;
  shape: ModelShape;
  deployment: ArtifactDeployment | null;
  onClose: () => void;
}) => {
  const [lang, setLang] = useState<Language>("python");
  const modelName = usePrivateModelName();
  const name = deployment?.task ?? deployName(run);
  const model = modelName(
    name,
    deployment?.version.is_production === false
      ? deployment.version.name
      : undefined,
  );
  const decision = decisionReportOf(run.evalReport);
  const code =
    shape === "router"
      ? ROUTER_CODE[lang](model, routerCandidates(run))
      : decision
        ? DECISION_CODE[lang](model, decision.questions)
        : null;

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        className="max-h-[90dvh] grid-cols-[minmax(0,1fr)] gap-6 overflow-y-auto sm:max-w-2xl"
        onOpenAutoFocus={(event) => event.preventDefault()}
      >
        <DialogHeader>
          <div className="flex flex-wrap items-center justify-between gap-3 pr-8">
            <DialogTitle>
              {deployment ? `Use ${name}` : `Deploy ${run.name}`}
            </DialogTitle>
            {SHOW_SDK_SNIPPETS ? (
              <LanguageSwitch value={lang} onChange={setLang} />
            ) : null}
          </div>
          <DialogDescription className="sr-only">
            Deploy with the CLI, install the SDK, then call it.
          </DialogDescription>
        </DialogHeader>

        <ol className="space-y-5">
          {deployment ? (
            <Step n={1} title="Deployed">
              <Link
                to="/tasks/$taskId/versions/$versionId"
                params={{
                  taskId: deployment.task,
                  versionId: deployment.version.id,
                }}
                className="flex items-center justify-between gap-3 rounded-lg border px-3 py-2.5 text-sm transition-colors hover:bg-muted"
              >
                <span>
                  <span className="font-medium">{deployment.task}</span>
                  <span className="text-muted-foreground">
                    {" "}
                    · version {deployment.version.name}
                  </span>
                </span>
                <ArrowUpRight className="size-4 shrink-0 text-muted-foreground" />
              </Link>
            </Step>
          ) : (
            <Step n={1} title="Deploy with the CLI">
              <CodeBlock
                code={`grad deploy ${run.id} --model ${name}`}
                language="bash"
              />
            </Step>
          )}
          {SHOW_SDK_SNIPPETS ? (
            <>
              <Step n={2} title="Install the SDK">
                <CodeBlock code={INSTALL[lang]} language="bash" />
              </Step>
              {code ? (
                <Step n={3} title="Call it">
                  <CodeBlock code={code} language={lang} />
                </Step>
              ) : null}
            </>
          ) : null}
        </ol>
      </DialogContent>
    </Dialog>
  );
};
