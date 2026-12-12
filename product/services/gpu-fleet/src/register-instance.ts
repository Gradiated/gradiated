import { parseRegistration } from "./instances/command.js";
import { productionRegistration } from "./instances/production.js";

let event = "invalid_registration_arguments";
try {
  const request = parseRegistration(process.argv.slice(2));
  event = "instance_registration_failed";
  const result = await productionRegistration(request);
  process.stdout.write(JSON.stringify(result) + "\n");
} catch {
  // Do not forward provider errors, signed URLs or validation input.
  process.stderr.write(JSON.stringify({ event }) + "\n");
  process.exitCode = 1;
}
