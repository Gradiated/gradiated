import { z } from "zod";

import catalog from "./grad-tools.generated.json" with { type: "json" };
import type { ToolDefinition } from "./definitions.js";

const Tool = z.object({
  name: z.string().regex(/^grad_[a-z_]+$/),
  title: z.string(),
  description: z.string(),
  method: z.enum(["get", "post"]),
  path: z.string().regex(/^\/v1\/[a-z_{}\d/-]+$/),
  inputSchema: z.object({
    type: z.literal("object"),
    properties: z.record(z.string(), z.record(z.string(), z.unknown())),
    required: z.array(z.string()),
    additionalProperties: z.literal(false),
  }),
  arguments: z.array(
    z.object({
      name: z.string(),
      field: z.string(),
      location: z.enum(["path", "query", "body", "header"]),
    }),
  ),
  defaults: z.record(z.string(), z.unknown()),
  annotations: z.object({
    readOnlyHint: z.boolean(),
    destructiveHint: z.boolean(),
    idempotentHint: z.boolean(),
    openWorldHint: z.boolean(),
  }),
  view: z.literal("training-curve").optional(),
});

const { tools } = z
  .object({ version: z.literal(1), tools: z.array(Tool) })
  .parse(catalog);

export const trainingTools: ToolDefinition[] = tools.map(
  ({ view, ...tool }) => ({
    ...tool,
    upstream: "training",
    fixed: [],
    outputSchema: { type: "object" },
    ...(view ? { view } : {}),
  }),
);
