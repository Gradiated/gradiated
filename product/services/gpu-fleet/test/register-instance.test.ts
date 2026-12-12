import { expect, it, vi } from "vitest";

it.each(["active_workloads", "identity_mismatch", undefined] as const)(
  "reports only a recognized host refusal code (%s)",
  async (reason) => {
    vi.resetModules();
    const { EnrollmentRefusedError } = await import("@gradiated/gpu-hosts");
    const error = reason
      ? new EnrollmentRefusedError(reason)
      : Object.assign(new Error("private provider details"), {
          reason: "private provider details",
        });
    vi.doMock("../src/instances/production.js", () => ({
      productionRegistration: async (
        _request: unknown,
        control: { progress: (stage: string) => void },
      ) => {
        control.progress("host_bootstrap");
        throw error;
      },
    }));
    const log = vi.spyOn(process.stderr, "write").mockReturnValue(true);
    const argv = process.argv;
    const exitCode = process.exitCode;
    try {
      process.argv = [
        "node",
        "register-instance",
        "--provider",
        "runpod",
        "--instance-id",
        "pod1",
      ];
      await import("../src/register-instance.js");
      expect(process.exitCode).toBe(1);
      expect(log).toHaveBeenCalledExactlyOnceWith(
        JSON.stringify({
          event: "instance_registration_failed",
          stage: "host_bootstrap",
          reason,
        }) + "\n",
      );
    } finally {
      log.mockRestore();
      process.argv = argv;
      process.exitCode = exitCode;
      vi.doUnmock("../src/instances/production.js");
    }
  },
);
