import { EnrollmentRefusedError } from "@gradiated/gpu-hosts";
import { parseRegistration } from "./instances/command.js";
import { productionRegistration } from "./instances/production.js";
import type { RegistrationStage } from "./instances/registration.js";

const stop = new AbortController();
const interrupt = () => {
  stop.abort();
  process.exitCode = 1;
};
process.on("SIGTERM", interrupt);
process.on("SIGINT", interrupt);

let stage: "arguments" | "configuration" | RegistrationStage = "arguments";
try {
  const request = parseRegistration(process.argv.slice(2));
  stage = "configuration";
  const result = await productionRegistration(request, {
    signal: stop.signal,
    lockLost: () => {
      interrupt();
      process.stderr.write('{"event":"instance_registration_lock_lost"}\n');
    },
    progress: (next) => {
      stage = next;
    },
    revocationFailed: () => {
      process.stderr.write(
        '{"event":"tailscale_auth_key_revocation_failed"}\n',
      );
      process.exitCode = 1;
    },
  });
  if (stop.signal.aborted)
    process.stderr.write(
      '{"event":"instance_registration_completed_after_interrupt"}\n',
    );
  process.stdout.write(JSON.stringify(result) + "\n");
} catch (error) {
  // Only fixed stages and host refusal codes are safe. Provider errors can
  // contain signed URLs, and remote output can include credentials.
  const reason =
    error instanceof EnrollmentRefusedError ? error.reason : undefined;
  const event = stop.signal.aborted
    ? "instance_registration_interrupted"
    : stage === "arguments"
      ? "invalid_registration_arguments"
      : "instance_registration_failed";
  process.stderr.write(JSON.stringify({ event, stage, reason }) + "\n");
  process.exitCode = 1;
} finally {
  process.off("SIGTERM", interrupt);
  process.off("SIGINT", interrupt);
}
