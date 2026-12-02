import { describe, expect, it, vi } from "vitest";
import { authenticated, createTestApp, user, workspaceId } from "./support.js";

const input = { base_model_id: "Qwen/Qwen3-0.6B" };

describe("adapter configuration route", () => {
  it("authenticates and serves adapter dimensions through the API", async () => {
    const configuration = vi.fn(async () => ({
      layerCount: 1,
      expertCount: 0,
      projectionShapes: { "0/self_attn.q_proj": [4, 4] as const },
    }));
    const services = {
      training: {
        adapterConfiguration: configuration,
      },
    };
    const path = `/api/v1/workspaces/${workspaceId}/adapter-configurations/${encodeURIComponent(input.base_model_id)}`;
    expect((await createTestApp({ services }).request(path)).status).toBe(401);
    expect(configuration).not.toHaveBeenCalled();
    const response = await createTestApp({
      auth: authenticated,
      services,
    }).request(path);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ layerCount: 1 });
    expect(configuration).toHaveBeenCalledWith(
      user.id,
      workspaceId,
      input.base_model_id,
    );
  });
});
