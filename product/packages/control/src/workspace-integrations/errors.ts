import type { IntegrationUsage } from "@gradiated/contracts";

/** A workspace-integration failure with grad's code for it. */
export class WorkspaceIntegrationError extends Error {
  constructor(
    readonly status: 404 | 409 | 422 | 503,
    readonly code: string,
    message: string,
    readonly usedBy?: IntegrationUsage,
    override readonly cause?: unknown,
  ) {
    super(message);
    this.name = "WorkspaceIntegrationError";
  }
}
