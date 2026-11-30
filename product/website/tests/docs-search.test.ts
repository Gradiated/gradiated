import { describe, expect, it } from "vitest";

import { buildSnippet, searchEntries } from "../src/components/docs/DocsSearch";

const CORPUS = [
  {
    group: "Training",
    path: "/docs/training/checkpoints/#checkpoint",
    title: "Checkpoints",
    heading: "Checkpoint",
    text: "Save and resume training checkpoints across runs.",
  },
  {
    group: "Training",
    path: "/docs/training/checkpoints/#checkpointing-schedule",
    title: "Training guide",
    heading: "Checkpointing schedule",
    text: "Configure how frequently weights are persisted.",
  },
  {
    group: "Training",
    path: "/docs/training/overview/#checkpoints",
    title: "Checkpoints",
    heading: "Retention",
    text: "Expired snapshots are cleaned up automatically.",
  },
  {
    group: "Training",
    path: "/docs/training/overview/#resume",
    title: "Getting started",
    heading: "Resume a run",
    text: "Pass a checkpoint id to continue from saved weights.",
  },
  {
    group: "Errors",
    path: "/docs/training/errors/#checkpoint_expired",
    title: "Errors",
    heading: "checkpoint_expired",
    text: "410 The requested checkpoint has expired and can no longer be resumed.",
  },
  {
    group: "Training",
    path: "/docs/training/verifiers/",
    title: "Verifiers",
    heading: "Writing verifiers",
    text: "Score model rollouts with deterministic Python verifiers.",
  },
  {
    group: "Training",
    path: "/docs/training/multimodal/",
    title: "Multimodal training",
    heading: "Multimodal datasets",
    text: "Train vision-language models on image and text inputs.",
  },
  {
    group: "Training",
    path: "/docs/training/distillation/",
    title: "Distillation",
    heading: "On-policy distillation",
    text: "Match a teacher distribution using student rollouts.",
  },
  {
    group: "Reference",
    path: "/docs/training/api/#sample-stream",
    title: "Streaming API",
    heading: "sample_stream",
    text: "Consume live rollout tokens over sample_stream events.",
  },
  {
    group: "CLI",
    path: "/docs/training/cli/#grad-doctor",
    title: "CLI reference",
    heading: "grad doctor",
    text: "Diagnose local profile, Docker, and connectivity issues.",
  },
  {
    group: "Serving",
    path: "/docs/inference/vllm/#sampler",
    title: "Inference",
    heading: "vLLM sampler",
    text: "Tune temperature and top-p in the vLLM sampler.",
  },
  {
    group: "Training",
    path: "/docs/training/rl/",
    title: "RL training",
    heading: "RL",
    text: "Reinforcement learning with verifiable rewards.",
  },
  {
    group: "Training",
    path: "/docs/training/rl/#rlhf",
    title: "RL training",
    heading: "RLHF",
    text: "Reinforcement learning from human feedback.",
  },
  {
    group: "Training",
    path: "/docs/training/sft/",
    title: "Supervised fine-tuning",
    heading: "SFT",
    text: "Supervised fine-tuning on curated demonstrations.",
  },
  {
    group: "Training",
    path: "/docs/training/kl/",
    title: "Regularization",
    heading: "KL penalty",
    text: "Set kl_coef to bound divergence from the reference policy.",
  },
  {
    group: "Reference",
    path: "/docs/inference/curl/",
    title: "HTTP basics",
    heading: "Quick request",
    text: "Use curl against the base URL to set soft timeouts for all workflows.",
  },
  {
    group: "Reference",
    path: "/docs/training/api/#create-run",
    title: "Training API",
    heading: "POST /v1/runs",
    text: "Call createRun to launch a new LoRA training job.",
  },
];

describe("docs fuzzy search", () => {
  it("ranks exact and prefix matches as heading > title > text", () => {
    const results = searchEntries(CORPUS, "checkpoint");
    const paths = results.map((entry) => entry.path);

    const exactHeading = paths.indexOf(
      "/docs/training/checkpoints/#checkpoint",
    );
    const prefixHeading = paths.indexOf(
      "/docs/training/checkpoints/#checkpointing-schedule",
    );
    const titleMatch = paths.indexOf("/docs/training/overview/#checkpoints");
    const textMatch = paths.indexOf("/docs/training/overview/#resume");

    expect(exactHeading).toBe(0);
    expect(prefixHeading).toBeGreaterThan(exactHeading);
    expect(titleMatch).toBeGreaterThan(prefixHeading);
    expect(textMatch).toBeGreaterThan(titleMatch);
  });

  it("ranks exact/prefix matches strictly above fuzzy typo matches", () => {
    const entries = [
      {
        group: "Docs",
        path: "/docs/fuzzy-heading",
        title: "Training",
        heading: "Verifiers",
        text: "Score rollouts with verifiers.",
      },
      {
        group: "Docs",
        path: "/docs/exact-body",
        title: "Notes",
        heading: "Typo note",
        text: "Literal mention of verifers in text.",
      },
    ];

    const results = searchEntries(entries, "verifers");
    expect(results.map((entry) => entry.path)).toEqual([
      "/docs/exact-body",
      "/docs/fuzzy-heading",
    ]);
  });

  it("tolerates 1-2 character typos on words of 4+ / 7+ characters", () => {
    expect(searchEntries(CORPUS, "chkpoint")[0]?.path).toBe(
      "/docs/training/checkpoints/#checkpoint",
    );
    expect(searchEntries(CORPUS, "verifers")[0]?.path).toBe(
      "/docs/training/verifiers/",
    );
    expect(searchEntries(CORPUS, "multimdal")[0]?.path).toBe(
      "/docs/training/multimodal/",
    );
    expect(searchEntries(CORPUS, "distilation")[0]?.path).toBe(
      "/docs/training/distillation/",
    );
    expect(searchEntries(CORPUS, "vllm smpler")[0]?.path).toBe(
      "/docs/inference/vllm/#sampler",
    );
  });

  it("splits snake_case, camelCase, kebab-case, and paths cleanly", () => {
    expect(searchEntries(CORPUS, "sample stream")[0]?.path).toBe(
      "/docs/training/api/#sample-stream",
    );
    expect(searchEntries(CORPUS, "sample_stream")[0]?.path).toBe(
      "/docs/training/api/#sample-stream",
    );
    expect(searchEntries(CORPUS, "sampleStream")[0]?.path).toBe(
      "/docs/training/api/#sample-stream",
    );
    expect(searchEntries(CORPUS, "grad doctor")[0]?.path).toBe(
      "/docs/training/cli/#grad-doctor",
    );
    expect(searchEntries(CORPUS, "grad-doctor")[0]?.path).toBe(
      "/docs/training/cli/#grad-doctor",
    );
    expect(searchEntries(CORPUS, "checkpoint_expired")[0]?.path).toBe(
      "/docs/training/errors/#checkpoint_expired",
    );
    expect(searchEntries(CORPUS, "create run")[0]?.path).toBe(
      "/docs/training/api/#create-run",
    );
    expect(searchEntries(CORPUS, "createRun")[0]?.path).toBe(
      "/docs/training/api/#create-run",
    );
    expect(searchEntries(CORPUS, "/v1/runs")[0]?.path).toBe(
      "/docs/training/api/#create-run",
    );
    expect(searchEntries(CORPUS, "vLLM")[0]?.path).toBe(
      "/docs/inference/vllm/#sampler",
    );
    expect(searchEntries(CORPUS, "LoRA")[0]?.path).toBe(
      "/docs/training/api/#create-run",
    );
  });

  it("keeps short queries tight without noisy fuzzy or mid-word matches", () => {
    const rlPaths = searchEntries(CORPUS, "rl").map((entry) => entry.path);
    expect(rlPaths[0]).toBe("/docs/training/rl/");
    expect(rlPaths).toContain("/docs/training/rl/#rlhf");
    expect(rlPaths).not.toContain("/docs/inference/curl/");

    const sftPaths = searchEntries(CORPUS, "sft").map((entry) => entry.path);
    expect(sftPaths).toEqual(["/docs/training/sft/"]);

    const klPaths = searchEntries(CORPUS, "kl").map((entry) => entry.path);
    expect(klPaths).toEqual(["/docs/training/kl/"]);
  });

  it("never crashes on empty, whitespace, or regex-special queries", () => {
    for (const query of [
      "",
      "   \t\n ",
      "[foo](bar)",
      "c++",
      "*?",
      "a(b|c)$^\\",
    ]) {
      expect(() => searchEntries(CORPUS, query)).not.toThrow();
    }
    expect(searchEntries(CORPUS, "")).toEqual([]);
    expect(searchEntries(CORPUS, "   ")).toEqual([]);
    expect(searchEntries(CORPUS, "*?")).toEqual([]);
  });
});

describe("docs search snippets", () => {
  it("highlights matched terms even at the start of text", () => {
    const parts = buildSnippet("Checkpoint weights every 100 steps.", [
      "checkpoint",
    ]);
    expect(parts[0]).toEqual({ text: "Checkpoint", match: true });
    expect(parts[1]).toEqual({
      text: " weights every 100 steps.",
      match: false,
    });
  });

  it("falls back to the beginning of text when terms only matched elsewhere", () => {
    const parts = buildSnippet(
      "Expired snapshots are cleaned up automatically.",
      ["checkpoint"],
    );
    expect(parts).toEqual([
      {
        text: "Expired snapshots are cleaned up automatically.",
        match: false,
      },
    ]);
  });

  it("handles regex special characters and empty term lists safely", () => {
    expect(
      buildSnippet("Use c++ or [foo](bar) safely.", ["[foo](bar)", "c++"]),
    ).toEqual([
      { text: "Use ", match: false },
      { text: "c++", match: true },
      { text: " or ", match: false },
      { text: "[foo](bar)", match: true },
      { text: " safely.", match: false },
    ]);
    expect(buildSnippet("Plain text.", [])).toEqual([
      { text: "Plain text.", match: false },
    ]);
  });
});
