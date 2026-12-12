import { afterEach, describe, expect, it, vi } from "vitest";
import { readSecret, storedManagementKey } from "../../src/credentials.js";
import { enrollmentConfig, fleetConfig } from "../../src/config.js";
import {
  productionRegistration,
  registrationKey,
} from "../../src/instances/production.js";
import { readPins } from "../../src/pins.js";

vi.mock("../../src/credentials.js", () => ({
  PLATFORM: "gradiated/prod/platform",
  readSecret: vi.fn(),
  storedManagementKey: vi.fn(),
}));
vi.mock("../../src/pins.js", () => ({ readPins: vi.fn() }));

const id = "019d5a4a-0000-7000-8000-000000000001";
const inventory = "gradiated/prod/platform/gpu-controller";
const settings = {
  PINS_FILE: "/pins.json",
  DATABASE_URL_FILE: "/no-access",
  FLEET_ACCOUNTS: "aws/111122223333,runpod/account",
  GPU_CONTROL_ENDPOINT: "100.64.0.1",
  TAILSCALE_LOCALAPI_SOCKET: "/tailnet.sock",
  TAILSCALE_SOCKS5_PORT: "1080",
};

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetAllMocks();
});

describe("one-shot enrollment configuration", () => {
  it("uses the fleet's account boundary without requiring daemon-only mounts", () => {
    expect(enrollmentConfig.parse(settings).FLEET_ACCOUNTS).toEqual([
      "aws/111122223333",
      "runpod/account",
    ]);
    expect(fleetConfig.safeParse(settings).success).toBe(false);
    const bad = {
      ...settings,
      AWS_GPU_OPERATOR_ROLE_ARNS: "arn:aws:iam::111122223334:role/other",
    };
    expect(enrollmentConfig.safeParse(bad).success).toBe(false);
    expect(
      fleetConfig.safeParse({
        ...bad,
        NAMESPACE: "gpu-inference",
        POD_NAME: "pod",
        HOST_KEYS_DIRECTORY: "/hosts",
      }).success,
    ).toBe(false);
  });

  it("rejects mismatched bundle pins before reading database or provider credentials", async () => {
    for (const [name, value] of Object.entries(settings))
      vi.stubEnv(name, value);
    vi.mocked(readPins).mockResolvedValue({
      image: "image",
      imageDigest: "digest",
      hostBundle: { baseId: "wrong-base", sha256: "a".repeat(64) },
    });
    await expect(
      productionRegistration(
        {
          provider: "runpod",
          providerInstanceId: "pod1",
          resetRunningPod: false,
        },
        {
          signal: new AbortController().signal,
          lockLost: vi.fn(),
          revocationFailed: vi.fn(),
        },
      ),
    ).rejects.toThrow("Host bundle base mismatch");
    expect(readSecret).not.toHaveBeenCalled();
  });

  it("keeps an existing controller key and its property reference", async () => {
    const key = "a".repeat(48);
    vi.mocked(readSecret).mockResolvedValue(JSON.stringify({ [id]: key }));
    expect(await registrationKey(id)).toEqual({
      key,
      secretId: inventory,
      property: id,
    });
    expect(readSecret).toHaveBeenCalledWith(inventory);
    expect(storedManagementKey).not.toHaveBeenCalled();
  });

  it("uses the per-host path only after checking the controller inventory", async () => {
    await expect(registrationKey(id)).rejects.toThrow();
    expect(storedManagementKey).not.toHaveBeenCalled();
    vi.mocked(readSecret).mockResolvedValue("{}");
    const key = "b".repeat(48);
    const secretId = `gradiated/prod/platform/gpu-host/${id}`;
    vi.mocked(storedManagementKey).mockResolvedValue(key);
    expect(await registrationKey(id)).toEqual({ key, secretId });
    expect(storedManagementKey).toHaveBeenCalledWith(id, { key: secretId });
  });
});
