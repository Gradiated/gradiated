import { describe, expect, it } from "vitest";
import type { components } from "@/api/schema";
import {
  currentVersion,
  versionLabel,
  versionLabels,
  versionTabs,
} from "@/store/fine-tuning-views";

const version = (
  id: string,
  production = false,
): components["schemas"]["TaskVersion"] => ({
  id,
  name: `task-${id}`,
  task: "task",
  base_model_id: "base",
  adapter: {
    format: "peft_lora",
    artifact_uri: "s3://bucket/adapter",
    sha256: "a".repeat(64),
    size_bytes: 100,
    rank: 8,
  },
  status: "available",
  is_production: production,
  created_at: "2026-09-01T00:00:00Z",
});

describe("currentVersion", () => {
  it.each([true, false])(
    "prefers production when present: %s",
    (production) => {
      const versions = [version("new"), version("old", production)];

      expect(currentVersion(versions)?.id).toBe(production ? "old" : "new");
      expect(currentVersion([])).toBeUndefined();
    },
  );
});

describe("versionLabel", () => {
  it("drops the model's name from a version named after it", () => {
    expect(versionLabel("support-assistant", "support-assistant-v2")).toBe(
      "v2",
    );
    expect(versionLabel("support", "support_rc.1")).toBe("rc.1");
  });

  it("keeps any other name whole", () => {
    expect(versionLabel("support", "support")).toBe("support");
    expect(versionLabel("support", "supportive-v1")).toBe("supportive-v1");
    expect(versionLabel("support", "billing-v1")).toBe("billing-v1");
  });
});

describe("versionTabs", () => {
  it("puts the live version first and keeps the rest in order", () => {
    const tab = (id: string, is_production = false) =>
      ({ id, is_production }) as Parameters<typeof versionTabs>[0][number];
    expect(
      versionTabs([tab("v3"), tab("v2"), tab("v1", true)]).map(
        (version) => version.id,
      ),
    ).toEqual(["v1", "v3", "v2"]);
  });
});

describe("versionLabels", () => {
  it("keeps full names where shortened ones would collide", () => {
    const labels = versionLabels("support", [
      { id: "a", name: "support-v2" },
      { id: "b", name: "v2" },
      { id: "c", name: "support-v3" },
    ]);
    expect([...labels.values()]).toEqual(["support-v2", "v2", "v3"]);
  });

  it("uses full names everywhere when a short label meets a full one", () => {
    const labels = versionLabels("support", [
      { id: "a", name: "support-v2" },
      { id: "b", name: "v2" },
      { id: "c", name: "support-support-v2" },
    ]);
    expect([...labels.values()]).toEqual([
      "support-v2",
      "v2",
      "support-support-v2",
    ]);
  });
});
