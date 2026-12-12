import { awsAccountOf } from "@gradiated/gpu-hosts";
import { z } from "zod";

export const enrollmentConfig = z
  .object({
    DATABASE_URL_FILE: z.string().min(1),
    // Comma-separated provider/accountId pairs whose instance rows the fleet owns.
    FLEET_ACCOUNTS: z
      .string()
      .transform((value) => value.split(",").map((item) => item.trim()))
      .pipe(z.array(z.string().regex(/^[a-z][a-z0-9_-]*\/[^/\s]+$/)).min(1)),
    PINS_FILE: z.string().min(1),
    GPU_CONTROL_ENDPOINT: z.string().min(1),
    TAILSCALE_SOCKS5_PORT: z.coerce.number().int().min(1).max(65535),
    TAILSCALE_LOCALAPI_SOCKET: z.string().min(1),
    // Comma-separated arn:aws:iam::<GPU account>:role/gradiated-gpu-fleet-operator
    // roles; an AWS host in an account without one is never changed.
    AWS_GPU_OPERATOR_ROLE_ARNS: z
      .string()
      .default("")
      .transform((value) =>
        value
          .split(",")
          .map((item) => item.trim())
          .filter(Boolean),
      )
      .pipe(
        z.array(
          z.string().regex(/^arn:aws:iam::\d{12}:role\/[\w+=,.@/-]{1,512}$/),
        ),
      ),
    AWS_GPU_REGION: z
      .string()
      .regex(/^[a-z]{2}(-[a-z]+)+-\d{1,2}$/)
      .default("us-east-1"),
    AWS_GPU_BOOTSTRAP_INSTANCE_PROFILE: z
      .string()
      .min(1)
      .default("gradiated-gpu-prod-host-bootstrap"),
    // Its default version names the AMI a re-image restores.
    AWS_GPU_LAUNCH_TEMPLATE: z
      .string()
      .min(1)
      .default("gradiated-gpu-prod-host"),
    AWS_GPU_SECRET_KMS_KEY: z
      .string()
      .min(1)
      .default("alias/gradiated-gpu-prod"),
  })
  .refine(
    ({ AWS_GPU_OPERATOR_ROLE_ARNS, FLEET_ACCOUNTS }) =>
      AWS_GPU_OPERATOR_ROLE_ARNS.every((arn) =>
        FLEET_ACCOUNTS.includes(`aws/${awsAccountOf(arn)}`),
      ),
    {
      message:
        "Each AWS GPU operator role must be in an aws FLEET_ACCOUNTS account",
      path: ["AWS_GPU_OPERATOR_ROLE_ARNS"],
    },
  );

export const fleetConfig = enrollmentConfig.safeExtend({
  POD_NAME: z.string().min(1),
  NAMESPACE: z.literal("gpu-inference"),
  HOST_KEYS_DIRECTORY: z.string().min(1),
  // observe plans and reports rollouts; act carries them out.
  MODE: z.enum(["observe", "act"]).default("observe"),
  METRICS_PORT: z.coerce.number().int().min(1).max(65535).default(9090),
  RECONCILE_SECONDS: z.coerce.number().int().min(5).default(30),
  ROLLOUT_SECONDS: z.coerce.number().int().min(5).default(15),
  SYNC_SECONDS: z.coerce.number().int().min(30).default(300),
});
