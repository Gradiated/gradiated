import { z } from "zod";

import {
  contextMessage,
  hasRecipeContext,
  inlineRecordsMessage,
  MAX_CONTEXT_CHARACTERS,
  MAX_INLINE_RECORDS,
  MCP_REQUEST_LIMIT,
} from "../request-limits.js";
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

const RunRecipeSchema = z.looseObject({
  properties: z.looseObject({
    context_text: z.record(z.string(), z.unknown()),
  }),
});

const constrainInputSchema = ({
  name,
  inputSchema,
}: z.infer<typeof Tool>): ToolDefinition["inputSchema"] => {
  const { properties } = inputSchema;
  if (name === "grad_datasets_push")
    return {
      ...inputSchema,
      properties: {
        ...properties,
        records: {
          ...properties.records,
          maxItems: MAX_INLINE_RECORDS,
          description: inlineRecordsMessage,
        },
      },
    };
  if (hasRecipeContext(name)) {
    const recipe = RunRecipeSchema.parse(properties.recipe);
    return {
      ...inputSchema,
      properties: {
        ...properties,
        recipe: {
          ...recipe,
          properties: {
            ...recipe.properties,
            context_text: {
              ...recipe.properties.context_text,
              maxLength: MAX_CONTEXT_CHARACTERS,
              description: contextMessage,
            },
          },
        },
      },
    };
  }
  return inputSchema;
};

export const trainingTools: ToolDefinition[] = tools.map(
  ({ view, ...tool }) => ({
    ...tool,
    description: `${tool.description} ${MCP_REQUEST_LIMIT}`,
    inputSchema: constrainInputSchema(tool),
    upstream: "training",
    fixed: [],
    outputSchema: { type: "object" },
    ...(view ? { view } : {}),
  }),
);
