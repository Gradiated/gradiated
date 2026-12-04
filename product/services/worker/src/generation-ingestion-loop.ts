import type { GenerationWriter } from "@gradiated/control";
import {
  SocketClosedUnexpectedlyError,
  type RedisClientType,
} from "@gradiated/valkey";

import { readConsumerGroupProgress, trimThreshold } from "./consumer-group.js";
import { WorkerInvariantError } from "./errors.js";
import {
  deadLetterEntry,
  deadLetterReasons,
  stallReasons,
  type DeadLetterReason,
  type StallReason,
} from "./generation-dead-letter.js";
import {
  parseGenerationStreamEntry,
  type GenerationStreamEntry,
  type StreamMessage,
} from "./generation-stream-entry.js";
import { serviceLog } from "./logging.js";
import { stopwatch, type WorkerMetrics } from "./metrics.js";

export type GenerationIngestionConfig = {
  stream: string;
  deadLetterStream: string;
  group: string;
  consumer: string;
  batchSize: number;
  claimIdleMs: number;
  readBlockMs: number;
};

export type IngestionTelemetry = Pick<
  WorkerMetrics,
  | "recordIngestedMessages"
  | "recordDeletedMessages"
  | "recordDeadLetteredMessage"
  | "recordStalledMessage"
  | "recordDeadLetterStreamLength"
  | "recordIngestionBacklog"
  | "recordPass"
>;

export type GenerationIngestion = {
  client: RedisClientType;
  writer: GenerationWriter;
  config: GenerationIngestionConfig;
  telemetry: IngestionTelemetry;
  onReady: () => Promise<void>;
  signal: AbortSignal;
};

type ParsedEntries = {
  valid: (GenerationStreamEntry & { id: string })[];
  deadLettered: { id: string; reason: DeadLetterReason }[];
  stalled: {
    id: string;
    error: WorkerInvariantError & { code: StallReason };
  }[];
};

const isCode = <Code extends string>(
  error: unknown,
  codes: readonly Code[],
): error is WorkerInvariantError & { code: Code } =>
  error instanceof WorkerInvariantError &&
  (codes as readonly string[]).includes(error.code);

const parseEntries = (
  entries: readonly (StreamMessage | null)[],
): ParsedEntries => {
  const parsed: ParsedEntries = { valid: [], deadLettered: [], stalled: [] };

  for (const entry of entries) {
    if (!entry) continue;

    try {
      parsed.valid.push({ id: entry.id, ...parseGenerationStreamEntry(entry) });
    } catch (error) {
      if (isCode(error, deadLetterReasons)) {
        parsed.deadLettered.push({ id: entry.id, reason: error.code });
      } else if (isCode(error, stallReasons)) {
        parsed.stalled.push({ id: entry.id, error });
      } else {
        throw error;
      }
    }
  }

  return parsed;
};

// A malformed entry gives the same result on every retry by any build, so a
// retry cannot succeed and would hold the trim and the settlement boundary.
const deadLetter = async (
  { client, config, telemetry }: GenerationIngestion,
  deadLettered: ParsedEntries["deadLettered"],
): Promise<void> => {
  for (const { id, reason } of deadLettered) {
    if (!(await deadLetterEntry(client, config, id, reason))) continue;

    serviceLog("error", "generation_entry_dead_lettered", {
      loop: "generation_ingestion",
      reason,
      stream_entry_id: id,
    });
    telemetry.recordDeadLetteredMessage(reason);
  }
};

// A schema rejection may only mean this replica is older than the gateway, so
// the entry stays pending: the trim and settlement stop at it, and the loop
// fails and retries until a worker that accepts the event ingests it.
const stall = (
  { telemetry }: GenerationIngestion,
  stalled: ParsedEntries["stalled"],
): void => {
  for (const { id, error } of stalled) {
    serviceLog("error", "generation_entry_stalled", {
      loop: "generation_ingestion",
      reason: error.code,
      stream_entry_id: id,
    });
    telemetry.recordStalledMessage(error.code);
  }

  if (stalled[0]) throw stalled[0].error;
};

// Each insert waits for an async-insert flush, so the batch inserts
// concurrently to share flushes. Valid entries after a stalled entry are still
// ingested; settlement does not pass the stalled entry.
const consume = async (
  ingestion: GenerationIngestion,
  entries: readonly (StreamMessage | null)[],
): Promise<number> => {
  const { client, writer, config } = ingestion;
  const { valid, deadLettered, stalled } = parseEntries(entries);

  const inserts = await Promise.allSettled(
    valid.map(({ event, slotId }) => writer.insertGeneration(event, slotId)),
  );
  const insertedIds = valid
    .filter((_entry, index) => inserts[index]?.status === "fulfilled")
    .map(({ id }) => id);
  const failedInsert = inserts.find((insert) => insert.status === "rejected");

  if (insertedIds.length > 0) {
    await client.xAck(config.stream, config.group, insertedIds);
  }

  await deadLetter(ingestion, deadLettered);

  if (failedInsert) throw failedInsert.reason;
  stall(ingestion, stalled);

  return insertedIds.length;
};

const ensureConsumerGroup = async ({
  client,
  config,
}: GenerationIngestion): Promise<void> => {
  try {
    await client.xGroupCreate(config.stream, config.group, "0", {
      MKSTREAM: true,
    });
  } catch (error) {
    if (!(error instanceof Error) || !error.message.includes("BUSYGROUP")) {
      throw error;
    }
  }
};

const reportDeleted = (telemetry: IngestionTelemetry, count: number): void => {
  if (count === 0) return;

  serviceLog("error", "generation_entry_deleted", {
    loop: "generation_ingestion",
    dependency: "valkey",
  });
  telemetry.recordDeletedMessages(count);
};

const recoverStale = async (ingestion: GenerationIngestion): Promise<void> => {
  const { client, config, telemetry } = ingestion;
  let cursor = "0-0";

  do {
    const claimed = await client.xAutoClaim(
      config.stream,
      config.group,
      config.consumer,
      config.claimIdleMs,
      cursor,
      { COUNT: config.batchSize },
    );
    const consumed = await consume(ingestion, claimed.messages);

    telemetry.recordIngestedMessages("recovered", consumed);
    reportDeleted(telemetry, claimed.deletedMessages.length);
    cursor = claimed.nextId;
  } while (cursor !== "0-0" && !ingestion.signal.aborted);
};

// ElastiCache closes IAM-authenticated connections after 12 hours, usually
// during this blocking read. The client reconnects on its own.
const readGroup = async ({ client, config }: GenerationIngestion) => {
  try {
    return await client.xReadGroup(
      config.group,
      config.consumer,
      { key: config.stream, id: ">" },
      { COUNT: config.batchSize, BLOCK: config.readBlockMs },
    );
  } catch (error) {
    if (error instanceof SocketClosedUnexpectedlyError) return null;

    throw error;
  }
};

const readNew = async (ingestion: GenerationIngestion): Promise<void> => {
  const { telemetry } = ingestion;
  const streams = await readGroup(ingestion);

  for (const stream of streams ?? []) {
    const consumed = await consume(ingestion, stream.messages);

    telemetry.recordIngestedMessages("new", consumed);
  }
};

const recordBacklogAndTrim = async ({
  client,
  config,
  telemetry,
}: GenerationIngestion): Promise<void> => {
  const progress = await readConsumerGroupProgress(client, config);

  telemetry.recordDeadLetterStreamLength(
    await client.xLen(config.deadLetterStream),
  );

  telemetry.recordIngestionBacklog({
    pending: progress.pending,
    unread: progress.unread,
    oldestPendingMilliseconds: progress.oldestPending?.milliseconds ?? null,
  });

  const threshold = trimThreshold(progress);
  if (!threshold) return;

  await client.xTrim(config.stream, "MINID", threshold, {
    strategyModifier: "=",
  });
};

export const runGenerationIngestionLoop = async (
  ingestion: GenerationIngestion,
): Promise<void> => {
  await ensureConsumerGroup(ingestion);
  await ingestion.onReady();

  while (!ingestion.signal.aborted) {
    const elapsedSeconds = stopwatch();

    await recoverStale(ingestion);
    if (!ingestion.signal.aborted) await readNew(ingestion);
    await recordBacklogAndTrim(ingestion);

    ingestion.telemetry.recordPass("generation_ingestion", elapsedSeconds());
  }
};
