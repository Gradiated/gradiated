import type { Duplex } from "node:stream";
import { Client } from "ssh2";

import { ENROLL_COMMAND } from "./enrollment.js";

type RefusalReason = "active_workloads" | "identity_mismatch";

export class EnrollmentRefusedError extends Error {
  constructor(readonly reason?: RefusalReason) {
    super("Host refused enrollment before promotion");
  }
}

// These two check_identity refusals precede all changes to the host.
// Keep unknown responses ambiguous, including errors from older host images.
const identityRefusals = new Map<string, RefusalReason>([
  [
    "Enrollment failed: GPU workloads must drain before enrollment\n",
    "active_workloads",
  ],
  [
    "Enrollment failed: This host is enrolled with a different identity; rotate credentials separately\n",
    "identity_mismatch",
  ],
]);

export type SshTarget = {
  readonly host: string;
  readonly port: number;
  readonly hostKeySha256: string | readonly string[];
};

export type RunSsh = (
  target: SshTarget,
  command: string,
  input?: string,
  timeoutMs?: number,
  onSend?: () => void,
) => Promise<string>;

export type ConnectSocket = (host: string, port: number) => Promise<Duplex>;

// Without credentials ssh2 offers only "none" authentication, which Tailscale
// SSH accepts when the tailnet policy allows the connecting node.
const exceptionClass = (stderr: string) => {
  const name = stderr
    .trimEnd()
    .split("\n")
    .at(-1)
    ?.match(/^([A-Za-z_][\w.]*(?:Error|Exception|Exit))(?::|$)/)?.[1];
  return name ? ` (${name})` : "";
};

export const sshRunner =
  (connect: ConnectSocket, signal?: AbortSignal): RunSsh =>
  (target, command, input, timeoutMs = 60_000, onSend) =>
    new Promise((resolve, reject) => {
      signal?.throwIfAborted();
      const client = new Client();
      const pinned = [target.hostKeySha256].flat();
      let settled = false;
      const finish = (error?: Error, output = "") => {
        if (settled) return;

        settled = true;
        signal?.removeEventListener("abort", cancel);
        clearTimeout(timeout);
        if (error) client.destroy();
        else client.end();
        if (error) reject(error);
        else resolve(output);
      };
      const cancel = () => {
        finish(new Error("Enrollment SSH interrupted"));
      };
      signal?.addEventListener("abort", cancel, { once: true });
      const timeout = setTimeout(
        () => finish(new Error("In-place enrollment SSH timed out")),
        timeoutMs,
      );

      client.on("error", () =>
        finish(
          new Error(
            "Tailscale SSH to the GPU pod failed; check its pinned host keys",
          ),
        ),
      );
      client.on("close", () =>
        finish(new Error("In-place enrollment SSH closed before completing")),
      );
      client.on("ready", () => {
        if (settled) return;

        client.exec(command, (error, stream) => {
          if (settled) {
            stream?.destroy();
            return;
          }
          if (error) {
            finish(new Error("In-place enrollment SSH command failed"));
            return;
          }

          let output = "";
          stream.on("data", (data: Buffer) => {
            output += data.toString();
            if (output.length > 65_536)
              finish(
                new Error(
                  "In-place enrollment SSH response exceeded its limit",
                ),
              );
          });
          // Remote output can contain credentials. Expose only fixed refusal
          // codes, the exit status and the class of a Python exception.
          let errors = "";
          stream.stderr.on("data", (data: Buffer) => {
            errors = (errors + data.toString()).slice(-4096);
          });
          stream.on("error", () =>
            finish(new Error("In-place enrollment SSH stream failed")),
          );
          stream.on("close", (code: number | null) => {
            const refusal = identityRefusals.get(errors);
            if (
              command === ENROLL_COMMAND &&
              code === 1 &&
              output === "" &&
              refusal
            ) {
              finish(new EnrollmentRefusedError(refusal));
              return;
            }
            finish(
              code === 0
                ? undefined
                : new Error(
                    `In-place enrollment command exited with status ${code}${exceptionClass(errors)}`,
                  ),
              output,
            );
          });
          // Enrollment starts with stdin. Once sent, let the host finish
          // within the command timeout even if the Job is interrupted.
          signal?.removeEventListener("abort", cancel);
          try {
            onSend?.();
            stream.end(input ?? "");
          } catch {
            finish(new Error("Enrollment SSH input could not be submitted"));
          }
        });
      });

      connect(target.host, target.port).then(
        (sock) => {
          if (settled) {
            sock.destroy();
            return;
          }
          client.connect({
            sock,
            username: "root",
            hostHash: "sha256",
            hostVerifier: (hash: string) => pinned.includes(hash),
            readyTimeout: 15_000,
          });
        },
        () => finish(new Error("Tailnet connection to the GPU pod failed")),
      );
    });
