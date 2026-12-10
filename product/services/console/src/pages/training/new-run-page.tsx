import { useSearch } from "@tanstack/react-router";
import { BookOpen, ExternalLink, Terminal } from "@/components/pixel-icons";
import { useState } from "react";

import { CodeSnippet } from "@/components/code-snippet";
import { startRunSnippet } from "@/components/training/cli-command-dialogs";
import { BackLink, SectionCard } from "@/components/training/training-ui";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { RECIPE_LABEL } from "@/lib/grad/labels";
import { paperCliCommand, paperReproFromSearch } from "@/lib/grad/paper-repro";
import { ConsolePage } from "@/pages/console-page";

type RunQuickstartTab = "cli" | "python-managed" | "python-interactive";

export const NewRunPage = () => {
  const search = useSearch({ from: "/_training/training/runs/new" });
  const paper = paperReproFromSearch(search);
  const [tab, setTab] = useState<RunQuickstartTab>("cli");

  const snippet = startRunSnippet(tab, {
    dataset: search.dataset ?? paper?.datasetName,
    recipe: paper?.recipe,
    model: search.model ?? paper?.model,
  });
  const paperCommand = paper ? paperCliCommand(paper) : null;
  const continuingFrom = !paper && search.model ? search.model : null;

  return (
    <ConsolePage
      page="training"
      title={
        paper
          ? `Reproduce ${paper.title}`
          : continuingFrom
            ? "Continue training"
            : "Start a run"
      }
      description={
        continuingFrom
          ? `Starts from ${continuingFrom} with a fresh optimizer. Works for SFT and DPO runs.`
          : "Launch managed training runs and interactive post-training loops directly from the grad CLI or Python SDK."
      }
      back={<BackLink to="/training/runs">Runs</BackLink>}
    >
      <div className="space-y-5">
        {paper && paperCommand ? (
          <SectionCard
            title={
              <span className="inline-flex items-center gap-2">
                <BookOpen className="size-4 text-muted-foreground" />
                <span>{paper.title}</span>
                {paper.recipe ? (
                  <Badge variant="outline">{RECIPE_LABEL[paper.recipe]}</Badge>
                ) : null}
              </span>
            }
            description={
              paper.hfDataset
                ? `Reproduce with ${paper.hfDataset}${paper.gpu ? ` on ${paper.gpu}` : ""}.`
                : "Run the pinned reproduction recipe with the grad CLI."
            }
            actions={
              paper.arxivUrl ? (
                <Button asChild variant="outline" size="sm">
                  <a
                    href={paper.arxivUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    Paper
                    <ExternalLink />
                  </a>
                </Button>
              ) : null
            }
          >
            <CodeSnippet
              value="paper"
              onValueChange={() => {}}
              options={[{ value: "paper", label: "Reproduction CLI" }]}
              code={paperCommand}
              language="bash"
              copyText="Copy reproduction command"
            />
          </SectionCard>
        ) : null}

        <SectionCard
          title={
            <span className="inline-flex items-center gap-2">
              <Terminal className="size-4 text-muted-foreground" />
              <span>CLI & Python SDK quick start</span>
            </span>
          }
          description="Authenticate with `grad login` or set `GRADIATED_API_KEY`, then launch a managed recipe run or an interactive trainer."
        >
          <CodeSnippet
            value={tab}
            onValueChange={setTab}
            options={[
              { value: "cli", label: "CLI" },
              { value: "python-managed", label: "Python (Managed)" },
              { value: "python-interactive", label: "Python (Interactive)" },
            ]}
            code={snippet.code}
            language={snippet.language}
            copyText="Copy command"
          />
        </SectionCard>
      </div>
    </ConsolePage>
  );
};
