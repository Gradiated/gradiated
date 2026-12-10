import { createHmac, timingSafeEqual } from "node:crypto";

import type { GradInternalClient } from "./clients.js";

export type BootstrapProof = {
  workerId: string;
  leaseId: string;
  expiresAtMs: number;
  signature: string;
};

export interface BootstrapStore {
  issue(workerId: string, leaseId: string): Promise<BootstrapProof>;
  cancel(workerId: string): void;
  redeem(proof: BootstrapProof): Promise<{ token: string } | undefined>;
}

const NONCE_TTL_MS = 15 * 60 * 1000;
const TOKEN_GRACE_MARGIN_MS = 48 * 60 * 60 * 1000;
const MAX_TOKEN_TTL_MS = 7 * 24 * 60 * 60 * 1000 - 60 * 1000;

/**
 * Stateless HMAC-signed bootstrap proofs with single-use redemption tracking.
 *
 * Because proofs are verified via HMAC-SHA256 using the orchestrator secret,
 * VMs that are mid-boot when the autoscaler pod restarts can still redeem their
 * proof on the new pod. Successful redemptions are recorded in memory to reject
 * replays; transient mint failures leave the proof redeemable for curl retries.
 */
export const createBootstrapStore = (options: {
  grad: GradInternalClient;
  signingSecret: () => Promise<string>;
  workerKinds: readonly string[];
  gpuMemoryGb: number;
  maxVmAgeMs: number;
  now?: () => number;
}): BootstrapStore => {
  const redeemed = new Map<string, number>(); // workerId -> expiresAtMs
  const cancelled = new Set<string>();
  const inFlight = new Map<string, Promise<{ token: string }>>();
  const nowFn = options.now ?? Date.now;

  const prune = (now: number) => {
    for (const [id, exp] of redeemed) {
      if (now >= exp) redeemed.delete(id);
    }
  };

  const signProof = async (
    workerId: string,
    leaseId: string,
    expiresAtMs: number,
  ): Promise<string> => {
    const secret = await options.signingSecret();
    return createHmac("sha256", secret)
      .update(`${workerId}:${leaseId}:${expiresAtMs}`)
      .digest("base64url");
  };

  return {
    async issue(workerId, leaseId) {
      const now = nowFn();
      prune(now);
      cancelled.delete(workerId);
      const expiresAtMs = now + NONCE_TTL_MS;
      const signature = await signProof(workerId, leaseId, expiresAtMs);
      return { workerId, leaseId, expiresAtMs, signature };
    },

    cancel(workerId) {
      cancelled.add(workerId);
    },

    async redeem(proof) {
      const now = nowFn();
      prune(now);
      if (
        cancelled.has(proof.workerId) ||
        redeemed.has(proof.workerId) ||
        now >= proof.expiresAtMs ||
        proof.expiresAtMs > now + NONCE_TTL_MS + 60_000
      ) {
        return undefined;
      }

      const expected = Buffer.from(
        await signProof(proof.workerId, proof.leaseId, proof.expiresAtMs),
      );
      const provided = Buffer.from(proof.signature);
      if (
        expected.length !== provided.length ||
        !timingSafeEqual(expected, provided)
      ) {
        return undefined;
      }

      // Deduplicate concurrent retries; only mark redeemed after mint succeeds
      // so transient grad-server errors can be retried by cloud-init.
      const existing = inFlight.get(proof.workerId);
      if (existing) return existing;

      const tokenTtlMs = Math.min(
        Math.max(options.maxVmAgeMs, 60 * 60 * 1000) + TOKEN_GRACE_MARGIN_MS,
        MAX_TOKEN_TTL_MS,
      );
      const expiresAt = new Date(now + tokenTtlMs).toISOString();

      const promise = options.grad
        .mintWorkerToken({
          hostId: proof.workerId,
          leaseId: proof.leaseId,
          kinds: options.workerKinds,
          gpuMemoryGb: options.gpuMemoryGb,
          expiresAt,
        })
        .then((result) => {
          redeemed.set(proof.workerId, proof.expiresAtMs);
          return result;
        })
        .finally(() => {
          inFlight.delete(proof.workerId);
        });

      inFlight.set(proof.workerId, promise);
      return promise;
    },
  };
};
