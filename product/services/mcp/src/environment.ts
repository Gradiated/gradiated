import { z } from "zod";

const OptionalSchema = z
  .string()
  .optional()
  .transform((value) => value || undefined);

const EnvironmentSchema = z
  .object({
    HOST: z.string().min(1).default("127.0.0.1"),
    PORT: z.coerce.number().int().min(1).max(65_535).default(3_007),
    METRICS_PORT: z.coerce.number().int().min(1).max(65_535).default(9_464),
    // Where this service reaches the API and the inference proxy; in production, the in-cluster services.
    GRADIATED_API_URL: z.url().default("http://127.0.0.1:3001"),
    GRADIATED_TRAINING_URL: z.url().default("https://api.gradiated.com"),
    MCP_TRAINING_TOKEN_URL: z.url().optional(),
    MCP_SERVICE_ACCOUNT_TOKEN_FILE: z.string().min(1).optional(),
    GRADIATED_INFERENCE_URL: z.url().default("http://127.0.0.1:3003"),
    MCP_PUBLIC_URL: z.url().default("https://mcp.gradiated.com"),
    CONSOLE_URL: z.url().default("https://console.gradiated.com"),
    // The OAuth issuer, equal to the access tokens' iss; RFC 8414 metadata is served on its origin.
    AUTHORIZATION_SERVER_URL: z.url().default("https://api.gradiated.com"),
    // Without it, every request checks its credential with the API.
    VALKEY_URL: OptionalSchema,
    VALKEY_IAM_CACHE_NAME: OptionalSchema,
    VALKEY_IAM_REGION: OptionalSchema,
    VALKEY_IAM_USER: OptionalSchema,
  })
  .refine(
    (env) =>
      Boolean(env.MCP_TRAINING_TOKEN_URL) ===
      Boolean(env.MCP_SERVICE_ACCOUNT_TOKEN_FILE),
    {
      message:
        "MCP_TRAINING_TOKEN_URL and MCP_SERVICE_ACCOUNT_TOKEN_FILE go together.",
    },
  );

export type McpEnvironment = z.infer<typeof EnvironmentSchema>;

export const parseMcpEnvironment = (
  environment: NodeJS.ProcessEnv = process.env,
): McpEnvironment => EnvironmentSchema.parse(environment);
