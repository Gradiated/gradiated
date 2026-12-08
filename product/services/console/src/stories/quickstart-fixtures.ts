import { HttpResponse } from "msw";

import { completedRun, datasets, runningRun } from "@/stories/grad-fixtures";
import { toWire } from "@/stories/grad-handlers";

export const GRAD = "/grad-api/v1";

export const wire = (value: unknown) =>
  HttpResponse.json(toWire(value) as Record<string, unknown>);

export const yodaDataset = {
  ...datasets[0]!,
  id: "ds_yoda",
  name: "yoda_sentences",
  rowCount: 720,
};

export const yodaRun = (status: "running" | "completed") => ({
  ...(status === "running" ? runningRun : completedRun),
  id: "run_yoda",
  name: "yoda",
  datasetName: "yoda_sentences",
});

export const yodaTask = {
  id: "00000000-0000-4000-8000-0000000000y0",
  name: "yoda",
  base_model_id: "Qwen/Qwen3-0.6B",
  comparison_model_id: null,
  production_version_id: "storybook-version",
};
