import { randomUUID } from "node:crypto";

import type { GenerationWriter } from "@gradiated/control";
import type { RedisClientType } from "@gradiated/valkey";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import {
  deadLetterEntry,
  deadLetterScript,
  deadLetterStreamKey,
  operatorClaimScript,
  operatorMoveReason,
} from "../src/generation-dead-letter.js";
import {
  parseGenerationStreamEntry,
  type StreamMessage,
} from "../src/generation-stream-entry.js";
import {
  runGenerationIngestionLoop,
  type GenerationIngestionConfig,
  type IngestionTelemetry,
} from "../src/generation-ingestion-loop.js";
import {
  generationSettled,
  ingestionTelemetry,
  mispricedFields,
  recordingClickHouse,
  streamFields,
} from "./support/generation.js";
import { serviceLog } from "../src/logging.js";
import { connectTestValkey } from "./support/valkey.js";

// This build rejects the made-up `future_field` property, as an older worker
// rejects a field a newer gateway emits. Setting the flag stands in for a newer
// worker build that accepts it.
const newerWorker = vi.hoisted(() => ({ acceptsFutureField: false }));

vi.mock("../src/generation-stream-entry.js", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../src/generation-stream-entry.js")>();

  return {
    ...actual,
    parseGenerationStreamEntry: (entry: StreamMessage) => {
      if (!newerWorker.acceptsFutureField || !entry.message.properties) {
        return actual.parseGenerationStreamEntry(entry);
      }

      const properties = JSON.parse(entry.message.properties) as Record<
        string,
        unknown
      >;
      delete properties.future_field;

      return actual.parseGenerationStreamEntry({
        ...entry,
        message: { ...entry.message, properties: JSON.stringify(properties) },
      });
    },
  };
});

// The service logger drops errors beyond ten a second, so log assertions in a
// fast test file use the calls rather than the emitted lines.
vi.mock("../src/logging.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/logging.js")>();

  return { serviceLog: vi.fn(actual.serviceLog) };
});

const slotId = "20260815T123000Z-300s-v1";
const nextSlotId = "20260815T123500Z-300s-v1";
const slotMilliseconds = Date.parse("2026-08-15T12:31:00.000Z");
const nextSlotMilliseconds = Date.parse("2026-08-15T12:36:00.000Z");

let client: RedisClientType;

beforeAll(async () => {
  client = await connectTestValkey();
});

afterAll(async () => {
  await client.close();
});

const streamConfig = (): GenerationIngestionConfig => {
  const stream = `generation-settled-test:{${randomUUID()}}`;

  return {
    batchSize: 10,
    claimIdleMs: 50,
    consumer: "consumer-a",
    deadLetterStream: deadLetterStreamKey(stream),
    group: `group-${randomUUID()}`,
    readBlockMs: 100,
    stream,
  };
};

const generationId = (index: number): string =>
  `0198ad73-a200-7000-8000-${index.toString().padStart(12, "0")}`;

const addGeneration = async (
  stream: string,
  id: string,
  index: number,
): Promise<string> =>
  client.xAdd(
    stream,
    id,
    streamFields(generationSettled({ generation_id: generationId(index) })),
  );

const futureFieldFields = (id: string): Record<string, string> => {
  const event = generationSettled({ generation_id: id });

  return {
    generation_id: id,
    properties: JSON.stringify({
      ...event.properties,
      future_field: "a newer gateway's",
    }),
  };
};

const runOnePass = async (
  writer: GenerationWriter,
  config: GenerationIngestionConfig,
  telemetry: IngestionTelemetry = ingestionTelemetry(),
): Promise<void> => {
  const controller = new AbortController();
  vi.mocked(telemetry.recordPass).mockImplementation(() => controller.abort());

  await runGenerationIngestionLoop({
    client,
    writer,
    config,
    telemetry,
    onReady: async () => undefined,
    signal: controller.signal,
  });
};

const leavePendingWithDeadConsumer = async (
  options: GenerationIngestionConfig,
  id: string,
): Promise<void> => {
  await client.xGroupCreate(options.stream, options.group, "0", {
    MKSTREAM: true,
  });
  await addGeneration(options.stream, id, 1);
  await client.xReadGroup(
    options.group,
    "dead-consumer",
    { key: options.stream, id: ">" },
    { COUNT: 1 },
  );
};

const pendingCount = async (options: GenerationIngestionConfig) =>
  (await client.xPending(options.stream, options.group)).pending;

const streamIds = async (stream: string) =>
  (await client.xRange(stream, "-", "+")).map((entry) => entry.id);

const sleep = (milliseconds: number) =>
  new Promise((resolve) => setTimeout(resolve, milliseconds));

describe("generation ingestion loop against Valkey", () => {
  it("inserts each entry with its slot, then acknowledges and trims it", async () => {
    const options = streamConfig();
    const clickHouse = recordingClickHouse();
    await addGeneration(options.stream, `${slotMilliseconds}-1`, 1);
    await addGeneration(options.stream, `${slotMilliseconds}-2`, 2);
    await addGeneration(options.stream, `${nextSlotMilliseconds}-0`, 3);

    await runOnePass(clickHouse.writer, options);

    expect(clickHouse.inserted).toEqual([
      { id: generationId(1), slotId },
      { id: generationId(2), slotId },
      { id: generationId(3), slotId: nextSlotId },
    ]);
    expect(await pendingCount(options)).toBe(0);
    expect(await client.xLen(options.stream)).toBe(0);
  });

  it("leaves a failed insert pending and untrimmed", async () => {
    const options = streamConfig();
    const clickHouse = recordingClickHouse();
    clickHouse.failWith(new Error("ClickHouse unavailable"));
    await addGeneration(options.stream, `${slotMilliseconds}-1`, 1);

    await expect(runOnePass(clickHouse.writer, options)).rejects.toThrow(
      "ClickHouse unavailable",
    );

    expect(await pendingCount(options)).toBe(1);
    expect(await client.xLen(options.stream)).toBe(1);
  });

  it("acknowledges the other entries of a batch when one insert fails", async () => {
    const options = streamConfig();
    const clickHouse = recordingClickHouse();
    const failedId = `${slotMilliseconds}-2`;
    clickHouse.failWith(new Error("ClickHouse unavailable"), generationId(2));
    await addGeneration(options.stream, `${slotMilliseconds}-1`, 1);
    await addGeneration(options.stream, failedId, 2);
    await addGeneration(options.stream, `${slotMilliseconds}-3`, 3);

    await expect(runOnePass(clickHouse.writer, options)).rejects.toThrow(
      "ClickHouse unavailable",
    );

    expect(clickHouse.inserted).toEqual([
      { id: generationId(1), slotId },
      { id: generationId(3), slotId },
    ]);
    const pending = await client.xPendingRange(
      options.stream,
      options.group,
      "-",
      "+",
      10,
    );
    expect(pending.map((entry) => entry.id)).toEqual([failedId]);
  });

  it("inserts the entries of a batch concurrently", async () => {
    const options = streamConfig();
    const started: string[] = [];
    let release: () => void = () => undefined;
    const released = new Promise<void>((resolve) => {
      release = resolve;
    });
    const writer: GenerationWriter = {
      insertGeneration: async (event) => {
        started.push(event.generation_id);
        if (started.length === 3) release();

        await released;
      },
    };
    await addGeneration(options.stream, `${slotMilliseconds}-1`, 1);
    await addGeneration(options.stream, `${slotMilliseconds}-2`, 2);
    await addGeneration(options.stream, `${slotMilliseconds}-3`, 3);

    await runOnePass(writer, options);

    expect(started).toHaveLength(3);
    expect(await pendingCount(options)).toBe(0);
  });

  it("restarts against an existing consumer group", async () => {
    const options = streamConfig();
    const clickHouse = recordingClickHouse();
    await runOnePass(clickHouse.writer, options);
    await addGeneration(options.stream, `${slotMilliseconds}-1`, 1);

    await runOnePass(clickHouse.writer, options);

    expect(clickHouse.inserted).toEqual([{ id: generationId(1), slotId }]);
    expect(await pendingCount(options)).toBe(0);
  });

  it("rejects when the consumer group cannot be created", async () => {
    const options = streamConfig();
    await client.set(options.stream, "not a stream");

    await expect(
      runOnePass(recordingClickHouse().writer, options),
    ).rejects.toThrow("WRONGTYPE");

    await client.del(options.stream);
  });

  it("reclaims an entry that a dead consumer left pending", async () => {
    const options = streamConfig();
    const clickHouse = recordingClickHouse();
    const telemetry = ingestionTelemetry();
    await leavePendingWithDeadConsumer(options, `${slotMilliseconds}-1`);
    await sleep(options.claimIdleMs + 20);

    await runOnePass(clickHouse.writer, options, telemetry);

    expect(clickHouse.inserted).toEqual([{ id: generationId(1), slotId }]);
    const processed = vi.mocked(telemetry.recordIngestedMessages).mock.calls;
    expect(processed).toContainEqual(["recovered", 1]);
    expect(processed).not.toContainEqual(["new", 1]);
    expect(await pendingCount(options)).toBe(0);
    expect(await client.xLen(options.stream)).toBe(0);
  });

  it("reports and releases a pending entry that left the stream", async () => {
    const options = streamConfig();
    const telemetry = ingestionTelemetry();
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
    const deletedId = `${slotMilliseconds}-1`;
    await leavePendingWithDeadConsumer(options, deletedId);
    await client.xDel(options.stream, deletedId);
    await sleep(options.claimIdleMs + 20);

    await runOnePass(recordingClickHouse().writer, options, telemetry);

    expect(telemetry.recordDeletedMessages).toHaveBeenCalledWith(1);
    expect(log).toHaveBeenCalledWith(
      expect.stringContaining('"event":"generation_entry_deleted"'),
    );
    expect(await pendingCount(options)).toBe(0);
    log.mockRestore();
  });

  it.each([
    [
      "a missing field",
      "EINVALID_STREAM_ENTRY",
      { generation_id: generationId(9) },
    ],
    [
      "an empty field",
      "EINVALID_STREAM_ENTRY",
      { generation_id: generationId(9), properties: "" },
    ],
    [
      "invalid JSON",
      "EINVALID_GENERATION_JSON",
      { generation_id: generationId(9), properties: '{"prompt":"secret"' },
    ],
  ])(
    "dead-letters an entry with %s and ingests the entries around it",
    async (_case, reason, poison) => {
      const options = streamConfig();
      const clickHouse = recordingClickHouse();
      const telemetry = ingestionTelemetry();
      const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
      const poisonId = `${slotMilliseconds}-2`;
      await addGeneration(options.stream, `${slotMilliseconds}-1`, 1);
      await client.xAdd(options.stream, poisonId, poison);
      await addGeneration(options.stream, `${slotMilliseconds}-3`, 3);

      await runOnePass(clickHouse.writer, options, telemetry);

      expect(clickHouse.inserted).toEqual([
        { id: generationId(1), slotId },
        { id: generationId(3), slotId },
      ]);
      expect(await pendingCount(options)).toBe(0);
      expect(await client.xLen(options.stream)).toBe(0);
      const dead = await client.xRange(options.deadLetterStream, "-", "+");
      expect(dead.map((entry) => entry.message)).toEqual([
        {
          ...poison,
          dead_letter_source_id: poisonId,
          dead_letter_reason: reason,
        },
      ]);
      expect(
        telemetry.recordDeadLetteredMessage,
      ).toHaveBeenCalledExactlyOnceWith(reason);
      expect(telemetry.recordStalledMessage).not.toHaveBeenCalled();
      expect(telemetry.recordDeadLetterStreamLength).toHaveBeenLastCalledWith(
        1,
      );
      const lines = log.mock.calls.map(([line]) => String(line));
      expect(lines).toContainEqual(
        expect.stringContaining('"event":"generation_entry_dead_lettered"'),
      );
      expect(lines.join("\n")).not.toContain("secret");
      expect(lines.join("\n")).not.toContain(generationId(9));
      log.mockRestore();
    },
  );

  it.each([
    [
      "an extra stream field",
      "EUNEXPECTED_STREAM_FIELD",
      {
        ...streamFields(generationSettled({ generation_id: generationId(9) })),
        prompt: "secret",
      },
    ],
    [
      "an unknown property",
      "EINVALID_GENERATION_EVENT",
      futureFieldFields(generationId(9)),
    ],
    [
      "a newer schema version",
      "EINVALID_GENERATION_EVENT",
      {
        generation_id: generationId(9),
        properties: JSON.stringify({
          ...generationSettled().properties,
          event_schema_version: 2,
        }),
      },
    ],
    [
      "an invalid event",
      "EINVALID_GENERATION_EVENT",
      { generation_id: generationId(9), properties: JSON.stringify({}) },
    ],
    [
      "a charge that differs from its components",
      "EINVALID_GENERATION_EVENT",
      mispricedFields(generationSettled({ generation_id: generationId(9) })),
    ],
  ])(
    "stalls on an entry with %s without acknowledging or dead-lettering it",
    async (_case, code, poison) => {
      const options = streamConfig();
      const clickHouse = recordingClickHouse();
      const telemetry = ingestionTelemetry();
      const poisonId = `${slotMilliseconds}-2`;
      await addGeneration(options.stream, `${slotMilliseconds}-1`, 1);
      await client.xAdd(options.stream, poisonId, poison);
      await addGeneration(options.stream, `${slotMilliseconds}-3`, 3);

      await expect(
        runOnePass(clickHouse.writer, options, telemetry),
      ).rejects.toMatchObject({ code });
      await expect(
        runOnePass(
          clickHouse.writer,
          { ...options, claimIdleMs: 0 },
          telemetry,
        ),
      ).rejects.toMatchObject({ code });

      expect(clickHouse.inserted).toEqual([
        { id: generationId(1), slotId },
        { id: generationId(3), slotId },
      ]);
      const pending = await client.xPendingRange(
        options.stream,
        options.group,
        "-",
        "+",
        10,
      );
      expect(pending.map((entry) => entry.id)).toEqual([poisonId]);
      expect(await streamIds(options.stream)).toContain(poisonId);
      expect(await client.xLen(options.deadLetterStream)).toBe(0);
      expect(telemetry.recordDeadLetteredMessage).not.toHaveBeenCalled();
      expect(telemetry.recordStalledMessage).toHaveBeenCalledTimes(2);
      expect(telemetry.recordStalledMessage).toHaveBeenCalledWith(code);
      expect(serviceLog).toHaveBeenCalledWith(
        "error",
        "generation_entry_stalled",
        {
          loop: "generation_ingestion",
          reason: code,
          stream_entry_id: poisonId,
        },
      );
    },
  );

  it("resumes a stalled stream once a worker that accepts the event runs", async () => {
    const options = streamConfig();
    const clickHouse = recordingClickHouse();
    const stalledId = `${slotMilliseconds}-2`;
    await addGeneration(options.stream, `${slotMilliseconds}-1`, 1);
    await client.xAdd(
      options.stream,
      stalledId,
      futureFieldFields(generationId(9)),
    );
    await addGeneration(options.stream, `${slotMilliseconds}-3`, 3);

    await expect(runOnePass(clickHouse.writer, options)).rejects.toMatchObject({
      code: "EINVALID_GENERATION_EVENT",
    });
    expect(await pendingCount(options)).toBe(1);

    newerWorker.acceptsFutureField = true;
    try {
      await runOnePass(clickHouse.writer, { ...options, claimIdleMs: 0 });
    } finally {
      newerWorker.acceptsFutureField = false;
    }

    expect(clickHouse.inserted.map(({ id }) => id)).toEqual([
      generationId(1),
      generationId(3),
      generationId(9),
    ]);
    expect(await pendingCount(options)).toBe(0);
    expect(await client.xLen(options.stream)).toBe(0);
    expect(await client.xLen(options.deadLetterStream)).toBe(0);
  });

  it("resumes a stalled stream once an operator moves the entry aside", async () => {
    const options = streamConfig();
    const clickHouse = recordingClickHouse();
    const stalledId = `${slotMilliseconds}-2`;
    const stalledFields = futureFieldFields(generationId(9));
    await addGeneration(options.stream, `${slotMilliseconds}-1`, 1);
    await client.xAdd(options.stream, stalledId, stalledFields);
    await addGeneration(options.stream, `${slotMilliseconds}-3`, 3);
    await expect(runOnePass(clickHouse.writer, options)).rejects.toMatchObject({
      code: "EINVALID_GENERATION_EVENT",
    });

    // What `gradctl usage dead-letters move --apply` sends for each entry.
    const operator = { ...options, consumer: "gradctl" };
    const claim = async () =>
      client.eval(operatorClaimScript, {
        keys: [options.stream],
        arguments: [options.group, operator.consumer, stalledId],
      });
    const move = async () =>
      deadLetterEntry(
        client,
        operator,
        stalledId,
        operatorMoveReason,
        "gateway bug: no worker accepts future_field",
      );

    // gradctl first checks the entry with the worker's parser in the pod and
    // moves it only if the parser rejects it with a stall reason: a valid
    // entry is pending only while storage fails, and moving it would bill and
    // dead-letter the generation.
    expect(() =>
      parseGenerationStreamEntry({ id: stalledId, message: stalledFields }),
    ).toThrow(expect.objectContaining({ code: "EINVALID_GENERATION_EVENT" }));

    // Delivered once, it could be in a worker's ClickHouse insert right now.
    expect(await claim()).toEqual([0, 1]);
    expect(await move()).toBe(false);

    // The worker rejects it again on the next pass, so it is stalled.
    await expect(
      runOnePass(clickHouse.writer, { ...options, claimIdleMs: 0 }),
    ).rejects.toMatchObject({ code: "EINVALID_GENERATION_EVENT" });
    expect(await claim()).toEqual([1, 2]);
    expect(await move()).toBe(true);
    expect(await claim()).toEqual([0, 0]);
    expect(await move()).toBe(false);

    await runOnePass(clickHouse.writer, { ...options, claimIdleMs: 0 });

    expect(clickHouse.inserted.map(({ id }) => id)).toEqual([
      generationId(1),
      generationId(3),
    ]);
    expect(await pendingCount(options)).toBe(0);
    expect(await client.xLen(options.stream)).toBe(0);
    const dead = await client.xRange(options.deadLetterStream, "-", "+");
    expect(dead.map((entry) => entry.message)).toEqual([
      {
        ...stalledFields,
        dead_letter_source_id: stalledId,
        dead_letter_reason: "EMOVED_BY_OPERATOR",
        dead_letter_note: "gateway bug: no worker accepts future_field",
      },
    ]);
  });

  it("never trims the dead-letter stream", async () => {
    const options = streamConfig();
    const telemetry = ingestionTelemetry();
    await client.xAdd(options.deadLetterStream, "1-1", { earlier: "entry" });
    for (let index = 1; index <= 3; index += 1) {
      await client.xAdd(options.stream, `${slotMilliseconds}-${index}`, {
        generation_id: generationId(index),
        properties: "{not json",
      });
    }

    await runOnePass(recordingClickHouse().writer, options, telemetry);

    expect(await streamIds(options.deadLetterStream)).toHaveLength(4);
    expect(await streamIds(options.deadLetterStream)).toContain("1-1");
    expect(telemetry.recordDeadLetterStreamLength).toHaveBeenLastCalledWith(4);
    expect(deadLetterScript).not.toMatch(/MAXLEN|MINID|XTRIM/i);
  });

  it("dead-letters a rejected entry that a dead consumer left pending", async () => {
    const options = streamConfig();
    const telemetry = ingestionTelemetry();
    const poisonId = `${slotMilliseconds}-1`;
    const poison = { generation_id: generationId(9), properties: "{not json" };
    await client.xGroupCreate(options.stream, options.group, "0", {
      MKSTREAM: true,
    });
    await client.xAdd(options.stream, poisonId, poison);
    await client.xReadGroup(
      options.group,
      "dead-consumer",
      { key: options.stream, id: ">" },
      { COUNT: 1 },
    );
    await sleep(options.claimIdleMs + 20);

    await runOnePass(recordingClickHouse().writer, options, telemetry);

    expect(await pendingCount(options)).toBe(0);
    expect(await client.xLen(options.stream)).toBe(0);
    expect(await client.xLen(options.deadLetterStream)).toBe(1);
    expect(telemetry.recordDeadLetteredMessage).toHaveBeenCalledExactlyOnceWith(
      "EINVALID_GENERATION_JSON",
    );
  });

  it("leaves an entry pending that another consumer still owns", async () => {
    const options = streamConfig();
    const poisonId = `${slotMilliseconds}-1`;
    await client.xGroupCreate(options.stream, options.group, "0", {
      MKSTREAM: true,
    });
    await client.xAdd(options.stream, poisonId, {
      generation_id: generationId(9),
      properties: "{not json",
    });
    await client.xReadGroup(
      options.group,
      "other-consumer",
      { key: options.stream, id: ">" },
      { COUNT: 1 },
    );

    expect(
      await deadLetterEntry(
        client,
        options,
        poisonId,
        "EINVALID_GENERATION_JSON",
      ),
    ).toBe(false);

    expect(await pendingCount(options)).toBe(1);
    expect(await client.xLen(options.stream)).toBe(1);
    expect(await client.xLen(options.deadLetterStream)).toBe(0);
  });

  it("does not dead-letter an entry whose insert failed", async () => {
    const options = streamConfig();
    const clickHouse = recordingClickHouse();
    const telemetry = ingestionTelemetry();
    clickHouse.failWith(new Error("ClickHouse unavailable"));
    await addGeneration(options.stream, `${slotMilliseconds}-1`, 1);

    await expect(
      runOnePass(clickHouse.writer, options, telemetry),
    ).rejects.toThrow("ClickHouse unavailable");
    await expect(
      runOnePass(clickHouse.writer, { ...options, claimIdleMs: 0 }, telemetry),
    ).rejects.toThrow("ClickHouse unavailable");

    expect(await pendingCount(options)).toBe(1);
    expect(await client.xLen(options.stream)).toBe(1);
    expect(await client.xLen(options.deadLetterStream)).toBe(0);
    expect(telemetry.recordDeadLetteredMessage).not.toHaveBeenCalled();
  });

  it("leaves a rejected entry pending when Valkey refuses the dead-letter write", async () => {
    const options = streamConfig();
    const telemetry = ingestionTelemetry();
    const poisonId = `${slotMilliseconds}-2`;
    await addGeneration(options.stream, `${slotMilliseconds}-1`, 1);
    await client.xAdd(options.stream, poisonId, {
      generation_id: generationId(9),
      properties: "{not json",
    });
    await client.set(options.deadLetterStream, "not a stream");

    await expect(
      runOnePass(recordingClickHouse().writer, options, telemetry),
    ).rejects.toThrow("WRONGTYPE");

    const pending = await client.xPendingRange(
      options.stream,
      options.group,
      "-",
      "+",
      10,
    );
    expect(pending.map((entry) => entry.id)).toEqual([poisonId]);
    expect(await streamIds(options.stream)).toContain(poisonId);
    expect(telemetry.recordDeadLetteredMessage).not.toHaveBeenCalled();
    await client.del(options.deadLetterStream);
  });

  it("acknowledges the recovered batch but leaves new work unread on shutdown", async () => {
    const controller = new AbortController();
    const options = { ...streamConfig(), claimIdleMs: 0 };
    const telemetry = ingestionTelemetry();
    const clickHouse = recordingClickHouse();
    await leavePendingWithDeadConsumer(options, `${slotMilliseconds}-1`);
    await addGeneration(options.stream, `${slotMilliseconds}-2`, 2);
    vi.mocked(telemetry.recordIngestedMessages).mockImplementation(() =>
      controller.abort(),
    );

    await runGenerationIngestionLoop({
      client,
      writer: clickHouse.writer,
      config: options,
      telemetry,
      onReady: async () => undefined,
      signal: controller.signal,
    });

    expect(clickHouse.inserted).toHaveLength(1);
    expect(await pendingCount(options)).toBe(0);
    expect(telemetry.recordIngestedMessages).not.toHaveBeenCalledWith(
      "new",
      expect.anything(),
    );
  });

  it("stops after the current blocking read when aborted", async () => {
    const controller = new AbortController();
    const telemetry = ingestionTelemetry();

    await runGenerationIngestionLoop({
      client,
      writer: recordingClickHouse().writer,
      config: { ...streamConfig(), readBlockMs: 200 },
      telemetry,
      onReady: async () => {
        setTimeout(() => controller.abort(), 20);
      },
      signal: controller.signal,
    });

    expect(telemetry.recordPass).toHaveBeenCalledOnce();
  });

  it("keeps consuming when Valkey closes the connection during a blocking read", async () => {
    const controller = new AbortController();
    const options = { ...streamConfig(), readBlockMs: 5_000 };
    const telemetry = ingestionTelemetry();
    const clickHouse = recordingClickHouse();
    const loopClient = await connectTestValkey();
    const loopClientId = await loopClient.clientId();
    loopClient.on("error", () => undefined);
    vi.mocked(telemetry.recordIngestedMessages).mockImplementation(
      (_source, count) => {
        if (count > 0) controller.abort();
      },
    );

    await runGenerationIngestionLoop({
      client: loopClient,
      writer: clickHouse.writer,
      config: options,
      telemetry,
      onReady: async () => {
        setTimeout(async () => {
          await client.sendCommand([
            "CLIENT",
            "KILL",
            "ID",
            String(loopClientId),
          ]);
          await addGeneration(options.stream, `${slotMilliseconds}-1`, 1);
        }, 50);
      },
      signal: controller.signal,
    });

    expect(clickHouse.inserted).toEqual([{ id: generationId(1), slotId }]);
    expect(await pendingCount(options)).toBe(0);
    await loopClient.close();
  });

  it("reports the entry that another consumer still holds as backlog", async () => {
    const options = streamConfig();
    const telemetry = ingestionTelemetry();
    const clickHouse = recordingClickHouse();
    await leavePendingWithDeadConsumer(options, `${slotMilliseconds}-1`);
    await addGeneration(options.stream, `${slotMilliseconds}-2`, 2);

    await runOnePass(
      clickHouse.writer,
      { ...options, claimIdleMs: 60_000 },
      telemetry,
    );

    expect(clickHouse.inserted).toEqual([{ id: generationId(2), slotId }]);
    expect(telemetry.recordIngestionBacklog).toHaveBeenCalledWith({
      pending: 1,
      unread: 0,
      oldestPendingMilliseconds: slotMilliseconds,
    });
  });
});
