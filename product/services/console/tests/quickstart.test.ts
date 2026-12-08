import { describe, expect, it } from "vitest";

import { quickstartProgress, type QuickstartSignals } from "@/lib/quickstart";

const nothing: QuickstartSignals = {
  cliSignedIn: false,
  datasetImported: false,
  training: "none",
  deployed: false,
  downloaded: false,
};

describe("quickstartProgress", () => {
  it("starts at installing the CLI", () => {
    const progress = quickstartProgress(nothing);

    expect(progress.current).toBe("install");
    expect(progress.state("login")).toBe("upcoming");
    expect(progress.complete).toBe(false);
  });

  it("counts install as done once the CLI signs in", () => {
    const progress = quickstartProgress({ ...nothing, cliSignedIn: true });

    expect(progress.state("install")).toBe("done");
    expect(progress.current).toBe("import");
  });

  it("counts earlier steps as done when a later one is seen", () => {
    const progress = quickstartProgress({ ...nothing, training: "running" });

    expect(progress.state("login")).toBe("done");
    expect(progress.state("plan")).toBe("done");
    expect(progress.current).toBe("train");
  });

  it("stays on training when the run fails", () => {
    expect(quickstartProgress({ ...nothing, training: "failed" }).current).toBe(
      "train",
    );
  });

  it("finishes with a deploy or a download", () => {
    expect(quickstartProgress({ ...nothing, deployed: true }).complete).toBe(
      true,
    );
    expect(
      quickstartProgress({
        ...nothing,
        training: "completed",
        downloaded: true,
      }).complete,
    ).toBe(true);
  });
});
