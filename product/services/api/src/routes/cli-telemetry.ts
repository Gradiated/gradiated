import { cliTelemetryPayloadSchema } from "@gradiated/analytics";
import { problemContent } from "@gradiated/contracts";
import { createRoute, type OpenAPIHono, z } from "@hono/zod-openapi";

import type { ApiEnvironment } from "../types.js";

const CliTelemetryResponseSchema = z
  .object({ status: z.literal("accepted") })
  .openapi("CliTelemetryResponse");

const ingestCliTelemetryRoute = createRoute({
  hide: true,
  method: "post",
  path: "/api/v1/cli/telemetry",
  operationId: "ingestCliTelemetry",
  tags: ["Telemetry"],
  request: {
    body: {
      required: true,
      content: { "application/json": { schema: cliTelemetryPayloadSchema } },
    },
  },
  responses: {
    202: {
      description: "The anonymous CLI telemetry event was accepted.",
      content: { "application/json": { schema: CliTelemetryResponseSchema } },
    },
    422: {
      description: "The telemetry payload is invalid.",
      content: problemContent,
    },
  },
});

export const registerCliTelemetryRoutes = (
  app: OpenAPIHono<ApiEnvironment>,
): void => {
  app.openapi(ingestCliTelemetryRoute, (context) => {
    const payload = context.req.valid("json");

    context
      .get("analytics")
      ?.trackAnonymous(
        payload.install_id,
        payload.event,
        payload.properties,
        payload.event_id,
      );

    return context.json({ status: "accepted" as const }, 202);
  });
};
