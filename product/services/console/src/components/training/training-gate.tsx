import { Link, Navigate, useLocation } from "@tanstack/react-router";
import {
  ArrowRight,
  BookOpen,
  Check,
  Copy,
  ExternalLink,
  Terminal,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";

import { DetailList, SectionCard } from "@/components/training/training-ui";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useTrainingAvailable } from "@/lib/grad/config";
import { RECIPE_LABEL } from "@/lib/grad/labels";
import {
  paperCliCommand,
  paperReproFromSearch,
  parseNewRunSearch,
  type PaperReproContext,
} from "@/lib/grad/paper-repro";
import { nextPath, POST_TRAINING_JOURNEY } from "@/lib/login-search";
import { ConsolePage } from "@/pages/console-page";

const PaperTrainingGatedFallback = ({
  paper,
  from,
}: {
  paper: PaperReproContext;
  from: string | undefined;
}) => {
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cliCommand = useMemo(() => paperCliCommand(paper), [paper]);

  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );

  const copyCommand = () => {
    if (!cliCommand || typeof navigator === "undefined" || !navigator.clipboard)
      return;
    void navigator.clipboard.writeText(cliCommand).then(() => {
      setCopied(true);
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => setCopied(false), 1800);
    });
  };

  const details = [
    ...(paper.hfDataset
      ? [{ label: "Hugging Face dataset", value: paper.hfDataset }]
      : []),
    ...(paper.model ? [{ label: "Base model", value: paper.model }] : []),
    ...(paper.gpu ? [{ label: "Compute", value: paper.gpu }] : []),
    ...(paper.maxCostUsd
      ? [{ label: "Spend cap", value: `$${paper.maxCostUsd}` }]
      : []),
  ];

  return (
    <ConsolePage
      page="training"
      title={`Reproduce ${paper.title}`}
      description="Managed Console training is currently in early access for this workspace. Request access or run the exact same open-source grad recipe locally or on your own cluster."
    >
      <div className="space-y-5">
        <SectionCard
          title={
            <div className="flex flex-wrap items-center gap-2">
              <BookOpen className="size-4 text-muted-foreground" />
              <span>Managed training is not enabled yet</span>
              {paper.recipe ? (
                <Badge variant="outline">{RECIPE_LABEL[paper.recipe]}</Badge>
              ) : null}
            </div>
          }
          description="One-click Console runs require managed training access on your workspace. Nothing has been started or billed."
        >
          {details.length > 0 ? <DetailList items={details} /> : null}

          <div className="mt-4 flex flex-wrap items-center gap-2 border-t pt-4">
            <Button asChild>
              <Link
                to="/onboarding"
                search={{
                  journey: POST_TRAINING_JOURNEY,
                  ...(from ? { from } : {}),
                }}
              >
                Request managed training access
                <ArrowRight />
              </Link>
            </Button>
            <Button asChild variant="outline">
              <a href={paper.guideUrl} target="_blank" rel="noreferrer">
                Read paper guide
                <ExternalLink />
              </a>
            </Button>
            {paper.arxiv && paper.arxivUrl ? (
              <Button asChild variant="ghost">
                <a href={paper.arxivUrl} target="_blank" rel="noreferrer">
                  arXiv:{paper.arxiv}
                  <ExternalLink />
                </a>
              </Button>
            ) : null}
          </div>
        </SectionCard>

        {cliCommand ? (
          <SectionCard
            title={
              <div className="flex items-center gap-2">
                <Terminal className="size-4 text-muted-foreground" />
                <span>Run now with open-source grad CLI</span>
              </div>
            }
            description="grad is MIT-licensed and self-hostable. Run this exact reproduction command against grad local up or your own cluster."
          >
            <div className="flex flex-wrap items-start justify-between gap-2 rounded-md border bg-muted/40 p-3">
              <code className="min-w-0 flex-1 overflow-x-auto font-mono text-xs leading-relaxed text-foreground">
                {cliCommand}
              </code>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={copyCommand}
              >
                {copied ? <Check /> : <Copy />}
                {copied ? "Copied" : "Copy command"}
              </Button>
            </div>
          </SectionCard>
        ) : null}
      </div>
    </ConsolePage>
  );
};

// Off (or still loading flags): nothing renders, so no token is minted and
// nothing calls grad.
export const TrainingGate = ({ children }: { children: ReactNode }) => {
  const available = useTrainingAvailable();
  const location = useLocation();

  if (available === "loading") return null;
  if (!available) {
    if (location.pathname === "/training/runs/new") {
      const paper = paperReproFromSearch(
        parseNewRunSearch(
          Object.fromEntries(new URLSearchParams(location.searchStr)),
        ),
      );
      if (paper) {
        return (
          <PaperTrainingGatedFallback
            paper={paper}
            from={nextPath(location.href)}
          />
        );
      }
    }
    return <Navigate to="/" replace />;
  }

  return children;
};
