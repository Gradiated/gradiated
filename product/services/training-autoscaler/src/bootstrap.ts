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

// Comfortably longer than BOOT_TIMEOUT_SECONDS (15m) so slow-booting H200 VMs
// always have time to join Tailscale and redeem their bootstrap proof.
const NONCE_TTL_MS = 30 * 60 * 1000;
// Short window allowing cloud-init curl retries to recover a dropped HTTP
// response without minting a second token; after this window, replays are rejected.
const DELIVERY_RETRY_WINDOW_MS = 2 * 60 * 1000;
const TOKEN_GRACE_MARGIN_MS = 48 * 60 * 60 * 1000;
const MAX_TOKEN_TTL_MS = 7 * 24 * 60 * 60 * 1000 - 60 * 1000;

/**
 * Stateless HMAC-signed bootstrap proofs with single-use redemption tracking.
 *
 * Proofs are verified via HMAC-SHA256 using the orchestrator secret so VMs
 * mid-boot during a pod restart can still redeem. Before minting, an optional
 * `verifyInstance` hook confirms the Nebius VM with that (workerId, leaseId)
 * still exists and is not deleting, preventing deleted VMs from redeeming
 * after a restart.
 */
export type VerifyInstanceResult =
  boolean | { valid: boolean; gpuMemoryGb?: number | undefined };

export const createBootstrapStore = (options: {
  grad: GradInternalClient;
  signingSecret: () => Promise<string>;
  workerKinds: readonly string[];
  gpuMemoryGb: number;
  maxVmAgeMs: number;
  verifyInstance?: (
    workerId: string,
    leaseId: string,
  ) => Promise<VerifyInstanceResult>;
  now?: () => number;
}): BootstrapStore => {
  const redeemed = new Map<
    string,
    { token: string; retryUntilMs: number; expiresAtMs: number }
  >();
  const cancelled = new Map<string, number>(); // workerId -> expiresAtMs
  const inFlight = new Map<string, Promise<{ token: string } | undefined>>();
  const nowFn = options.now ?? Date.now;

  const prune = (now: number) => {
    for (const [id, entry] of redeemed) {
      if (now >= entry.expiresAtMs) redeemed.delete(id);
    }
    for (const [id, exp] of cancelled) {
      if (now >= exp) cancelled.delete(id);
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
      cancelled.set(workerId, nowFn() + NONCE_TTL_MS);
    },

    async redeem(proof) {
      const now = nowFn();
      prune(now);
      if (
        cancelled.has(proof.workerId) ||
        now >= proof.expiresAtMs ||
        proof.expiresAtMs > now + NONCE_TTL_MS + 60_000
      ) {
        return undefined;
      }

      // Always verify the HMAC signature BEFORE checking redeemed/in-flight
      // state so an unauthenticated caller can never receive a token.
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

      if (cancelled.has(proof.workerId)) {
        return undefined;
      }

      // If already redeemed: return the cached token only within the short
      // delivery-retry window (recovers dropped HTTP responses without minting
      // a second token); reject replays once the window elapses.
      const prev = redeemed.get(proof.workerId);
      if (prev) {
        return now < prev.retryUntilMs ? { token: prev.token } : undefined;
      }

      const existing = inFlight.get(proof.workerId);
      if (existing) return existing;

      const promise = (async (): Promise<{ token: string } | undefined> => {
        let gpuMemoryGb = options.gpuMemoryGb;
        if (options.verifyInstance) {
          const verified = await options.verifyInstance(
            proof.workerId,
            proof.leaseId,
          );
          if (typeof verified === "boolean") {
            if (!verified) return undefined;
          } else {
            if (!verified.valid) return undefined;
            if (verified.gpuMemoryGb !== undefined) {
              gpuMemoryGb = verified.gpuMemoryGb;
            }
          }
        }

        const tokenTtlMs = Math.min(
          Math.max(options.maxVmAgeMs, 60 * 60 * 1000) + TOKEN_GRACE_MARGIN_MS,
          MAX_TOKEN_TTL_MS,
        );
        const expiresAt = new Date(now + tokenTtlMs).toISOString();
        const result = await options.grad.mintWorkerToken({
          hostId: proof.workerId,
          leaseId: proof.leaseId,
          kinds: options.workerKinds,
          gpuMemoryGb,
          expiresAt,
        });
        redeemed.set(proof.workerId, {
          token: result.token,
          retryUntilMs: now + DELIVERY_RETRY_WINDOW_MS,
          expiresAtMs: proof.expiresAtMs,
        });
        return result;
      })().finally(() => {
        inFlight.delete(proof.workerId);
      });

      inFlight.set(proof.workerId, promise);
      return promise;
    },
  };
};
