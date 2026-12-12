import { createHash, generateKeyPairSync } from "node:crypto";
import { connect, type AddressInfo } from "node:net";
import { PassThrough, type Duplex } from "node:stream";
import { Server, utils } from "ssh2";
import { describe, expect, it, vi } from "vitest";

import { ENROLL_COMMAND } from "../src/enrollment.js";
import { EnrollmentRefusedError, sshRunner } from "../src/ssh.js";

const key = () =>
  generateKeyPairSync("rsa", { modulusLength: 2048 })
    .privateKey.export({ type: "pkcs1", format: "pem" })
    .toString();
const hostKey = key();
// Stands in for the SOCKS connector and dials the test server directly.
const direct = (_host: string, port: number) =>
  new Promise<Duplex>((resolve, reject) => {
    const socket = connect(port, "127.0.0.1", () => resolve(socket));
    socket.once("error", reject);
  });
const parsed = utils.parseKey(hostKey);
if (parsed instanceof Error || Array.isArray(parsed))
  throw new Error("Invalid test host key");
const fingerprint = createHash("sha256")
  .update(parsed.getPublicSSH())
  .digest("hex");

const withServer = async (
  test: (
    port: number,
    calls: { command: string; input: string }[],
  ) => Promise<void>,
  code = 0,
  stderr = "sensitive-remote-error-private-key",
  onInput?: () => void,
  onExec?: () => void,
  failureOutput = "sensitive-output",
) => {
  const calls: { command: string; input: string }[] = [];
  const server = new Server({ hostKeys: [hostKey] }, (client) => {
    client.on("error", () => {});
    client.on("authentication", (context) => context.accept());
    client.on("ready", () =>
      client.on("session", (accept) => {
        accept().on("exec", (acceptCommand, _reject, info) => {
          onExec?.();
          const stream = acceptCommand();
          let input = "";
          stream.on("data", (data: Buffer) => {
            input += data.toString();
          });
          stream.on("end", () => {
            calls.push({ command: info.command, input });
            onInput?.();
            if (code) stream.stderr.write(stderr);
            stream.write(code ? failureOutput : "{}\n");
            stream.exit(code);
            stream.end();
          });
        });
      }),
    );
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    await test((server.address() as AddressInfo).port, calls);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
};

describe("pinned Tailscale SSH", () => {
  it("closes a late socket without starting SSH after cancellation", async () => {
    const stop = new AbortController();
    const socket = new PassThrough();
    const result = sshRunner(async () => socket, stop.signal)(
      { host: "localhost", port: 22, hostKeySha256: fingerprint },
      "enroll",
      "synthetic",
    );
    stop.abort();
    await expect(result).rejects.toThrow("interrupted");
    expect(socket.destroyed).toBe(true);
    expect(socket.readableLength).toBe(0);
  });

  it("withholds enrollment input when cancelled while the SSH channel opens", async () => {
    const stop = new AbortController();
    const onSend = vi.fn();
    await withServer(
      async (port, calls) => {
        await expect(
          sshRunner(direct, stop.signal)(
            { host: "127.0.0.1", port, hostKeySha256: fingerprint },
            "enroll",
            "synthetic",
            undefined,
            onSend,
          ),
        ).rejects.toThrow("interrupted");
        expect(onSend).not.toHaveBeenCalled();
        expect(calls.some(({ input }) => input.length > 0)).toBe(false);
      },
      0,
      undefined,
      undefined,
      () => stop.abort(),
    );
  });

  it("withholds input if credentials age out while opening the channel", async () => {
    await withServer(async (port, calls) => {
      await expect(
        sshRunner(direct)(
          { host: "127.0.0.1", port, hostKeySha256: fingerprint },
          "enroll",
          "synthetic",
          undefined,
          () => {
            throw new Error("sensitive");
          },
        ),
      ).rejects.toThrow("input could not be submitted");
      expect(calls.some(({ input }) => input.length > 0)).toBe(false);
    });
  });

  it("keeps the SSH result when cancelled after submitting enrollment", async () => {
    const stop = new AbortController();
    await withServer(
      async (port, calls) => {
        await expect(
          sshRunner(direct, stop.signal)(
            { host: "127.0.0.1", port, hostKeySha256: fingerprint },
            "enroll",
            "synthetic",
            30 * 60_000,
          ),
        ).resolves.toBe("{}\n");
        expect(stop.signal.aborted).toBe(true);
        expect(calls).toHaveLength(1);
      },
      0,
      undefined,
      () => stop.abort(),
    );
  });

  it("verifies the host and sends bootstrap material on stdin", async () => {
    await withServer(async (port, calls) => {
      const onSend = vi.fn();
      const result = await sshRunner(direct)(
        { host: "127.0.0.1", port, hostKeySha256: fingerprint },
        "fixed-enrollment-command",
        "private-bootstrap-material",
        undefined,
        onSend,
      );

      expect(onSend).toHaveBeenCalledOnce();
      expect(result).toBe("{}\n");
      expect(calls).toEqual([
        {
          command: "fixed-enrollment-command",
          input: "private-bootstrap-material",
        },
      ]);
    });
  });

  it("rejects a different host key before sending any command or secret", async () => {
    await withServer(async (port, calls) => {
      const onSend = vi.fn();
      await expect(
        sshRunner(direct)(
          { host: "127.0.0.1", port, hostKeySha256: "0".repeat(64) },
          "command",
          "secret",
          undefined,
          onSend,
        ),
      ).rejects.toThrow("pinned host keys");
      expect(onSend).not.toHaveBeenCalled();
      expect(calls).toEqual([]);
    });
  });

  it("keeps remote stdout and stderr out of failed registration errors", async () => {
    await withServer(async (port) => {
      await expect(
        sshRunner(direct)(
          { host: "127.0.0.1", port, hostKeySha256: fingerprint },
          "command",
          "secret",
        ),
      ).rejects.toThrow("exited with status 70");
    }, 70);
  });

  const drain =
    "Enrollment failed: GPU workloads must drain before enrollment\n";
  it.each([
    [ENROLL_COMMAND, 1, drain, "", "active_workloads"],
    [
      ENROLL_COMMAND,
      1,
      "Enrollment failed: This host is enrolled with a different identity; rotate credentials separately\n",
      "",
      "identity_mismatch",
    ],
    [ENROLL_COMMAND, 1, drain, "unexpected", false],
    [ENROLL_COMMAND, 1, "unexpected\n" + drain, "", false],
    [ENROLL_COMMAND, 1, "Enrollment failed: OSError\n", "", false],
    [ENROLL_COMMAND, 2, drain, "", false],
    ["other-command", 1, drain, "", false],
  ] as const)(
    "classifies only a complete pre-promotion refusal (case %#)",
    async (command, code, stderr, output, refused) => {
      await withServer(
        async (port) => {
          const result = sshRunner(direct)(
            { host: "127.0.0.1", port, hostKeySha256: fingerprint },
            command,
            "synthetic",
          );
          if (refused) {
            await expect(result).rejects.toBeInstanceOf(EnrollmentRefusedError);
            await expect(result).rejects.toMatchObject({ reason: refused });
          } else await expect(result).rejects.toThrow("exited with status");
          await expect(result).rejects.not.toThrow("Enrollment failed:");
        },
        code,
        stderr,
        undefined,
        undefined,
        output,
      );
    },
  );

  it("names the Python exception class without its message", async () => {
    await withServer(
      async (port) => {
        const failure = sshRunner(direct)(
          { host: "127.0.0.1", port, hostKeySha256: fingerprint },
          "command",
          "secret",
        );
        await expect(failure).rejects.toThrow(
          "exited with status 1 (subprocess.CalledProcessError)",
        );
        await expect(failure).rejects.not.toThrow("private-token");
      },
      1,
      "Traceback (most recent call last):\n  File \"<string>\", line 9\nsubprocess.CalledProcessError: Command 'private-token' returned 1\n",
    );
  });
});
