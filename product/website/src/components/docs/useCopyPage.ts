import { useState } from "react";
import { markdownPathFor } from "../../pages/DocsPage";

export type CopyMode = "page" | "prompt";

/** Copy a docs page as Markdown, or as a prompt for a coding agent built
    around it. `copied` names what was just copied, for a moment, so the
    control can say so. Shared by the desktop menu and the phone's bar. */
export const useCopyPage = (path: string, title: string) => {
  const [copied, setCopied] = useState<CopyMode | null>(null);

  const copy = async (mode: CopyMode) => {
    try {
      const mdPath = markdownPathFor(path);
      const response = await fetch(mdPath);
      if (!response.ok) throw new Error("No Markdown for this page.");
      const markdown = await response.text();

      const text =
        mode === "page"
          ? markdown
          : [
              `Use the Gradiated documentation for "${title}" to implement this in my repository.`,
              "",
              `Reference: https://gradiated.com${mdPath}`,
              "Full docs index: https://gradiated.com/llms.txt",
              "",
              "Guidelines:",
              "- Inspect my existing codebase first and match its language and conventions.",
              "- Read GRADIATED_API_KEY from the environment (or GRADIATED_PROFILE=local / GRADIATED_BASE_URL for a local or self-hosted server); never hardcode secrets.",
              "- For training runs, run a dry run (`--dry-run --json` or `runs.plan()`) to check estimated tokens and cost before starting training.",
              "",
              "Documentation:",
              "",
              markdown.trim(),
            ].join("\n");

      await navigator.clipboard.writeText(text);
      setCopied(mode);
      window.setTimeout(() => setCopied(null), 1600);
    } catch {
      setCopied(null);
    }
  };

  return { copied, copy };
};
