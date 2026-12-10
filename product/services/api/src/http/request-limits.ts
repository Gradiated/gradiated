import { rateLimiter } from "hono-rate-limiter";

import type { ApiEnvironment } from "../types.js";
import { problemResponse, problems } from "./problems.js";

export const apiRateLimit = (
  limit = 300,
  skipPaths: readonly string[] = ["/api/webhooks/stripe"],
) =>
  rateLimiter<ApiEnvironment>({
    windowMs: 60_000,
    limit,
    standardHeaders: "draft-6",
    // Excluded paths (e.g. Stripe webhooks, isolated CLI telemetry) must not share the management quota.
    skip: (context) => skipPaths.includes(context.req.path),
    keyGenerator: (context) =>
      // The production ALB appends the real client IP after any supplied addresses.
      context.req.header("x-forwarded-for")?.split(",").at(-1)?.trim() ||
      context.env?.incoming?.socket?.remoteAddress ||
      "unknown",
    handler: (context) => problemResponse(context, problems.tooManyRequests),
  });
