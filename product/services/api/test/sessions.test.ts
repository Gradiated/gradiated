import { describe, it } from "vitest";

import { expectProblem, unauthenticatedProblem } from "./support.js";
import { requestRoute, sessionRoutes } from "./support/routes.js";

describe("session boundary", () => {
  it.each(sessionRoutes)(
    "rejects %s without a session before any service runs",
    async (route) => {
      await expectProblem(await requestRoute(route), unauthenticatedProblem);
    },
  );
});
