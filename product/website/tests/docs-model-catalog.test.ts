import { describe, expect, it } from "vitest";

import type { Model } from "../src/api/queries";
import { catalogUse } from "../src/components/docs/DocsModelCatalog";

const model = (
  id: string,
  supported_uses?: string[],
  status: Model["status"] = "available",
) =>
  ({
    id,
    status,
    properties: supported_uses === undefined ? {} : { supported_uses },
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
});
