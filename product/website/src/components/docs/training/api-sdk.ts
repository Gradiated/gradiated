import SAMPLES_MARKDOWN from "./api-samples.md?raw";
import type { SdkLanguage } from "./data";

const FENCES: Record<string, SdkLanguage> = {
  python: "Python",
  ts: "TypeScript",
  go: "Go",
  rust: "Rust",
  bash: "CLI",
};

/* `## operationId` sections, each with one fenced block per language. */
export const parseSamples = (
  markdown: string,
): Record<string, Partial<Record<SdkLanguage, string>>> => {
  const samples: Record<string, Partial<Record<SdkLanguage, string>>> = {};
  for (const section of markdown.split(/^## /m).slice(1)) {
    const [heading = "", ...rest] = section.split("\n");
    const blocks: Partial<Record<SdkLanguage, string>> = {};
    for (const match of rest
      .join("\n")
      .matchAll(/^```(\w+)\n([\s\S]*?)^```$/gm)) {
      const language = FENCES[match[1] ?? ""];
      if (language) blocks[language] = (match[2] ?? "").trimEnd();
    }
    samples[heading.trim()] = blocks;
  }
  return samples;
};

/* The complete call behind each public operation, per SDK and the CLI. grad's
   `check-docs-snippets.py --compile` type-checks every one against the SDK
   sources; a missing language has no wrapper, so the reference shows curl. */
export const SDK_SAMPLES = parseSamples(SAMPLES_MARKDOWN);
