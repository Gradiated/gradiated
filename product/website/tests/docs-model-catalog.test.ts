import { describe, expect, it } from "vitest";

import type { Model } from "../src/api/queries";
import { readFileSync } from "node:fs";

import {
  ROUTING_TRAIN_HREF,
  catalogUse,
  requiresApproval,
} from "../src/components/docs/DocsModelCatalog";

const model = (
  id: string,
  supported_uses?: string[],
  status: Model["status"] = "available",
  requires_approval?: boolean,
) =>
  ({
    id,
    status,
    properties: {
      ...(supported_uses === undefined ? {} : { supported_uses }),
      ...(requires_approval === undefined ? {} : { requires_approval }),
    },
  }) as unknown as Model;

describe("docs model catalog", () => {
  it("lists serving models, prices the router base without offering its ID, and drops training bases", () => {
    expect(catalogUse(model("z-ai/glm-5.3", ["judge", "serving"]))).toBe(
      "serving",
    );
    expect(catalogUse(model("gradiated/router-1", ["routing"]))).toBe(
      "routing",
    );
    expect(catalogUse(model("Qwen/Qwen3-8B", ["training"]))).toBeNull();
  });

  it("falls back to the status for an API without supported_uses", () => {
    expect(catalogUse(model("a/b"))).toBe("serving");
    expect(catalogUse(model("a/c", undefined, "unavailable"))).toBeNull();
  });

  it("sends a routing model's Train button to a live docs page", () => {
    // DocsPage registers each docs route by its path.
    const pages = readFileSync(
      new URL("../src/pages/DocsPage.tsx", import.meta.url),
      "utf8",
    );

    expect(ROUTING_TRAIN_HREF).toBe("/docs/training/recipes/router/");
    expect(pages).toContain(`path: "${ROUTING_TRAIN_HREF}"`);
  });

  it("identifies models that require approval", () => {
    expect(
      requiresApproval(
        model("kimi-k3.1-pro-cyber", ["serving"], "available", true),
      ),
    ).toBe(true);
    expect(
      requiresApproval(
        model("moonshotai/kimi-k3.1-pro", ["serving"], "available", false),
      ),
    ).toBe(false);
    expect(requiresApproval(model("moonshotai/kimi-k3.1-pro"))).toBe(false);
  });
});
