import { randomUUID } from "node:crypto";

import type { OrganizationRole, TrainingTokenOwner } from "@gradiated/control";
import { jwt } from "better-auth/plugins";

export const TRAINING_TOKEN_AUDIENCE = "training";
export const TRAINING_TOKEN_LIFETIME_SECONDS = 10 * 60;
// grad's internal listener refuses service tokens that live longer than ten minutes.
export const SERVICE_TOKEN_LIFETIME_SECONDS = 5 * 60;

export const SERVICE_TOKEN_SCOPES = [
  "artifacts:pin",
  "integrations:usage",
  "integrations:rotated",
  "workspaces:admin",
] as const;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

// The plugin's session token endpoint signs a token without a workspace.
export const DISABLED_JWT_PATHS = ["/token"];

export interface TrainingTokenSubject {
  userId: string;
  organizationId: string;
  workspaceId: string;
  role: OrganizationRole;
}

export interface ServiceTokenSubject {
  // The calling product component, such as inference.
  service: string;
  workspaceId: string;
  scopes: readonly (typeof SERVICE_TOKEN_SCOPES)[number][];
}

export interface TrainingToken {
  token: string;
  expiresAt: Date;
}

export type SignJwt = (input: {
  body: { payload: Record<string, unknown> };
}) => Promise<{ token: string }>;

export const trainingJwt = (issuer: string) =>
  jwt({
    jwks: {
      keyPairConfig: { alg: "ES256" },
      rotationInterval: 90 * 24 * 60 * 60,
    },
    jwt: {
      issuer,
      audience: TRAINING_TOKEN_AUDIENCE,
      expirationTime: `${TRAINING_TOKEN_LIFETIME_SECONDS}s`,
    },
    disableSettingJwtHeader: true,
  });

export type VerifyJwt = (input: {
  body: { token: string };
}) => Promise<{ payload: Record<string, unknown> | null }>;

// grad's verifier tolerates this much clock skew on exp.
const CLOCK_SKEW_SECONDS = 60;
const JWT = /^eyJ[A-Za-z0-9_-]*\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;

export const looksLikeJwt = (token: string): boolean => JWT.test(token);

const uuid = (value: unknown): string | undefined =>
  typeof value === "string" && UUID.test(value) ? value : undefined;

// A member's training token (grad login, the console), accepted as grad's
// verifier accepts it. The plugin checks the signature against this service's
// keys, the issuer, the training audience and expiry; service tokens, which
// carry no member, are refused, and so is a lifetime longer than this service
// signs.
export const verifyTrainingToken = async (
  verify: VerifyJwt,
  token: string,
  now = new Date(),
): Promise<TrainingTokenOwner | null> => {
  if (!looksLikeJwt(token)) return null;

  const { payload } = await verify({ body: { token } });
  if (!payload) return null;

  const { sub, org, ws, jti, exp } = payload;
  const userId =
    typeof sub === "string" && sub.startsWith("user:")
      ? uuid(sub.slice("user:".length))
      : undefined;
  const organizationId = uuid(org);
  const workspaceId = uuid(ws);
  const tokenId = uuid(jti);
  if (
    !userId ||
    !organizationId ||
    !workspaceId ||
    !tokenId ||
    typeof exp !== "number" ||
    exp <= now.getTime() / 1000 ||
    exp - now.getTime() / 1000 >
      TRAINING_TOKEN_LIFETIME_SECONDS + CLOCK_SKEW_SECONDS
  )
    return null;

  return { tokenId, userId, organizationId, workspaceId };
};

export const signTrainingToken = async (
  sign: SignJwt,
  subject: TrainingTokenSubject,
  now = new Date(),
): Promise<TrainingToken> => {
  const iat = Math.floor(now.getTime() / 1000);
  const exp = iat + TRAINING_TOKEN_LIFETIME_SECONDS;

  const { token } = await sign({
    body: {
      payload: {
        sub: `user:${subject.userId}`,
        org: subject.organizationId,
        ws: subject.workspaceId,
        role: subject.role,
        jti: randomUUID(),
        iat,
        exp,
      },
    },
  });

  return { token, expiresAt: new Date(exp * 1000) };
};

export const signServiceToken = async (
  sign: SignJwt,
  subject: ServiceTokenSubject,
  now = new Date(),
): Promise<TrainingToken> => {
  if (!/^[a-z][a-z0-9-]{0,62}$/.test(subject.service))
    throw new Error(`Invalid service name: ${subject.service}`);
  if (!UUID.test(subject.workspaceId))
    throw new Error(`Invalid workspace ID: ${subject.workspaceId}`);
  if (subject.scopes.length === 0)
    throw new Error("A service token needs at least one scope.");
  // The type allows only these; a cast or untyped caller must not widen them.
  const unknown = subject.scopes.filter(
    (scope) => !(SERVICE_TOKEN_SCOPES as readonly string[]).includes(scope),
  );
  if (unknown.length > 0)
    throw new Error(`Invalid service token scopes: ${unknown.join(", ")}`);

  const iat = Math.floor(now.getTime() / 1000);
  const exp = iat + SERVICE_TOKEN_LIFETIME_SECONDS;

  const { token } = await sign({
    body: {
      payload: {
        sub: `service:${subject.service}`,
        ws: subject.workspaceId,
        scopes: [...subject.scopes],
        jti: randomUUID(),
        iat,
        exp,
      },
    },
  });

  return { token, expiresAt: new Date(exp * 1000) };
};
