import { describe, expect, it, vi } from "vitest";

import { deviceCodeGrant } from "../src/auth/oauth.js";

// Codex finding on #208: a code consumed by the poll must not be lost when
// issuing its tokens fails for a transient reason.
describe("the device-code grant", () => {
  const setup = (
    issue: () => Promise<unknown>,
    user: unknown = { id: "u" },
  ) => {
    const oauthDevice = {
      pollDeviceCode: vi.fn(async () => ({
        outcome: "approved" as const,
        codeId: "0198ae5a-2529-7c1a-801b-dc9d5f876a90",
        clientId: "grad-cli",
        userId: "u",
        workspaceId: "w",
        scopes: ["training"],
        resources: ["https://api.gradiated.com"],
        resource: "https://api.gradiated.com",
      })),
      releaseDeviceCode: vi.fn(async () => undefined),
    };
    const handler = deviceCodeGrant(oauthDevice as never);
    const run = () =>
      handler({
        ctx: {
          body: { device_code: "code" },
          context: { internalAdapter: { findUserById: async () => user } },
        },
        provider: {
          authenticateClient: async () => ({
            client: { clientId: "grad-cli" },
          }),
          issueTokens: issue,
        },
      } as never);

    return { oauthDevice, run };
  };

  it("releases the code when issuance fails, so the next poll redeems it", async () => {
    const { oauthDevice, run } = setup(async () => {
      throw new Error("signing keys unavailable");
    });

    await expect(run()).rejects.toThrow("signing keys unavailable");
    expect(oauthDevice.releaseDeviceCode).toHaveBeenCalledWith({
      codeId: "0198ae5a-2529-7c1a-801b-dc9d5f876a90",
    });
  });

  it("keeps the code consumed once tokens are issued", async () => {
    const { oauthDevice, run } = setup(async () => ({ access_token: "t" }));

    await expect(run()).resolves.toEqual({ access_token: "t" });
    expect(oauthDevice.releaseDeviceCode).not.toHaveBeenCalled();
  });

  it("does not release a code whose user is gone", async () => {
    const { oauthDevice, run } = setup(async () => ({}), null);

    await expect(run()).rejects.toMatchObject({
      body: { error: "invalid_grant" },
    });
    expect(oauthDevice.releaseDeviceCode).not.toHaveBeenCalled();
  });
});
