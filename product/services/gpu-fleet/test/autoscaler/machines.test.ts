import { describe, expect, it } from "vitest";
import { generateKeyPairSync } from "node:crypto";
import { createNebiusClient } from "@gradiated/training-autoscaler/nebius";
import { createRunPodClient } from "@gradiated/training-autoscaler/runpod";

import { renderCloudInit } from "../../src/autoscaler/cloud-init.js";
import {
  createMachines,
  machineName,
  NEBIUS_LABELS,
  newInstanceId,
  parseMachineName,
  PURPOSE,
  RUNPOD_OWNER,
} from "../../src/autoscaler/machines.js";

const IMAGE = `873716897517.dkr.ecr.us-east-1.amazonaws.com/gradiated/prod/inference@sha256:${"a".repeat(64)}`;
const ID = "e1a571c0-0000-4000-8000-000000000001";

const { privateKey } = generateKeyPairSync("rsa", {
  modulusLength: 2048,
  privateKeyEncoding: { type: "pkcs8", format: "pem" },
  publicKeyEncoding: { type: "spki", format: "pem" },
});

// The providers as the real clients see them: one account holding everyone's
// machines.
const account = ({
  full = [],
  broken = [],
  stock = [],
  stockFails = false,
  rentIn = ["us-central1", "eu-west1", "eu-north1"],
}: {
  full?: string[];
  broken?: string[];
  stock?: string[];
  stockFails?: boolean;
  rentIn?: string[];
} = {}) => {
  const deleted: string[] = [];
  const tried: string[] = [];
  const created: any[] = [];
  const vms: any[] = [];
  const pods: any[] = [];
  const answer = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status });

  const nebius = (async (input: unknown, init?: RequestInit) => {
    const url = String(input);
    if (url.includes("token/exchange"))
      return answer({ access_token: "token", expires_in: 3600 });
    const parent = new URL(url).searchParams.get("parent_id") ?? "";
    if (init?.method === "DELETE") {
      deleted.push(url.split("/").at(-1)!);
      return answer({});
    }
    if (url.includes("/vpc/v1/subnets"))
      return answer({ items: [{ metadata: { id: "subnet" } }] });
    if (init?.method === "POST") {
      const body = JSON.parse(String(init.body));
      const region = body.metadata.parent_id.replace("project-", "");
      tried.push(`nebius:${region}`);
      created.push(body);
      return full.includes(region)
        ? answer({ message: "Quota exceeded: vpc.ipv4-address.public" }, 400)
        : answer({ resourceId: `vm-${region}`, finishedAt: "now" });
    }
    if (broken.includes(parent)) return answer({}, 500);
    return answer({ items: parent.endsWith("us-central1") ? vms : [] });
  }) as typeof fetch;

  const runpod = (async (_input: unknown, init?: RequestInit) => {
    const { query, variables } = JSON.parse(String(init?.body));
    if (query.includes("dataCenters") && stockFails) return answer({}, 500);
    if (query.includes("dataCenters"))
      return answer({
        data: {
          dataCenters: stock.map((id) => ({
            id,
            gpuAvailability: [
              {
                gpuTypeId: "NVIDIA H200",
                stockStatus: "High",
                available: true,
              },
            ],
          })),
        },
      });
    if (query.includes("podTerminate")) {
      deleted.push(variables.input.podId);
      return answer({ data: {} });
    }
    if (query.includes("podFindAndDeployOnDemand")) {
      const place = variables.input.dataCenterId;
      tried.push(`runpod:${place}`);
      created.push(variables.input);
      return full.includes(place)
        ? answer({ errors: [{ message: "no available machines" }] })
        : answer({ data: { podFindAndDeployOnDemand: { id: "pod1" } } });
    }
    return answer({ data: { myself: { pods } } });
  }) as typeof fetch;

  const regions = ["us-central1", "eu-west1", "eu-north1"];
  const machines = createMachines({
    nebius: createNebiusClient({
      projects: Object.fromEntries(regions.map((r) => [r, `project-${r}`])),
      labels: NEBIUS_LABELS,
      credentials: async () => ({
        "subject-credentials": {
          type: "JWT",
          alg: "RS256",
          "private-key": privateKey,
          kid: "k",
          iss: "s",
          sub: "s",
        },
      }),
      fetchImpl: nebius,
    }),
    runpod: createRunPodClient({
      apiKey: async () => "key",
      allowedDcPrefixes: ["US-", "EU-", "EUR-"],
      owner: RUNPOD_OWNER,
      fetchImpl: runpod,
    }),
    nebiusProjects: Object.fromEntries(regions.map((r) => [r, `project-${r}`])),
    nebiusRegions: rentIn,
    nebiusImageFamily: "ubuntu24.04-cuda13.0",
    nebiusImageIds: {},
    nebiusDiskGib: 500,
    runpodAccountId: "user_test",
    runpodCudaVersions: ["13.0", "13.1"],
    runpodDiskGib: 500,
    registryPassword: async () => "registry-password",
    log: () => {},
  });
  return { machines, vms, pods, deleted, tried, created };
};

const request = {
  reservation: "qwen-small",
  instanceId: ID,
  bootstrapKey: "tskey-auth-key",
  runpodImage: "registry/image:tag",
  nebiusImage: IMAGE,
};

describe("machine names", () => {
  it("carry the reservation and a valid instance ID", () => {
    const id = newInstanceId();
    expect(id).toMatch(
      /^e1a571c0-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );
    for (const reservation of ["qwen", "qwen-small", "qwen-27b"])
      expect(parseMachineName(machineName(reservation, id))).toEqual({
        reservation,
        instanceId: id,
      });
    expect(machineName("qwen-small", id).length).toBeLessThanOrEqual(63);
  });

  it.each([
    "grad-worker-h200-burst-abcd",
    "pod-8xB300-1",
    "elastic-gpu-",
    "elastic-gpu-qwen",
    "elastic-gpu-qwen-01a0fbf7-5276-700b-903b-7e04da150ed6",
    `x-elastic-gpu-qwen-${ID}`,
    `elastic-gpu-qwen-${ID}-migration`,
  ])("are not %s", (name) => {
    expect(parseMachineName(name)).toBeNull();
  });
});

describe("listing", () => {
  it("shows only machines with both the purpose label and the name prefix", async () => {
    const cloud = account();
    const name = machineName("qwen", ID);
    const vm = (id: string, vmName: string, purpose?: string) => ({
      metadata: { id, name: vmName, labels: { ...(purpose && { purpose }) } },
      status: { state: "RUNNING" },
    });
    cloud.vms.push(
      vm("mine", name, PURPOSE),
      vm("training", "grad-worker-h200-burst-1", "grad-autoscale-worker"),
      vm("standing", "grad-worker-us-h200-1", "prod-training"),
      vm("unlabelled", name),
      vm("mislabelled", name, "grad-autoscale-worker"),
      vm("misnamed", "someone-elses", PURPOSE),
    );
    const pod = (id: string, podName: string, env: string[]) => ({
      id,
      name: podName,
      desiredStatus: "RUNNING",
      env,
    });
    cloud.pods.push(
      pod("minepod", name, [`GRADIATED_PURPOSE=${PURPOSE}`]),
      pod("handmade", "evil_brown_mouse", []),
      pod("trainpod", "grad-worker-h200-runpod-burst-1", [
        "GRAD_AUTOSCALER_MANAGED=true",
      ]),
      pod("unlabelled", name, []),
      pod("misnamed", "someone-elses", [`GRADIATED_PURPOSE=${PURPOSE}`]),
    );
    expect((await cloud.machines.list()).map(({ id }) => id)).toEqual([
      "mine",
      "minepod",
    ]);
  });

  it("shows machines in a region no longer rented in", async () => {
    const cloud = account({ rentIn: ["eu-west1"] });
    cloud.vms.push({
      metadata: {
        id: "mine",
        name: machineName("qwen", ID),
        labels: { purpose: PURPOSE },
      },
      status: { state: "RUNNING" },
    });
    expect((await cloud.machines.list()).map(({ id }) => id)).toEqual(["mine"]);
  });

  it("throws when any region cannot be listed", async () => {
    await expect(
      account({ broken: ["project-eu-north1"] }).machines.list(),
    ).rejects.toThrow("eu-north1");
  });

  it("refuses to delete a machine without the name", async () => {
    const cloud = account();
    await expect(
      cloud.machines.remove({
        id: "handmade",
        name: "evil_brown_mouse",
        instanceId: ID,
        reservation: "qwen",
        provider: "runpod",
        state: "RUNNING",
      }),
    ).rejects.toThrow("not this autoscaler's");
    expect(cloud.deleted).toEqual([]);
  });
});

describe("renting", () => {
  it("tries US Nebius, US RunPod, EU Nebius, then EU RunPod", async () => {
    const everywhere = [
      "us-central1",
      "eu-west1",
      "eu-north1",
      "US-TX-1",
      "EU-RO-1",
    ];
    const cloud = account({ full: everywhere, stock: ["EU-RO-1", "US-TX-1"] });
    expect(await cloud.machines.rent(request)).toBeUndefined();
    const order = [
      "nebius:us-central1",
      "runpod:US-TX-1",
      "nebius:eu-west1",
      "nebius:eu-north1",
      "runpod:EU-RO-1",
    ];
    expect(cloud.tried).toEqual(order);
    // Places that refused are left alone for a while.
    await cloud.machines.rent(request);
    expect(cloud.tried).toEqual(order);
  });

  it("still rents on Nebius when RunPod's stock cannot be read", async () => {
    const cloud = account({ full: ["us-central1"], stockFails: true });
    expect(await cloud.machines.rent(request)).toMatchObject({
      provider: { name: "nebius", region: "eu-west1" },
    });
  });

  it("rents a labelled H200 VM on Nebius", async () => {
    const cloud = account();
    expect(await cloud.machines.rent(request)).toMatchObject({
      provider: {
        name: "nebius",
        accountId: "project-us-central1",
        region: "us-central1",
        nebiusInstanceId: "vm-us-central1",
      },
    });
    expect(cloud.created[0]).toMatchObject({
      metadata: {
        name: `elastic-gpu-qwen-small-${ID}`,
        labels: { purpose: PURPOSE },
      },
      spec: {
        resources: { platform: "gpu-h200-sxm", preset: "1gpu-16vcpu-200gb" },
      },
    });
  });

  it("rents a labelled H200 pod on RunPod with new enough CUDA", async () => {
    const cloud = account({ full: ["us-central1"], stock: ["US-TX-1"] });
    expect(await cloud.machines.rent(request)).toMatchObject({
      provider: { name: "runpod", accountId: "user_test", podId: "pod1" },
    });
    expect(cloud.created[1]).toMatchObject({
      cloudType: "SECURE",
      gpuTypeId: "NVIDIA H200",
      gpuCount: 1,
      name: `elastic-gpu-qwen-small-${ID}`,
      allowedCudaVersions: ["13.0", "13.1"],
      minVcpuCount: 16,
      minMemoryInGb: 180,
      startSsh: false,
      env: [
        { key: "GRADIATED_PURPOSE", value: PURPOSE },
        { key: "GRADIATED_TAILSCALE_BOOTSTRAP_KEY", value: "tskey-auth-key" },
      ],
    });
  });
});

describe("cloud-init", () => {
  const text = renderCloudInit({
    instanceId: ID,
    image: IMAGE,
    bootstrapKey: "tskey-auth-key",
    registryPassword: "registry-password",
  });

  it("starts the host container, and nothing else reachable", () => {
    expect(text.startsWith("#cloud-config\n")).toBe(true);
    const config = JSON.parse(text.slice(text.indexOf("\n")));
    const [environment, password, script] = config.write_files;
    expect(environment.content).toBe(
      "GRADIATED_TAILSCALE_BOOTSTRAP_KEY=tskey-auth-key\n" +
        "GRADIATED_PROVIDER_INSTANCE_ID=e1a571c0000040008000000000000001\n",
    );
    expect(environment.permissions).toBe("0600");
    expect(password.permissions).toBe("0600");
    expect(script.content).toContain("systemctl disable --now ssh.service");
    expect(script.content).toContain(`docker pull ${IMAGE}`);
    expect(script.content).not.toMatch(
      /tskey|registry-password <|-p \d|--publish/,
    );
    expect(config.bootcmd[0].join(" ")).toContain("169.254.169.254 -j DROP");
  });

  it("refuses an image that is not a plain reference", () => {
    expect(() =>
      renderCloudInit({
        instanceId: ID,
        image: "registry/image:tag; rm -rf /",
        bootstrapKey: "k",
        registryPassword: "p",
      }),
    ).toThrow("Invalid GPU host image");
  });
});
