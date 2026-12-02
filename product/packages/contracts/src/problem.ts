import { z } from "@hono/zod-openapi";

import { SnakeCaseCodeSchema } from "./common.js";
import { IntegrationUsageSchema } from "./workspace-integrations.js";

export const ProblemSchema = z
  .object({
    type: z
      .url()
      .openapi({ example: "https://gradiated.com/problems/validation" }),
    title: z.string().min(1).max(200),
    status: z.number().int().min(400).max(599),
    detail: z.string().min(1).max(2_000),
    code: SnakeCaseCodeSchema,
    request_id: z.string().min(1),
    errors: z
      .array(
        z.object({
          path: z.string().max(500),
          message: z.string().max(500),
        }),
      )
      .max(100)
      .optional(),
    // 409 integration_in_use: what still uses the integration.
    used_by: IntegrationUsageSchema.optional(),
  })
  .openapi("Problem");

export type Problem = z.infer<typeof ProblemSchema>;

export const problemContent = {
  "application/problem+json": {
    schema: ProblemSchema,
  },
} as const;
