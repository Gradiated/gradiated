import { beforeEach, describe, expect, it } from "vitest";

import { createCluster } from "../../src/cluster.js";
import {
  ELASTIC_ID_PREFIX,
  GPU_HOSTS,
  NODES,
  PODS,
  SERVICES,
} from "../../src/hosts.js";
import {
  machineName,
  type Machine,
  type Machines,
} from "../../src/autoscaler/machines.js";
import {
  createAutoscaler,
  HOST_KEYS,
  type AutoscalerConfig,
} from "../../src/autoscaler/reconcile.js";
import { FIRST, gpuHost } from "../support/fleet.js";
import { fakeKubernetes } from "../support/kubernetes.js";

const MINUTE = 60_000;
const SECRETS = HOST_KEYS.slice(0, HOST_KEYS.lastIndexOf("/"));

const world = () => {
  const kube = fakeKubernetes();
  let clock = Date.now();
  // Objects are created at the test's time, not the wall clock's.
  const { create } = kube.api;
  kube.api.create = async (path, body) => {
    await create(path, body);
    const { name } = (body as { metadata: { name: string } }).metadata;
    const item = kube.objects.get(`${path}/${name}`)!;
    item.metadata.creationTimestamp = new Date(clock).toISOString();
  };
  const rentals: Machine[] = [];
  const removed: string[] = [];
  const devicesRemoved: string[] = [];
  let capacity = Infinity;
  let listFails = false;
  let rentFails = false;
  let serial = 0;
  let peak = 0;

  const machines: Machines = {
    list: async () => {
      if (listFails) throw new Error("the provider is down");
      return rentals.map((item) => ({ ...item }));
    },
    rent: async ({ reservation, instanceId }) => {
      if (capacity <= 0) return undefined;
      capacity--;
      const id = `pod${++serial}`;
      rentals.push({
        id,
        name: machineName(reservation, instanceId),
        instanceId,
        reservation,
        provider: "runpod",
        state: "RUNNING",
      });
      peak = Math.max(peak, rentals.length);
      if (rentFails) throw new Error("the answer was lost");
      return {
        id,
        provider: { name: "runpod", accountId: "user_test", podId: id },
        cpu: 16,
        memoryGiB: 167,
      };
    },
    remove: async ({ id }) => {
      removed.push(id);
      rentals.splice(
        rentals.findIndex((item) => item.id === id),
        1,
      );
    },
  };
  kube.seed(GPU_HOSTS, gpuHost(FIRST, "handmade"));
  kube.seed(SECRETS, { metadata: { name: "gpu-elastic-host-keys" } });

  const settings: AutoscalerConfig = {
    mode: "act",
    floor: {},
    overflow: "qwen",
    maxOverflow: 4,
    pendingMs: MINUTE,
    idleMs: 10 * MINUTE,
    registerMs: 20 * MINUTE,
  };
  const start = () =>
    createAutoscaler({
      api: kube.api,
      machines,
      node: createCluster(kube.api, () => {}).node,
      images: async () => ({ runpod: "image", nebius: "image" }),
      bootstrapKey: async () => ({
        key: "tskey-auth-x",
        revoke: async () => {},
      }),
      removeDevice: async (id) => devicesRemoved.push(id),
      config: settings,
      log: () => {},
      now: () => clock,
    });
  let autoscaler = start();

  const elastic = () =>
    [...kube.objects.entries()]
      .filter(([path]) =>
        path.startsWith(`${GPU_HOSTS}/gpu-${ELASTIC_ID_PREFIX}`),
      )
      .map(([, item]) => item as Record<string, any>);
  const writes = () =>
    kube.calls.filter(({ method }) => !["GET", "LIST"].includes(method));
  const run = async (minutes: number) => {
    for (let passed = 0; passed < minutes; passed += 0.5) {
      await autoscaler.reconcile();
      clock += 30_000;
    }
  };

  return {
    kube,
    rentals,
    removed,
    devicesRemoved,
    settings,
    run,
    elastic,
    writes,
    reconcile: () => autoscaler.reconcile(),
    restart: () => {
      autoscaler = start();
    },
    wait: (minutes: number) => {
      clock += minutes * MINUTE;
    },
    peak: () => peak,
    setCapacity: (value: number) => {
      capacity = value;
    },
    failLists: (value: boolean) => {
      listFails = value;
    },
    failRent: (value: boolean) => {
      rentFails = value;
    },
    pend: (name: string, ...reservations: string[]) =>
      kube.seed(PODS, {
        metadata: {
          name,
          namespace: "gpu-inference",
          labels: { "app.kubernetes.io/name": "qwen" },
          ownerReferences: [{ kind: "ReplicaSet", name: "qwen-1" }],
        },
        spec: {
          tolerations: (reservations.length ? reservations : ["qwen"]).map(
            (value) => ({
              key: "gradiated.com/reserved",
              operator: "Equal",
              value,
              effect: "NoSchedule",
            }),
          ),
        },
        status: {
          phase: "Pending",
          conditions: [
            {
              type: "PodScheduled",
              status: "False",
              reason: "Unschedulable",
              lastTransitionTime: new Date(clock).toISOString(),
            },
          ],
        },
      }),
    bind: async (name: string, id: string) => {
      await kube.api.mergePatch(`${PODS}/${name}`, {
        spec: { nodeName: `gpu-${id}` },
        status: undefined,
      });
    },
    // The host enrolls: it answers the operator and its node is Ready.
    register: async (id: string) => {
      kube.seed(NODES, {
        metadata: { name: `gpu-${id}` },
        spec: {},
        status: { conditions: [{ type: "Ready", status: "True" }] },
      });
      await kube.api.mergePatch(`${GPU_HOSTS}/gpu-${id}/status`, {
        status: {
          phase: "Ready",
          observed: {
            reachable: true,
            lastSeen: new Date(clock).toISOString(),
          },
        },
      });
    },
    status: (id: string, status: unknown) =>
      kube.api.mergePatch(`${GPU_HOSTS}/gpu-${id}/status`, { status }),
    // The gpu-fleet operator releases a drained host.
    drained: (id: string) => {
      kube.remove(`${GPU_HOSTS}/gpu-${id}`);
    },
  };
};

type World = ReturnType<typeof world>;
let w: World;
beforeEach(() => {
  w = world();
});

const onlyHost = () => {
  expect(w.elastic()).toHaveLength(1);
  return w.elastic()[0]!.spec.instanceId as string;
};
// One overflow machine, registered and holding nothing.
const overflowMachine = async () => {
  w.pend("a");
  await w.run(2);
  const id = onlyHost();
  await w.register(id);
  w.kube.remove(`${PODS}/a`);
  return id;
};

describe("renting", () => {
  it("rents one machine per pod, once, and registers it", async () => {
    w.pend("a");
    w.pend("b");
    await w.run(10);
    expect(w.rentals).toHaveLength(2);

    const host = w.elastic()[0]!;
    const { instanceId } = host.spec;
    expect(host).toMatchObject({
      metadata: {
        name: `gpu-${instanceId}`,
        annotations: { "fleet.gradiated.com/elastic": "true" },
        finalizers: ["fleet.gradiated.com/drain"],
      },
      spec: {
        provider: { name: "runpod", podId: w.rentals[0]!.id },
        inventory: { gpuProduct: "H200", gpuCount: 1, cpu: 16, memoryGiB: 167 },
        extraTaints: [
          {
            key: "gradiated.com/reserved",
            value: "qwen",
            effect: "NoSchedule",
          },
        ],
      },
    });
    const keys = w.kube.read(HOST_KEYS)!.data as Record<string, string>;
    expect(Object.keys(keys)).toHaveLength(2);
    expect(Buffer.from(keys[instanceId]!, "base64").toString()).toMatch(
      /^[A-Za-z0-9_-]{64}$/,
    );
  });

  it("waits until a pod has been pending long enough", async () => {
    w.pend("a");
    await w.run(1);
    expect(w.rentals).toHaveLength(0);
    await w.run(1);
    expect(w.rentals).toHaveLength(1);
  });

  it("ignores pods that do not tolerate the reservation or are placed", async () => {
    w.pend("other", "posthog");
    w.pend("a");
    await w.bind("a", FIRST);
    await w.run(5);
    expect(w.rentals).toHaveLength(0);
  });

  it("never exceeds the overflow cap", async () => {
    for (const name of "abcdefgh") w.pend(name);
    await w.run(15);
    expect(w.rentals).toHaveLength(4);
  });

  it("keeps the floor, and lets it take the pods it will hold", async () => {
    w.settings.floor = {
      "qwen-small": { machines: 1, gpuSlots: 4 },
      "qwen-27b": { machines: 1 },
    };
    for (const name of "abcd") w.pend(name, "qwen-small", "qwen");
    w.pend("e", "qwen-27b", "qwen");
    await w.run(5);
    expect(w.rentals.map(({ reservation }) => reservation)).toEqual([
      "qwen-small",
      "qwen-27b",
    ]);
    expect(w.elastic().map(({ spec }) => spec.inventory.gpuSlots)).toContain(4);

    w.pend("f", "qwen-27b", "qwen");
    await w.run(3);
    expect(w.rentals.map(({ reservation }) => reservation)).toEqual([
      "qwen-small",
      "qwen-27b",
      "qwen",
    ]);
  });

  it("rents nothing without capacity, and leaves no key behind", async () => {
    w.setCapacity(0);
    w.pend("a");
    await w.run(10);
    expect(w.elastic()).toHaveLength(0);
    expect(Object.keys(w.kube.read(HOST_KEYS)!.data ?? {})).toHaveLength(0);
  });

  it("deletes a machine whose rental answer was lost, and does not rent twice", async () => {
    w.failRent(true);
    w.pend("a");
    await w.run(1);
    await expect(w.reconcile()).rejects.toThrow("the answer was lost");
    w.failRent(false);
    await w.run(3);
    expect(w.rentals).toHaveLength(0);
    expect(w.removed).toEqual(["pod1"]);
    await w.run(5);
    expect(w.rentals).toHaveLength(1);
    expect(w.peak()).toBe(1);
  });

  it("neither loses nor doubles machines across restarts", async () => {
    w.settings.floor = { "qwen-27b": { machines: 1 } };
    w.pend("a");
    for (let pass = 0; pass < 10; pass++) {
      await w.run(1.5);
      w.restart();
    }
    expect(w.rentals.map(({ reservation }) => reservation).sort()).toEqual([
      "qwen",
      "qwen-27b",
    ]);
    expect(w.removed).toEqual([]);
  });
});

describe("releasing", () => {
  it("cordons and deletes an idle overflow host, then all it left", async () => {
    const id = await overflowMachine();
    await w.run(9.5);
    expect(w.elastic()[0]!.metadata.deletionTimestamp).toBeUndefined();
    await w.run(1);
    expect(w.elastic()[0]!.metadata.deletionTimestamp).toBeDefined();
    expect(w.kube.read(`${NODES}/gpu-${id}`)!.spec).toMatchObject({
      unschedulable: true,
    });
    // Held until drained: the machine keeps running.
    await w.run(5);
    expect(w.removed).toEqual([]);

    w.kube.seed(SERVICES, { metadata: { name: `gpu-${id}` } });
    w.drained(id);
    await w.run(4);
    expect(w.removed).toEqual(["pod1"]);
    expect(w.devicesRemoved).toEqual([id]);
    expect(w.kube.read(`${SERVICES}/gpu-${id}`)).toBeUndefined();
    expect(w.kube.read(`${NODES}/gpu-${id}`)).toBeUndefined();
    expect(Object.keys(w.kube.read(HOST_KEYS)!.data ?? {})).toEqual([]);
    expect(w.kube.read(`${GPU_HOSTS}/gpu-${FIRST}`)).toBeDefined();
  });

  it("keeps a host with pods, and starts counting again when they leave", async () => {
    const id = await overflowMachine();
    await w.run(8);
    w.pend("b");
    await w.bind("b", id);
    await w.run(15);
    w.kube.remove(`${PODS}/b`);
    await w.run(9);
    expect(w.elastic()[0]!.metadata.deletionTimestamp).toBeUndefined();
    await w.run(2);
    expect(w.elastic()[0]!.metadata.deletionTimestamp).toBeDefined();
  });

  it("uncordons a host a pod landed on as it was cordoned", async () => {
    const id = await overflowMachine();
    await w.run(9.5);
    const { mergePatch } = w.kube.api;
    w.kube.api.mergePatch = async (path, body) => {
      const result = await mergePatch(path, body);
      if (path === `${NODES}/gpu-${id}` && !w.kube.read(`${PODS}/late`)) {
        w.pend("late");
        await mergePatch(`${PODS}/late`, { spec: { nodeName: `gpu-${id}` } });
      }
      return result;
    };
    await w.run(2);
    expect(w.elastic()[0]!.metadata.deletionTimestamp).toBeUndefined();
    expect(w.kube.read(`${NODES}/gpu-${id}`)!.spec).toMatchObject({
      unschedulable: false,
    });
  });

  it.each([
    ["cordoned", { unschedulable: true }, "True"],
    ["not ready", {}, "Unknown"],
  ])("replaces an empty host whose node is %s", async (_name, spec, ready) => {
    const id = await overflowMachine();
    w.kube.seed(NODES, {
      metadata: { name: `gpu-${id}` },
      spec,
      status: { conditions: [{ type: "Ready", status: ready }] },
    });
    w.pend("b");
    await w.run(25);
    expect(w.rentals.map(({ id }) => id)).toContain("pod2");
  });

  it("holds an empty host while a pod it could take waits", async () => {
    const id = await overflowMachine();
    w.pend("b");
    await w.run(60);
    expect(w.kube.read(`${GPU_HOSTS}/gpu-${id}`)).toBeDefined();
    expect(w.rentals).toHaveLength(1);
  });

  it("never releases an idle floor host", async () => {
    w.settings.floor = { "qwen-27b": { machines: 1 } };
    await w.run(1);
    await w.register(onlyHost());
    await w.run(60);
    expect(w.elastic()[0]!.metadata.deletionTimestamp).toBeUndefined();
    expect(w.removed).toEqual([]);
  });

  it("replaces a host that never registers", async () => {
    w.settings.floor = { "qwen-27b": { machines: 1 } };
    await w.run(19);
    expect(w.removed).toEqual([]);
    await w.run(3);
    expect(w.removed).toEqual(["pod1"]);
    expect(w.rentals.map(({ id }) => id)).toEqual(["pod2"]);
  });

  it("leaves a host that is still enrolling until that fails", async () => {
    w.pend("a");
    await w.run(2);
    const id = onlyHost();
    const rollout = (result: string) => ({
      kind: "enroll",
      target: { image: "image", bundle: { sha256: "a", baseId: "v3" } },
      step: "Enroll",
      result,
      startedAt: "2026-12-11T00:00:00Z",
      stepStartedAt: "2026-12-11T00:00:00Z",
    });
    await w.status(id, { rollout: rollout("Running") });
    await w.run(30);
    expect(w.removed).toEqual([]);
    await w.status(id, { rollout: rollout("Failed") });
    await w.run(3);
    expect(w.removed).toEqual(["pod1"]);
  });

  it("gives up on a host whose enrollment never ends", async () => {
    w.pend("a");
    await w.run(2);
    await w.status(onlyHost(), {
      rollout: {
        kind: "enroll",
        target: { image: "image", bundle: { sha256: "a", baseId: "v3" } },
        step: "Enroll",
        result: "Running",
        startedAt: "2026-12-11T00:00:00Z",
        stepStartedAt: "2026-12-11T00:00:00Z",
      },
    });
    await w.run(50);
    expect(w.removed).not.toContain("pod1");
    await w.run(15);
    expect(w.removed).toContain("pod1");
  });

  it("still deletes a dead machine when another host cannot be read", async () => {
    w.settings.floor = {
      "qwen-27b": { machines: 1 },
      "qwen-small": { machines: 1 },
    };
    await w.run(2);
    const hosts = w.rentals.map(({ instanceId }) => instanceId);
    expect(hosts).toHaveLength(2);
    for (const id of hosts) await w.register(id);
    await w.run(60);
    await w.status(hosts[0]!, { observed: { reachable: false } });
    const { get } = w.kube.api;
    w.kube.api.get = async (path) => {
      if (path === `${NODES}/gpu-${hosts[0]!}`) throw new Error("unreadable");
      return get(path);
    };
    const dead = w.rentals[1]!;
    dead.state = "STOPPED";
    await w.reconcile().catch(() => undefined);
    expect(w.removed).toContain(dead.id);
  });

  it("rents no replacement for a silent host whose node cannot be read", async () => {
    w.settings.floor = { "qwen-27b": { machines: 1 } };
    await w.run(1);
    const id = onlyHost();
    await w.register(id);
    await w.run(60);
    await w.status(id, { observed: { reachable: false } });
    const { get } = w.kube.api;
    w.kube.api.get = async (path) => {
      if (path === `${NODES}/gpu-${id}`) throw new Error("unreadable");
      return get(path);
    };
    await expect(w.reconcile()).rejects.toThrow("unreadable");
    expect(w.rentals).toHaveLength(1);
  });

  it("replaces a floor machine that died, with the pods it held", async () => {
    w.settings.floor = { "qwen-27b": { machines: 1 } };
    await w.run(1);
    const id = onlyHost();
    await w.register(id);
    w.pend("a", "qwen-27b");
    await w.bind("a", id);
    w.rentals.splice(0);
    // A provider's list may miss a machine for a moment.
    await w.run(4);
    expect(w.kube.read(`${PODS}/a`)).toBeDefined();
    expect(w.rentals).toHaveLength(0);
    await w.run(3);
    expect(w.kube.read(`${PODS}/a`)).toBeUndefined();
    expect(w.rentals.map(({ id }) => id)).toEqual(["pod2"]);
  });

  it("replaces a machine its provider stopped", async () => {
    w.settings.floor = { "qwen-27b": { machines: 1 } };
    await w.run(1);
    await w.register(onlyHost());
    w.rentals[0]!.state = "STOPPED";
    await w.run(4);
    expect(w.removed).toEqual(["pod1"]);
  });

  it("needs the operator and the node to agree that a host is silent", async () => {
    w.settings.floor = { "qwen-27b": { machines: 1 } };
    await w.run(1);
    const id = onlyHost();
    await w.register(id);
    // The operator stopped reporting: its last word was that the host answers.
    await w.run(60);
    await w.status(id, { observed: { reachable: false } });
    await w.run(5);
    expect(w.removed).toEqual([]);
    w.kube.seed(NODES, {
      metadata: { name: `gpu-${id}` },
      status: { conditions: [{ type: "Ready", status: "Unknown" }] },
    });
    await w.run(1);
    expect(w.removed).toEqual(["pod1"]);
  });
});

describe("safety", () => {
  it.each(["providers", "GpuHosts", "pods", "keys"])(
    "does nothing when the %s cannot be read",
    async (source) => {
      w.settings.floor = { "qwen-27b": { machines: 1 } };
      await w.run(1);
      await w.register(onlyHost());
      w.pend("a");
      w.rentals.push({ ...w.rentals[0]!, id: "orphan" });
      await w.reconcile().catch(() => {});
      w.rentals.push({ ...w.rentals[0]!, id: "orphan2" });

      if (source === "providers") w.failLists(true);
      const { list, get } = w.kube.api;
      w.kube.api.list = async (path) => {
        if (
          (source === "GpuHosts" && path === GPU_HOSTS) ||
          (source === "pods" && path.startsWith(PODS))
        )
          throw new Error("unreadable");
        return list(path);
      };
      w.kube.api.get = async (path) => {
        if (source === "keys" && path === HOST_KEYS)
          throw new Error("unreadable");
        return get(path);
      };
      const before = [w.writes().length, w.removed.length];
      for (let pass = 0; pass < 100; pass++) {
        await expect(w.reconcile()).rejects.toThrow();
        w.wait(1);
      }
      expect([w.writes().length, w.removed.length]).toEqual(before);
    },
  );

  it.each([
    [
      "an unreadable pod",
      PODS,
      { metadata: { name: "broken", labels: { x: 1 } } },
    ],
    [
      "an unreadable elastic GpuHost",
      GPU_HOSTS,
      { metadata: { name: `gpu-${ELASTIC_ID_PREFIX}broken` }, spec: {} },
    ],
  ])("does nothing with %s", async (_name, collection, item) => {
    w.pend("a");
    w.kube.seed(collection, item);
    for (let pass = 0; pass < 5; pass++) {
      await expect(w.reconcile()).rejects.toThrow("read");
      w.wait(1);
    }
    expect(w.rentals).toHaveLength(0);
  });

  it("does nothing when no GpuHost is listed", async () => {
    w.kube.remove(`${GPU_HOSTS}/gpu-${FIRST}`);
    w.rentals.push({
      id: "x",
      name: "x",
      instanceId: "x",
      reservation: "qwen",
      provider: "runpod",
      state: "RUNNING",
    });
    await expect(w.reconcile()).rejects.toThrow("No GpuHost");
    expect(w.removed).toEqual([]);
  });

  it("changes nothing in observe mode", async () => {
    const id = await overflowMachine();
    w.rentals.push({ ...w.rentals[0]!, id: "orphan" });
    w.pend("b", "qwen");
    const before = w.writes().length;
    w.settings.mode = "observe";
    w.settings.floor = { "qwen-27b": { machines: 1 } };
    w.kube.remove(`${PODS}/b`);
    await w.run(60);
    w.rentals.splice(0);
    await w.run(60);
    expect(w.writes()).toHaveLength(before);
    expect(w.removed).toEqual([]);
    expect(w.kube.read(`${GPU_HOSTS}/gpu-${id}`)).toBeDefined();
  });

  it("keeps a machine whose GpuHost lost its elastic annotation", async () => {
    const id = await overflowMachine();
    await w.kube.api.mergePatch(`${GPU_HOSTS}/gpu-${id}`, {
      metadata: { annotations: null },
    });
    await w.run(60);
    expect(w.removed).toEqual([]);
  });

  it("never touches a host that is not elastic", async () => {
    await overflowMachine();
    await w.run(60);
    const paths = w.writes().map(({ path }) => path);
    expect(paths.filter((path) => path.includes(FIRST))).toEqual([]);
  });
});
