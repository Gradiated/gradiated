import { parseArgs } from "node:util";
import { EC2_INSTANCE_ID, RUNPOD_POD_ID } from "@gradiated/gpu-hosts";
import type { RegistrationRequest } from "./registration.js";

export const parseRegistration = (args: string[]): RegistrationRequest => {
  const { values, tokens } = parseArgs({
    args,
    tokens: true,
    options: {
      provider: { type: "string" },
      "instance-id": { type: "string" },
      "reset-running-pod": { type: "boolean" },
      "confirm-instance-id": { type: "string" },
    },
  });
  const provider = values.provider;
  const providerInstanceId = values["instance-id"];
  const resetRunningPod = values["reset-running-pod"] ?? false;
  const confirmation = values["confirm-instance-id"];
  if (
    tokens.length !== Object.keys(values).length ||
    (provider !== "runpod" && provider !== "aws") ||
    !providerInstanceId ||
    !(provider === "aws" ? EC2_INSTANCE_ID : RUNPOD_POD_ID).test(
      providerInstanceId,
    ) ||
    (resetRunningPod
      ? confirmation !== providerInstanceId
      : confirmation !== undefined)
  )
    throw new Error("Invalid registration arguments");

  return { provider, providerInstanceId, resetRunningPod };
};
