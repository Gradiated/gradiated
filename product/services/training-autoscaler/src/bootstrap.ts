import { randomBytes, timingSafeEqual } from "node:crypto";

import type { GradInternalClient } from "./clients.js";

export type BootstrapTicket = {
  workerId: string;
  leaseId: string;
  nonce: string;
  expiresAtMs: number;
};

export interface BootstrapStore {
  issue(workerId: string, leaseId: string): string;
  cancel(workerId: string): void;
  redeem(
    workerId: string,
    nonce: string,
  ): Promise<{ token: string } | undefined>;
}

const NONCE_TTL_MS = 15 * 60 * 1000;
const TOKEN_GRACE_MARGIN_MS = 48 * 60 * 60 * 1000;
const MAX_TOKEN_TTL_MS = 7 * 24 * 60 * 60 * 1000 - 60 * 1000;

export const createBootstrapStore = (options: {
  grad: GradInternalClient;
  workerKinds: readonly string[];
  gpuMemoryGb: number;
  maxVmAgeMs: number;
  now?: () => number;
}): BootstrapStore => {
  const tickets = new Map<string, BootstrapTicket>();
  const nowFn = options.now ?? Date.now;

  const prune = (now: number) => {
    for (const [id, ticket] of tickets) {
      if (now >= ticket.expiresAtMs) tickets.delete(id);
    }
  };

  return {
    issue(workerId, leaseId) {
      const now = nowFn();
      prune(now);
      const nonce = randomBytes(32).toString("base64url");
      tickets.set(workerId, {
        workerId,
        leaseId,
        nonce,
        expiresAtMs: now + NONCE_TTL_MS,
      });
      return nonce;
    },

    cancel(workerId) {
      tickets.delete(workerId);
    },

    async redeem(workerId, nonce) {
      const now = nowFn();
      prune(now);
      const ticket = tickets.get(workerId);
      if (!ticket || now >= ticket.expiresAtMs) return undefined;
      const expected = Buffer.from(ticket.nonce);
      const provided = Buffer.from(nonce);
      if (
        expected.length !== provided.length ||
        !timingSafeEqual(expected, provided)
      ) {
        return undefined;
      }
      // Consume immediately so the nonce can never be replayed.
      tickets.delete(workerId);

      // Token outlives maxVmAgeMs by 48h (capped at grad's 7d max); cloud-init
      // stops claiming new jobs at maxVmAgeMs so active jobs never expire mid-run.
      const tokenTtlMs = Math.min(
        Math.max(options.maxVmAgeMs, 60 * 60 * 1000) + TOKEN_GRACE_MARGIN_MS,
        MAX_TOKEN_TTL_MS,
      );
      const expiresAt = new Date(now + tokenTtlMs).toISOString();
      return options.grad.mintWorkerToken({
        hostId: ticket.workerId,
        leaseId: ticket.leaseId,
        kinds: options.workerKinds,
        gpuMemoryGb: options.gpuMemoryGb,
        expiresAt,
      });
    },
  };
};
