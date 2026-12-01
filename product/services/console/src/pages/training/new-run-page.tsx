import { newIdempotencyKey } from "@gradiated/grad";
import { zodResolver } from "@hookform/resolvers/zod";
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import {
  BookOpen,
  Calculator,
  Check,
  Copy,
  Download,
  ExternalLink,
  LoaderCircle,
  Play,
  RefreshCw,
} from "lucide-react";
import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Controller, useForm, useWatch } from "react-hook-form";

import { OptionSelect } from "@/components/option-select";
import { PlanSummary } from "@/components/training/plan-summary";
import {
  ImportStatusBadge,
  StatusBadge,
} from "@/components/training/status-badge";
import {
  BackLink,
  DetailList,
  SectionCard,
} from "@/components/training/training-ui";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Field,
  FieldDescription,
  FieldError,
  FieldLabel,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import {
  useBaseModels,
  useCreateRun,
  useDatasetLookup,
  useDatasets,
  useImportHuggingFace,
  usePaperImports,
  usePlanRun,
} from "@/hooks/use-grad";
import { useProductContext } from "@/hooks/use-product-context";
import { gradErrorMessage } from "@/lib/grad/errors";
import { formatCost, formatCount } from "@/lib/grad/format";
import { RECIPE_LABEL } from "@/lib/grad/labels";
import {
  distinctReproDatasetName,
  findActivePaperImport,
  findLatestPaperImport,
  hfImportCliCommand,
  initialRunFormFromSearch,
  isPaperDatasetReady,
  isPaperLaunchBlocked,
  isPaperProvenanceReady,
  paperImportTargetName,
  paperReproFromSearch,
  resolvePaperDatasetTarget,
  type NewRunSearch,
  type PaperReproContext,
} from "@/lib/grad/paper-repro";
import {
  DEFAULT_MODEL,
  RECIPE_OPTIONS,
  defaultModelFor,
  modelsForRecipe,
  runFormSchema,
  runRequest,
  usesTeacher,
  type RunForm,
} from "@/lib/grad/run-form";
import type {
  Dataset,
  ImportJob,
  PlanRunRequest,
  PlanRunResponse,
} from "@/lib/grad/types";
import { cn } from "@/lib/utils";
import { ConsolePage } from "@/pages/console-page";

export const NewRunPage = () => {
  const { workspaceId } = useProductContext();
  const search = useSearch({ from: "/_training/training/runs/new" });
  const formKey = [
    workspaceId,
    search.paper ?? "",
    search.dataset ?? "",
    search.model ?? "",
  ].join(":");

  return <NewRunForm key={formKey} search={search} />;
};

const StepHeading = ({
  number,
  children,
}: {
  number: number;
  children: ReactNode;
}) => (
  <span className="flex items-center gap-2.5">
    <span className="grid size-6 place-items-center rounded-full bg-foreground text-xs font-semibold text-background">
      {number}
    </span>
    {children}
  </span>
);

interface Planned {
  request: PlanRunRequest;
  plan: PlanRunResponse;
  idempotencyKey: string;
}

const PaperReproductionCard = ({
  paper,
  targetDatasetName,
  fallbackDatasetName,
  selectedDatasetName,
  existingDataset,
  activeImport,
  latestImport,
  datasetReady,
  datasetsLoading,
  provenanceError,
  importing,
  importError,
  planned,
  stale,
  planning,
  starting,
  onImportHf,
  onSelectVerifiedDataset,
  onRefreshDatasets,
  onStart,
}: {
  paper: PaperReproContext;
  targetDatasetName: string | undefined;
  fallbackDatasetName: string | undefined;
  selectedDatasetName: string | undefined;
  existingDataset: Dataset | undefined;
  activeImport: ImportJob | undefined;
  latestImport: ImportJob | undefined;
  datasetReady: boolean;
  datasetsLoading: boolean;
  provenanceError: unknown;
  importing: boolean;
  importError: unknown;
  planned: Planned | null;
  stale: boolean;
  planning: boolean;
  starting: boolean;
  onImportHf: (datasetName: string) => void;
  onSelectVerifiedDataset: (datasetName: string) => void;
  onRefreshDatasets: () => void;
  onStart: () => void;
}) => {
  const [copiedCli, setCopiedCli] = useState(false);
  const copyTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const provenanceMismatch = Boolean(
    existingDataset &&
    existingDataset.version > 0 &&
    !activeImport &&
    !datasetReady,
  );
  const importTargetName = paperImportTargetName(
    targetDatasetName,
    fallbackDatasetName,
    provenanceMismatch,
  );
  const cliCommand = useMemo(
    () => hfImportCliCommand(paper, importTargetName),
    [paper, importTargetName],
  );

  useEffect(
    () => () => {
      if (copyTimer.current) clearTimeout(copyTimer.current);
    },
    [],
  );

  const copyCli = () => {
    if (!cliCommand || typeof navigator === "undefined" || !navigator.clipboard)
      return;
    void navigator.clipboard.writeText(cliCommand).then(() => {
      setCopiedCli(true);
      if (copyTimer.current) clearTimeout(copyTimer.current);
      copyTimer.current = setTimeout(() => setCopiedCli(false), 1800);
    });
  };

  const failedImport =
    !datasetReady && latestImport?.status === "failed"
      ? latestImport
      : undefined;

  const hfSummary = [
    paper.hfDataset,
    paper.hfConfig ? `config=${paper.hfConfig}` : null,
    paper.hfSplit ? `split=${paper.hfSplit}` : null,
    paper.hfRevision ? `rev=${paper.hfRevision.slice(0, 7)}` : null,
    paper.hfLimit !== undefined ? `limit=${formatCount(paper.hfLimit)}` : null,
  ]
    .filter(Boolean)
    .join(" · ");

  const recipeSettings = [
    paper.epochs !== undefined ? `epochs=${paper.epochs}` : null,
    paper.thinking ? `thinking=${paper.thinking}` : null,
    paper.beta !== undefined ? `beta=${paper.beta}` : null,
    paper.maxQualityDrop !== undefined
      ? `max_quality_drop=${paper.maxQualityDrop}`
      : null,
    paper.pool ? `pool=${paper.pool}` : null,
    paper.temp !== undefined ? `temp=${paper.temp}` : null,
  ]
    .filter(Boolean)
    .join(" · ");

  const details = [
    ...(hfSummary ? [{ label: "Hugging Face dataset", value: hfSummary }] : []),
    ...(targetDatasetName
      ? [{ label: "Workspace dataset", value: targetDatasetName }]
      : []),
    ...(paper.model ? [{ label: "Base model", value: paper.model }] : []),
    ...(recipeSettings
      ? [{ label: "Recipe settings", value: recipeSettings }]
      : []),
    ...(paper.maxCostUsd
      ? [{ label: "Spend cap", value: `$${paper.maxCostUsd}` }]
      : []),
  ];

  return (
    <SectionCard
      className="border-foreground/20"
      title={
        <div className="flex flex-wrap items-center gap-2">
          <BookOpen className="size-4 text-muted-foreground" />
          <span>Paper reproduction: {paper.title}</span>
          {paper.gpu ? <Badge variant="secondary">{paper.gpu}</Badge> : null}
          {paper.recipe ? (
            <Badge variant="outline">{RECIPE_LABEL[paper.recipe]}</Badge>
          ) : null}
        </div>
      }
      description={
        <span className="flex flex-wrap items-center gap-x-4 gap-y-1">
          <span>
            Pre-filled from the Gradiated Paper library. Review the dataset and
            estimate before starting.
          </span>
          {paper.arxiv && paper.arxivUrl ? (
            <a
              href={paper.arxivUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 font-medium text-foreground underline underline-offset-4"
            >
              arXiv:{paper.arxiv}
              <ExternalLink className="size-3" />
            </a>
          ) : null}
          <a
            href={paper.guideUrl}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 font-medium text-foreground underline underline-offset-4"
          >
            Paper guide
            <ExternalLink className="size-3" />
          </a>
        </span>
      }
    >
      {details.length > 0 ? <DetailList items={details} /> : null}

      <div className="mt-4 flex flex-col gap-3 border-t pt-4">
        {datasetsLoading ? (
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            <LoaderCircle className="size-4 animate-spin" />
            Checking workspace datasets…
          </div>
        ) : provenanceError ? (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p role="alert" className="text-sm text-destructive">
              {gradErrorMessage(
                provenanceError,
                "Could not verify existing workspace datasets before importing.",
              )}
            </p>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={onRefreshDatasets}
            >
              <RefreshCw />
              Retry check
            </Button>
          </div>
        ) : activeImport ? (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <ImportStatusBadge status={activeImport.status} />
              <span className="text-muted-foreground">
                Importing{" "}
                <code className="font-mono text-xs text-foreground">
                  {paper.hfDataset}
                </code>{" "}
                into{" "}
                <code className="font-mono text-xs text-foreground">
                  {targetDatasetName ?? paper.datasetName}
                </code>
                … Checking automatically.
              </span>
            </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={onRefreshDatasets}
            >
              <RefreshCw />
              Refresh
            </Button>
          </div>
        ) : datasetReady && existingDataset ? (
          selectedDatasetName !== existingDataset.name ? (
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-sm text-muted-foreground">
                The form currently targets{" "}
                <code className="font-mono text-xs text-foreground">
                  {selectedDatasetName || "another dataset"}
                </code>{" "}
                instead of the verified paper dataset{" "}
                <code className="font-mono text-xs text-foreground">
                  {existingDataset.name}
                </code>
                . Select the verified dataset to estimate or launch this
                reproduction.
              </p>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => onSelectVerifiedDataset(existingDataset.name)}
              >
                Select {existingDataset.name}
              </Button>
            </div>
          ) : (
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2 text-sm">
                <StatusBadge
                  label={`Dataset ready · v${existingDataset.version} · ${formatCount(existingDataset.recordCount)} records`}
                  tone="success"
                />
                {planned && !stale ? (
                  <span className="text-muted-foreground tabular-nums">
                    Estimated {formatCost(planned.plan.estimatedCostUsd)}
                  </span>
                ) : null}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {planned && !stale ? (
                  <Button type="button" disabled={starting} onClick={onStart}>
                    {starting ? (
                      <LoaderCircle className="animate-spin" />
                    ) : (
                      <Play />
                    )}
                    Launch run
                  </Button>
                ) : (
                  <Button type="submit" disabled={planning}>
                    {planning ? (
                      <LoaderCircle className="animate-spin" />
                    ) : (
                      <Calculator />
                    )}
                    Estimate &amp; launch
                  </Button>
                )}
              </div>
            </div>
          )
        ) : paper.hfDataset && importTargetName ? (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-sm text-muted-foreground">
                {provenanceMismatch ? (
                  <>
                    Existing dataset{" "}
                    <code className="font-mono text-xs text-foreground">
                      {targetDatasetName}
                    </code>{" "}
                    does not match this paper&rsquo;s pinned Hugging Face
                    source. Import a clean copy into{" "}
                    <code className="font-mono text-xs text-foreground">
                      {importTargetName}
                    </code>{" "}
                    to reproduce accurately.
                  </>
                ) : (
                  <>
                    Dataset{" "}
                    <code className="font-mono text-xs text-foreground">
                      {importTargetName}
                    </code>{" "}
                    is not in this workspace yet. Import the pinned public
                    dataset directly from Hugging Face to enable one-click
                    launch.
                  </>
                )}
              </p>
              <Button
                type="button"
                disabled={importing}
                onClick={() => onImportHf(importTargetName)}
              >
                {importing ? (
                  <LoaderCircle className="animate-spin" />
                ) : (
                  <Download />
                )}
                {provenanceMismatch
                  ? `Import pinned dataset into ${importTargetName}`
                  : failedImport
                    ? "Retry Hugging Face import"
                    : "Import public dataset from Hugging Face"}
              </Button>
            </div>

            {failedImport ? (
              <p role="alert" className="text-sm text-destructive">
                Previous import failed
                {failedImport.error ? `: ${failedImport.error}` : "."}
              </p>
            ) : null}

            {importError ? (
              <p role="alert" className="text-sm text-destructive">
                {gradErrorMessage(
                  importError,
                  "Could not start the Hugging Face import.",
                )}
              </p>
            ) : null}

            {cliCommand ? (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border bg-muted/40 px-3 py-2">
                <code className="min-w-0 flex-1 overflow-x-auto font-mono text-xs text-foreground">
                  {cliCommand}
                </code>
                <div className="flex shrink-0 items-center gap-1.5">
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={copyCli}
                  >
                    {copiedCli ? <Check /> : <Copy />}
                    {copiedCli ? "Copied" : "Copy CLI"}
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={onRefreshDatasets}
                  >
                    <RefreshCw />
                    Check dataset
                  </Button>
                </div>
              </div>
            ) : null}
          </div>
        ) : null}
      </div>
    </SectionCard>
  );
};

const NewRunForm = ({ search }: { search: NewRunSearch }) => {
  const navigate = useNavigate();
  const paperRepro = useMemo(() => paperReproFromSearch(search), [search]);
  const ids = {
    name: useId(),
    cost: useId(),
    teacher: useId(),
    context: useId(),
    candidates: useId(),
    rubric: useId(),
  };
  const [selectedImportTarget, setSelectedImportTarget] = useState<
    string | undefined
  >(undefined);
  const canonicalDatasetName = paperRepro?.datasetName;
  const fallbackDatasetName = canonicalDatasetName
    ? distinctReproDatasetName(canonicalDatasetName)
    : undefined;
  const datasets = useDatasets();
  const canonicalDatasetLookup = useDatasetLookup(canonicalDatasetName);
  const fallbackDatasetLookup = useDatasetLookup(fallbackDatasetName);
  const paperImportTargets = useMemo(
    () =>
      [canonicalDatasetName, fallbackDatasetName].filter(
        (name): name is string => Boolean(name),
      ),
    [canonicalDatasetName, fallbackDatasetName],
  );
  const imports = usePaperImports(paperImportTargets, Boolean(paperRepro));
  const importHf = useImportHuggingFace();
  const models = useBaseModels();
  const planRun = usePlanRun();
  const createRun = useCreateRun();
  const [verifyingLaunch, setVerifyingLaunch] = useState(false);
  const [planned, setPlanned] = useState<Planned | null>(null);
  const form = useForm<RunForm>({
    resolver: zodResolver(runFormSchema),
    defaultValues: initialRunFormFromSearch(search),
  });
  const values = useWatch({ control: form.control });
  const kind = values.kind ?? "sft";
  const importJobs = imports.data ?? [];
  const resolvedTarget = useMemo(() => {
    if (selectedImportTarget) {
      const dataset =
        selectedImportTarget === fallbackDatasetName
          ? (fallbackDatasetLookup.data ?? undefined)
          : (canonicalDatasetLookup.data ?? undefined);
      return { datasetName: selectedImportTarget, dataset };
    }
    return resolvePaperDatasetTarget(
      canonicalDatasetName,
      canonicalDatasetLookup.data ?? undefined,
      fallbackDatasetName,
      fallbackDatasetLookup.data ?? undefined,
      importJobs,
      paperRepro ?? undefined,
    );
  }, [
    selectedImportTarget,
    canonicalDatasetName,
    canonicalDatasetLookup.data,
    fallbackDatasetName,
    fallbackDatasetLookup.data,
    importJobs,
    paperRepro,
  ]);
  const activeDatasetName = resolvedTarget.datasetName;
  const existingPaperDataset = resolvedTarget.dataset;
  const datasetRows = useMemo(() => {
    const pages = datasets.data?.pages.flatMap((page) => page.data) ?? [];
    if (
      existingPaperDataset &&
      !pages.some((dataset) => dataset.name === existingPaperDataset.name)
    ) {
      return [existingPaperDataset, ...pages];
    }
    return pages;
  }, [datasets.data, existingPaperDataset]);
  const latestPaperImport = useMemo(
    () => findLatestPaperImport(importJobs, activeDatasetName),
    [importJobs, activeDatasetName],
  );
  const activePaperImport = useMemo(
    () => findActivePaperImport(importJobs, activeDatasetName),
    [importJobs, activeDatasetName],
  );
  const provenanceError =
    paperRepro?.hfDataset && canonicalDatasetName
      ? (canonicalDatasetLookup.error ??
        fallbackDatasetLookup.error ??
        imports.error ??
        null)
      : null;
  const provenanceReady = isPaperProvenanceReady(
    paperRepro,
    canonicalDatasetLookup.isSuccess,
    fallbackDatasetLookup.isSuccess,
    imports.isSuccess,
    provenanceError,
  );
  const provenanceLoading = Boolean(
    paperRepro?.hfDataset &&
    canonicalDatasetName &&
    (canonicalDatasetLookup.isPending ||
      fallbackDatasetLookup.isPending ||
      imports.isPending ||
      (Boolean(provenanceError) &&
        (canonicalDatasetLookup.isFetching ||
          fallbackDatasetLookup.isFetching ||
          imports.isFetching))),
  );
  const paperDatasetReady =
    provenanceReady &&
    isPaperDatasetReady(
      existingPaperDataset,
      importJobs,
      paperRepro ?? undefined,
    );

  const refetchedImportId = useRef<string | null>(null);
  useEffect(() => {
    if (
      latestPaperImport?.status === "completed" &&
      refetchedImportId.current !== latestPaperImport.id
    ) {
      refetchedImportId.current = latestPaperImport.id;
      void canonicalDatasetLookup.refetch();
      void fallbackDatasetLookup.refetch();
      void datasets.refetch();
    }
  }, [
    latestPaperImport,
    canonicalDatasetLookup,
    fallbackDatasetLookup,
    datasets,
  ]);

  useEffect(() => {
    if (!paperDatasetReady || !existingPaperDataset) return;
    if (
      !form.getFieldState("dataset").isDirty &&
      form.getValues("dataset") !== existingPaperDataset.name
    ) {
      form.setValue("dataset", existingPaperDataset.name, {
        shouldValidate: true,
      });
    }
  }, [paperDatasetReady, existingPaperDataset, form]);

  const recipeModels = modelsForRecipe(models.data ?? [], kind);
  const recipeDefault = defaultModelFor(models.data ?? [], kind);
  const current = useMemo(() => {
    const parsed = runFormSchema.safeParse(values);

    return parsed.success ? JSON.stringify(runRequest(parsed.data)) : null;
  }, [values]);
  const stale = planned !== null && JSON.stringify(planned.request) !== current;

  const paperDatasetMismatch = Boolean(
    paperRepro?.hfDataset &&
    paperDatasetReady &&
    existingPaperDataset &&
    values.dataset !== existingPaperDataset.name,
  );
  const paperLaunchBlocked = isPaperLaunchBlocked(
    paperRepro,
    existingPaperDataset,
    paperDatasetReady,
    values.dataset,
  );

  const estimate = form.handleSubmit((data) => {
    if (
      isPaperLaunchBlocked(
        paperRepro,
        existingPaperDataset,
        paperDatasetReady,
        data.dataset,
      )
    ) {
      return;
    }
    const request = runRequest(data);
    setPlanned(null);
    planRun.mutate(request, {
      onSuccess: (plan) =>
        setPlanned({ request, plan, idempotencyKey: newIdempotencyKey() }),
    });
  });

  const start = async () => {
    if (
      !planned ||
      stale ||
      verifyingLaunch ||
      createRun.isPending ||
      paperLaunchBlocked ||
      isPaperLaunchBlocked(
        paperRepro,
        existingPaperDataset,
        paperDatasetReady,
        planned.request.dataset,
      )
    ) {
      return;
    }

    if (paperRepro?.hfDataset) {
      setVerifyingLaunch(true);
      try {
        const lookup =
          planned.request.dataset === fallbackDatasetName
            ? fallbackDatasetLookup
            : canonicalDatasetLookup;
        const [datasetRes, importsRes] = await Promise.all([
          lookup.refetch(),
          imports.refetch(),
        ]);
        const freshDataset = datasetRes.data ?? undefined;
        const freshImports = importsRes.data ?? [];
        const freshReady =
          !datasetRes.error &&
          !importsRes.error &&
          isPaperDatasetReady(freshDataset, freshImports, paperRepro);
        if (
          isPaperLaunchBlocked(
            paperRepro,
            freshDataset,
            freshReady,
            planned.request.dataset,
          )
        ) {
          setPlanned(null);
          return;
        }
      } finally {
        setVerifyingLaunch(false);
      }
    }

    createRun.mutate(
      { request: planned.request, idempotencyKey: planned.idempotencyKey },
      {
        onSuccess: (run) =>
          void navigate({
            to: "/training/runs/$runId",
            params: { runId: run.id },
          }),
      },
    );
  };

  const triggerPaperHfImport = (datasetName: string) => {
    if (!paperRepro?.hfDataset || !provenanceReady) return;
    setSelectedImportTarget(datasetName);
    if (form.getValues("dataset") !== datasetName) {
      form.setValue("dataset", datasetName, { shouldValidate: true });
    }
    importHf.mutate({
      dataset: datasetName,
      repo: paperRepro.hfDataset,
      config: paperRepro.hfConfig,
      split: paperRepro.hfSplit,
      revision: paperRepro.hfRevision,
      limit: paperRepro.hfLimit,
    });
  };

  const errors = form.formState.errors;

  return (
    <ConsolePage
      page="training"
      title={paperRepro ? `Reproduce ${paperRepro.title}` : "New training run"}
      description="Choose a dataset and a recipe, check the estimate, then start the run. Nothing is billed until it starts."
      back={<BackLink to="/training/runs">Training runs</BackLink>}
    >
      <form className="space-y-5" onSubmit={estimate} noValidate>
        {paperRepro ? (
          <PaperReproductionCard
            paper={paperRepro}
            targetDatasetName={activeDatasetName}
            fallbackDatasetName={fallbackDatasetName}
            selectedDatasetName={values.dataset}
            existingDataset={existingPaperDataset}
            activeImport={activePaperImport}
            latestImport={latestPaperImport}
            datasetReady={paperDatasetReady}
            datasetsLoading={provenanceLoading}
            provenanceError={provenanceError}
            importing={importHf.isPending}
            importError={importHf.error}
            planned={planned}
            stale={stale}
            planning={planRun.isPending}
            starting={verifyingLaunch || createRun.isPending}
            onImportHf={triggerPaperHfImport}
            onSelectVerifiedDataset={(datasetName) =>
              form.setValue("dataset", datasetName, {
                shouldValidate: true,
                shouldDirty: true,
              })
            }
            onRefreshDatasets={() => {
              void canonicalDatasetLookup.refetch();
              void fallbackDatasetLookup.refetch();
              void datasets.refetch();
              void imports.refetch();
            }}
            onStart={() => void start()}
          />
        ) : null}

        <SectionCard title={<StepHeading number={1}>Dataset</StepHeading>}>
          {datasets.isPending ? (
            <Skeleton className="h-9 w-full" />
          ) : datasetRows.length ? (
            <Field data-invalid={Boolean(errors.dataset)}>
              <Controller
                control={form.control}
                name="dataset"
                render={({ field }) => (
                  <OptionSelect
                    label="Dataset"
                    placeholder="Choose a dataset"
                    value={field.value}
                    options={datasetRows.map((dataset) => ({
                      value: dataset.name,
                      label: `${dataset.name} · v${dataset.version} · ${formatCount(dataset.recordCount)} records`,
                    }))}
                    onValueChange={(name) => {
                      field.onChange(name);
                      if (!form.getFieldState("name").isDirty)
                        form.setValue(
                          "name",
                          `${name}-${form.getValues("kind")}`,
                        );
                    }}
                    className="w-full bg-card"
                  />
                )}
              />
              {errors.dataset ? <FieldError errors={[errors.dataset]} /> : null}
              <FieldDescription>
                The run trains on the dataset's current version.
              </FieldDescription>
            </Field>
          ) : (
            <p className="text-sm text-muted-foreground">
              No datasets yet.{" "}
              <Link
                to="/training/datasets"
                className="font-medium text-foreground underline underline-offset-4"
              >
                Import one
              </Link>{" "}
              to start training.
            </p>
          )}
        </SectionCard>

        <SectionCard title={<StepHeading number={2}>Recipe</StepHeading>}>
          <div className="space-y-6">
            <fieldset>
              <legend className="sr-only">Recipe</legend>
              <div className="grid gap-2 sm:grid-cols-2">
                {RECIPE_OPTIONS.map((option) => (
                  <label
                    key={option.value}
                    className={cn(
                      "flex cursor-pointer gap-3 rounded-lg border bg-card p-3 text-sm transition-colors hover:bg-muted/40",
                      kind === option.value &&
                        "border-foreground ring-1 ring-foreground",
                    )}
                  >
                    <input
                      type="radio"
                      value={option.value}
                      className="mt-1 accent-foreground"
                      {...form.register("kind", {
                        onChange: () => {
                          form.setValue("model", DEFAULT_MODEL);
                          if (
                            !form.getFieldState("name").isDirty &&
                            form.getValues("dataset")
                          )
                            form.setValue(
                              "name",
                              `${form.getValues("dataset")}-${option.value}`,
                            );
                        },
                      })}
                    />
                    <span>
                      <span className="font-medium">{option.label}</span>
                      <span className="mt-0.5 block text-xs text-muted-foreground">
                        {option.description}
                      </span>
                    </span>
                  </label>
                ))}
              </div>
            </fieldset>

            <div className="grid gap-5 sm:grid-cols-2">
              <Field>
                <FieldLabel>Base model</FieldLabel>
                <Controller
                  control={form.control}
                  name="model"
                  render={({ field }) => {
                    const hasSelectedModel =
                      field.value === DEFAULT_MODEL ||
                      recipeModels.some((model) => model.id === field.value);

                    return (
                      <OptionSelect
                        label="Base model"
                        value={field.value}
                        disabled={models.isPending}
                        options={[
                          {
                            value: DEFAULT_MODEL,
                            label: recipeDefault
                              ? `Recipe default (${recipeDefault})`
                              : "Recipe default",
                          },
                          ...(!hasSelectedModel && field.value
                            ? [{ value: field.value, label: field.value }]
                            : []),
                          ...recipeModels.map((model) => ({
                            value: model.id,
                            label: model.id,
                          })),
                        ]}
                        onValueChange={field.onChange}
                        className="w-full bg-card"
                      />
                    );
                  }}
                />
              </Field>
              <Field data-invalid={Boolean(errors.name)}>
                <FieldLabel htmlFor={ids.name}>Run name</FieldLabel>
                <Input
                  id={ids.name}
                  autoComplete="off"
                  data-1p-ignore="true"
                  maxLength={64}
                  placeholder="support-sft"
                  {...form.register("name")}
                />
                {errors.name ? <FieldError errors={[errors.name]} /> : null}
              </Field>
              <Field data-invalid={Boolean(errors.maxCostUsd)}>
                <FieldLabel htmlFor={ids.cost}>
                  Cost cap (USD, optional)
                </FieldLabel>
                <Input
                  id={ids.cost}
                  inputMode="decimal"
                  autoComplete="off"
                  placeholder="No cap"
                  {...form.register("maxCostUsd")}
                />
                {errors.maxCostUsd ? (
                  <FieldError errors={[errors.maxCostUsd]} />
                ) : (
                  <FieldDescription>
                    The run stops with a checkpoint at the cap; you can resume
                    it.
                  </FieldDescription>
                )}
              </Field>
              {usesTeacher(kind) ? (
                <Field>
                  <FieldLabel htmlFor={ids.teacher}>Teacher model</FieldLabel>
                  <Input
                    id={ids.teacher}
                    autoComplete="off"
                    placeholder="qwen3-32b"
                    {...form.register("teacher")}
                  />
                </Field>
              ) : null}
              {kind === "router" ? (
                <>
                  <Field>
                    <FieldLabel htmlFor={ids.candidates}>
                      Candidate models (optional)
                    </FieldLabel>
                    <Input
                      id={ids.candidates}
                      autoComplete="off"
                      placeholder="Found in your records when empty"
                      {...form.register("candidates")}
                    />
                    <FieldDescription>
                      Separate model IDs with commas.
                    </FieldDescription>
                  </Field>
                  <Field>
                    <FieldLabel htmlFor={ids.rubric}>
                      Score name (optional)
                    </FieldLabel>
                    <Input
                      id={ids.rubric}
                      autoComplete="off"
                      placeholder="resolved"
                      {...form.register("rubric")}
                    />
                  </Field>
                </>
              ) : null}
            </div>
            {kind === "cartridge" ? (
              <Field>
                <FieldLabel htmlFor={ids.context}>
                  Context to compress
                </FieldLabel>
                <Textarea
                  id={ids.context}
                  rows={5}
                  placeholder="Paste the document the cartridge should carry."
                  {...form.register("contextText")}
                />
              </Field>
            ) : null}
          </div>
        </SectionCard>

        <SectionCard
          title={<StepHeading number={3}>Estimate and start</StepHeading>}
          description="grad checks the dataset against the recipe and prices the run before anything is billed."
          actions={
            <Button
              type="submit"
              variant="outline"
              disabled={planRun.isPending || paperLaunchBlocked}
            >
              {planRun.isPending ? (
                <LoaderCircle className="animate-spin" />
              ) : (
                <Calculator />
              )}
              {planned ? "Estimate again" : "Estimate cost"}
            </Button>
          }
        >
          {paperLaunchBlocked ? (
            <p className="text-sm text-muted-foreground">
              {paperDatasetMismatch && existingPaperDataset
                ? `Select the verified paper dataset (${existingPaperDataset.name}) before estimating or launching this reproduction.`
                : "Import and verify the pinned paper dataset above before estimating or launching this reproduction."}
            </p>
          ) : planRun.error ? (
            <p role="alert" className="text-sm text-destructive">
              {gradErrorMessage(planRun.error, "Could not plan the run.")}
            </p>
          ) : planned ? (
            <div className={cn(stale && "opacity-50")}>
              <PlanSummary plan={planned.plan} />
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">No estimate yet.</p>
          )}

          {stale ? (
            <p className="mt-4 text-sm text-muted-foreground">
              The settings changed since this estimate. Estimate again to start.
            </p>
          ) : null}
          {createRun.error ? (
            <p role="alert" className="mt-4 text-sm text-destructive">
              {gradErrorMessage(createRun.error, "Could not start the run.")}
            </p>
          ) : null}

          <div className="mt-5 flex justify-end border-t pt-5">
            <Button
              type="button"
              disabled={
                !planned ||
                stale ||
                verifyingLaunch ||
                createRun.isPending ||
                paperLaunchBlocked
              }
              onClick={() => void start()}
            >
              {verifyingLaunch || createRun.isPending ? (
                <LoaderCircle className="animate-spin" />
              ) : (
                <Play />
              )}
              Start run
            </Button>
          </div>
        </SectionCard>
      </form>
    </ConsolePage>
  );
};
