import { randomBytes } from "node:crypto";

import { clusterPod, type ClusterPod, type NodeState } from "../cluster.js";
import { DRAIN_FINALIZER } from "../drain.js";
import {
  ELASTIC_ANNOTATION,
  ELASTIC_ID_PREFIX,
  GPU_HOSTS,
  hostName,
  isElastic,
  nebiusBootstrapId,
  NODES,
  parseHosts,
  PODS,
  providerInstanceId,
  RESERVED_TAINT,
  SERVICES,
  type GpuHost,
} from "../hosts.js";
import type { Kubernetes } from "../kubernetes.js";
import { newInstanceId, type Machine, type Machines } from "./machines.js";

export const HOST_KEYS =
  "/api/v1/namespaces/gpu-inference/secrets/gpu-elastic-host-keys";

const MINUTE = 60_000;

export type AutoscalerConfig = {
  // observe logs what it would do and changes nothing.
  mode: "observe" | "act";
  // Machines always kept, by reservation.
  floor: Readonly<Record<string, { machines: number; gpuSlots?: number }>>;
  // The reservation of machines rented for pods with no GPU.
  overflow: string;
  maxOverflow: number;
  pendingMs: number;
  idleMs: number;
  // A machine that has not answered for this long is replaced.
  registerMs: number;
};

export type AutoscalerDependencies = {
  api: Kubernetes;
  machines: Machines;
  node: (instanceId: string) => Promise<NodeState | undefined>;
  // Images a new machine may boot: the pin for RunPod, and for other hosts.
  images: () => Promise<{ runpod: string; nebius: string }>;
  bootstrapKey: (
    id: string,
  ) => Promise<{ key: string; revoke: () => Promise<void> }>;
  // Removes the host's Tailscale device; throws while it is still connected.
  removeDevice: (instanceId: string) => Promise<unknown>;
  config: AutoscalerConfig;
  log: (event: Record<string, unknown>) => void;
  now?: () => number;
};

// How long a provider may leave a machine out of its list before it counts as
// gone, and how long a gone host's leftovers stay for its controllers to stop.
const MISSING_MS = 5 * MINUTE;
const LEFTOVER_MS = 2 * MINUTE;
// A provider may show a new machine as stopped before it starts.
const STARTING_MS = 2 * MINUTE;
// After a failed rental a machine may appear late; nothing is rented till then.
const FAILED_RENT_MS = 5 * MINUTE;
const NO_CAPACITY_MS = 2 * MINUTE;
const ENROLLING_MS = 60 * MINUTE;

const DELETING = "DELETING";
const BROKEN = new Set(["ERROR", "STOPPED"]);

// An elastic host and, unless the provider no longer lists it, its machine.
type Host = {
  id: string;
  host: GpuHost;
  reservation: string;
  createdAt: number;
  // It has answered at least once, so it finished enrolling.
  registered: boolean;
  machine?: Machine;
  pods: ClusterPod[];
};

export type Summary = { machines: Record<string, number>; unmet: number };

// A time kept per key for as long as a condition holds.
const createTimers = (now: () => number) => {
  const since = new Map<string, number>();
  return (key: string, holds: boolean) => {
    if (!holds) {
      since.delete(key);
      return 0;
    }
    if (!since.has(key)) since.set(key, now());
    return now() - since.get(key)!;
  };
};

const reservationOf = (host: GpuHost) =>
  host.spec.extraTaints?.find(({ key }) => key === RESERVED_TAINT)?.value ?? "";

// Its operator is still enrolling it. The operator has its own time limits, but
// a machine must not be paid for while one that has stopped says so.
const enrolling = ({ host }: Host, age: number) =>
  age < ENROLLING_MS &&
  host.status?.rollout?.kind === "enroll" &&
  host.status.rollout.result === "Running";

const tolerates = (pod: ClusterPod, reservation: string) =>
  Boolean(
    pod.placement?.tolerations?.some(
      ({ key, value }) => key === RESERVED_TAINT && value === reservation,
    ),
  );

export const createAutoscaler = ({
  api,
  machines: providers,
  node,
  images,
  bootstrapKey,
  removeDevice,
  config,
  log,
  now = Date.now,
}: AutoscalerDependencies) => {
  const held = createTimers(now);
  let noRentUntil = 0;
  let acted: string[] = [];
  let lastObserved = "";

  // Every change goes through here, so observe mode changes nothing.
  const act = async (
    action: string,
    detail: Record<string, unknown>,
    effect: () => Promise<unknown>,
  ) => {
    if (config.mode === "observe") {
      acted.push(JSON.stringify({ action, ...detail }));
      return;
    }
    log({ event: `autoscaler_${action}`, ...detail });
    await effect();
  };

  // Anything that cannot be read in full throws, and the pass changes nothing.
  const read = async () => {
    const [machines, items, podItems, secret] = await Promise.all([
      providers.list(),
      api.list(GPU_HOSTS),
      api.list(PODS),
      api.get(HOST_KEYS) as Promise<
        { data?: Record<string, string> | null } | undefined
      >,
    ]);
    const { hosts, invalid } = parseHosts(items);
    if (!hosts.length) throw new Error("No GpuHost could be read");
    const unreadable = invalid.find(
      ({ name }) => !name || name.startsWith(hostName(ELASTIC_ID_PREFIX)),
    );
    if (unreadable)
      throw new Error(`GpuHost ${unreadable.name} could not be read`);
    if (!secret) throw new Error("The elastic host key Secret is missing");

    const pods = podItems
      .map(clusterPod)
      .filter((pod): pod is ClusterPod => pod !== undefined);
    const elastic = hosts.filter(isElastic).map((host): Host => {
      const id = host.spec.instanceId;
      const machine = machines.find(
        (item) =>
          item.state !== DELETING &&
          item.instanceId === id &&
          item.id === providerInstanceId(host),
      );
      return {
        id,
        host,
        reservation: reservationOf(host),
        createdAt: Date.parse(host.metadata.creationTimestamp ?? "") || now(),
        registered: host.status?.observed?.lastSeen !== undefined,
        ...(machine && { machine }),
        pods: pods.filter((pod) => pod.node === hostName(id)),
      };
    });
    return {
      machines: machines.filter(({ state }) => state !== DELETING),
      hosts: elastic,
      named: new Set(
        hosts.map(
          (host) => `${host.spec.provider.name}/${providerInstanceId(host)}`,
        ),
      ),
      pods,
      keys: Object.keys(secret.data ?? {}).filter((id) =>
        id.startsWith(ELASTIC_ID_PREFIX),
      ),
    };
  };

  const removeMachine = (machine: Machine, reason: string) =>
    act("delete_machine", { id: machine.id, name: machine.name, reason }, () =>
      providers.remove(machine),
    );

  const deleteHost = async ({ id, host }: Host, reason: string) => {
    if (host.metadata.deletionTimestamp) return;
    await act("delete_host", { instance_id: id, reason }, () =>
      api.delete(`${GPU_HOSTS}/${host.metadata.name}`),
    );
  };

  // Why a machine is of no use: its provider stopped it, it did not enroll, or
  // it and its node have been silent. Each needs the operator's positive word
  // that the host does not answer, so an operator outage deletes nothing.
  const failure = async (item: Host): Promise<string | undefined> => {
    const { host, machine } = item;
    const age = now() - item.createdAt;
    if (machine && BROKEN.has(machine.state.toUpperCase()) && age > STARTING_MS)
      return `the provider reports it ${machine.state}`;
    const rollout = host.status?.rollout;
    if (
      rollout?.kind === "enroll" &&
      rollout.result === "Failed" &&
      !item.pods.length
    )
      return `it did not enroll: ${rollout.lastError}`;
    if (!item.registered)
      return age > config.registerMs && !enrolling(item, age)
        ? "it did not register"
        : undefined;
    const seen = Date.parse(host.status?.observed?.lastSeen ?? "");
    if (
      host.status?.observed?.reachable === false &&
      now() - seen > config.registerMs &&
      !(await node(item.id))?.ready
    )
      return "it has stopped answering";
  };

  // Cordons first, so no pod lands between the check and the deletion.
  const release = async (item: Host) => {
    const path = `${NODES}/${hostName(item.id)}`;
    const current = await node(item.id);
    const cordoned = current && !current.unschedulable;
    if (cordoned)
      await act("cordon", { instance_id: item.id }, () =>
        api.mergePatch(path, { spec: { unschedulable: true } }),
      );
    const landed =
      config.mode === "act" &&
      (await api.list(PODS))
        .map(clusterPod)
        .some((pod) => pod?.node === hostName(item.id));
    if (landed && !cordoned) return;
    if (landed)
      return act("uncordon", { instance_id: item.id }, () =>
        api.mergePatch(path, { spec: { unschedulable: false } }),
      );
    return deleteHost(item, "idle");
  };

  // The host and its machine are gone: delete what they left. The key goes
  // last, so an interrupted cleanup is picked up again.
  const cleanUp = (id: string) =>
    act("clean_up", { instance_id: id }, async () => {
      await removeDevice(id);
      await api.delete(`${SERVICES}/${hostName(id)}`);
      await api.delete(`${NODES}/${hostName(id)}`);
      await api.mergePatch(HOST_KEYS, { data: { [id]: null } });
    });

  const rent = async (reservation: string): Promise<boolean> => {
    if (now() < noRentUntil) return false;
    const id = newInstanceId();
    let rented = false;
    await act("rent", { reservation }, async () => {
      const key = randomBytes(48).toString("base64url");
      try {
        // Stored first, so whatever is made below is always cleaned up.
        await api.mergePatch(HOST_KEYS, {
          data: { [id]: Buffer.from(key).toString("base64") },
        });
        const bootstrap = await bootstrapKey(nebiusBootstrapId(id));
        const { runpod, nebius } = await images();
        const machine = await providers.rent({
          reservation,
          instanceId: id,
          bootstrapKey: bootstrap.key,
          runpodImage: runpod,
          nebiusImage: nebius,
        });
        if (!machine) {
          noRentUntil = now() + NO_CAPACITY_MS;
          log({ event: "autoscaler_no_capacity", level: "warn", reservation });
          await bootstrap.revoke();
          await api.mergePatch(HOST_KEYS, { data: { [id]: null } });
          return;
        }

        const { gpuSlots } = config.floor[reservation] ?? {};
        await api.create(GPU_HOSTS, {
          apiVersion: "fleet.gradiated.com/v1alpha1",
          kind: "GpuHost",
          metadata: {
            name: hostName(id),
            annotations: { [ELASTIC_ANNOTATION]: "true" },
            finalizers: [DRAIN_FINALIZER],
          },
          spec: {
            instanceId: id,
            provider: machine.provider,
            inventory: {
              gpuProduct: "H200",
              gpuCount: 1,
              cpu: machine.cpu,
              memoryGiB: machine.memoryGiB,
              ...(gpuSlots && { gpuSlots }),
            },
            extraTaints: [
              {
                key: RESERVED_TAINT,
                value: reservation,
                effect: "NoSchedule",
              },
            ],
            // Required by the schema; an elastic host's key is in HOST_KEYS.
            managementSecret: { key: `gradiated/prod/platform/gpu-host/${id}` },
          },
        });
        rented = true;
      } catch (error) {
        noRentUntil = now() + FAILED_RENT_MS;
        throw error;
      }
    });
    return rented;
  };

  const reconcile = async (): Promise<Summary> => {
    const state = await read();
    const time = now();
    acted = [];
    const failures: unknown[] = [];
    // One host's failure must not stop the others', nor hide itself.
    const attempt = async (effect: () => Promise<unknown>) => {
      try {
        await effect();
      } catch (error) {
        failures.push(error);
      }
    };

    // A machine no GpuHost names is a failed rental or a released host.
    for (const machine of state.machines)
      if (!state.named.has(`${machine.provider}/${machine.id}`))
        await attempt(() => removeMachine(machine, "no GpuHost"));

    const usable: Host[] = [];
    for (const item of state.hosts) {
      const missing = held(`missing/${item.id}`, !item.machine);
      if (!item.machine) {
        if (missing < MISSING_MS) {
          usable.push(item);
          continue;
        }
        await attempt(() => deleteHost(item, "its machine is gone"));
        // Nothing can drain from a machine that is gone, and no one else
        // removes its pods, which would hold the GpuHost forever.
        for (const pod of item.pods)
          await attempt(() =>
            act("delete_pod", { pod: pod.name, instance_id: item.id }, () =>
              api.delete(`${PODS}/${pod.name}?gracePeriodSeconds=0`),
            ),
          );
        continue;
      }

      let reason: string | undefined;
      try {
        reason = await failure(item);
      } catch (error) {
        // Kept, so nothing is rented as if it were gone.
        failures.push(error);
      }
      if (reason)
        await attempt(async () => {
          await deleteHost(item, reason);
          await removeMachine(item.machine!, reason);
        });
      else if (!item.host.metadata.deletionTimestamp) usable.push(item);
    }

    for (const id of state.keys) {
      const left =
        !state.hosts.some((item) => item.id === id) &&
        !state.machines.some((machine) => machine.instanceId === id);
      if (held(`left/${id}`, left) >= LEFTOVER_MS)
        await attempt(() => cleanUp(id));
    }

    // Each reservation's oldest machines are its floor; the rest are overflow.
    const floorLeft = new Map(
      Object.entries(config.floor).map(([name, { machines }]) => [
        name,
        machines,
      ]),
    );
    usable.sort((a, b) => a.createdAt - b.createdAt);
    const overflow = usable.filter(({ reservation }) => {
      const left = floorLeft.get(reservation) ?? 0;
      floorLeft.set(reservation, left - 1);
      return left <= 0;
    });

    const pending = state.pods.filter(
      (pod) =>
        pod.model &&
        !pod.node &&
        !pod.terminating &&
        pod.unschedulableSince !== undefined &&
        tolerates(pod, config.overflow),
    );
    // An empty host has room for new pods while it starts, and an overflow host
    // for as long as its node takes pods. A floor host still empty after that
    // must not suit the pods that wait.
    const roomy = new Set<Host>();
    for (const item of usable) {
      if (item.pods.length) continue;
      if (time - item.createdAt < config.registerMs) roomy.add(item);
      else if (overflow.includes(item))
        await attempt(async () => {
          const state = await node(item.id);
          if (state?.ready && !state.unschedulable) roomy.add(item);
        });
    }
    for (const item of overflow) {
      const idle = held(
        `idle/${item.id}`,
        item.registered &&
          !item.pods.length &&
          !(
            roomy.has(item) &&
            pending.some((pod) => tolerates(pod, item.reservation))
          ),
      );
      if (idle >= config.idleMs) await attempt(() => release(item));
    }

    // Draining machines still cost money, so they count against the cap.
    const floorTotal = Object.values(config.floor).reduce(
      (sum, { machines }) => sum + machines,
      0,
    );
    const machines = new Set([
      ...state.machines.map(({ instanceId }) => instanceId),
      ...state.hosts.map(({ id }) => id),
    ]);
    let count = machines.size;
    let refused = false;
    const tryRent = async (reservation: string) => {
      if (refused || count >= floorTotal + config.maxOverflow) return;
      const before = failures.length;
      await attempt(async () => {
        if (await rent(reservation)) count++;
        else refused = config.mode === "act";
      });
      refused ||= failures.length > before;
    };

    for (const [reservation, left] of floorLeft)
      for (let n = left; n > 0; n--) await tryRent(reservation);

    // Waiting pods go to the machines with room, floor machines first. A pod
    // left over for long enough gets its own machine.
    const room = [...roomy].map(({ reservation }) => ({
      reservation,
      slots: config.floor[reservation]?.gpuSlots ?? 1,
    }));
    for (const [reservation, left] of floorLeft)
      for (let n = left; n > 0; n--)
        room.push({
          reservation,
          slots: config.floor[reservation]?.gpuSlots ?? 1,
        });
    const unmet = pending
      .sort((a, b) => a.uid.localeCompare(b.uid))
      .filter((pod) => {
        const fits = room
          .filter(
            ({ reservation, slots }) =>
              slots > 0 && tolerates(pod, reservation),
          )
          .sort(
            (a, b) =>
              Number(a.reservation === config.overflow) -
              Number(b.reservation === config.overflow),
          )[0];
        if (fits) fits.slots--;
        return !fits;
      });
    const overdue = new Set(unmet.map(({ uid }) => uid));
    let overflowCount = overflow.length;
    for (const { uid } of pending)
      if (
        held(`unmet/${uid}`, overdue.has(uid)) >= config.pendingMs &&
        overdue.has(uid) &&
        overflowCount++ < config.maxOverflow
      )
        await tryRent(config.overflow);

    if (config.mode === "observe") {
      const observed = acted.join("\n");
      if (observed !== lastObserved)
        log({
          event: "autoscaler_would",
          actions: acted.map((item) => JSON.parse(item) as unknown),
        });
      lastObserved = observed;
    }
    if (failures.length)
      throw new AggregateError(
        failures,
        failures.map((error) => (error as Error).message).join("; "),
      );

    const summary: Summary = { machines: {}, unmet: unmet.length };
    for (const { reservation } of state.machines)
      summary.machines[reservation] = (summary.machines[reservation] ?? 0) + 1;
    return summary;
  };

  return { reconcile };
};
