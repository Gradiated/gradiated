import type { RedisClientType } from "@gradiated/valkey";

import type { WorkerErrorCode } from "./errors.js";

// Entries that no worker build can ever read: garbled or missing fields,
// properties that are not JSON, or an ID that maps to no settlement slot. They
// are moved aside so the trim and the settlement boundary can pass them.
export type DeadLetterReason = Extract<
  WorkerErrorCode,
  | "EINVALID_STREAM_ENTRY"
  | "EINVALID_GENERATION_JSON"
  | "EINVALID_STREAM_ID"
  | "EINVALID_SETTLEMENT_SLOT"
>;

export const deadLetterReasons: readonly DeadLetterReason[] = [
  "EINVALID_STREAM_ENTRY",
  "EINVALID_GENERATION_JSON",
  "EINVALID_STREAM_ID",
  "EINVALID_SETTLEMENT_SLOT",
];

// Well-formed entries this build's schema rejects. A newer gateway can emit
// them before every worker replica accepts them, or after a worker rollback,
// so they stay pending and stall the stream until a worker that accepts them
// runs. Dead-lettering them would stop billing them without anyone noticing.
export type StallReason = Extract<
  WorkerErrorCode,
  "EINVALID_GENERATION_EVENT" | "EUNEXPECTED_STREAM_FIELD"
>;

export const stallReasons: readonly StallReason[] = [
  "EINVALID_GENERATION_EVENT",
  "EUNEXPECTED_STREAM_FIELD",
];

// Valkey Cluster hashes only the first non-empty {tag}; without one it hashes
// the whole key, so wrapping the key in braces keeps the same slot.
export const deadLetterStreamKey = (stream: string): string => {
  const open = stream.indexOf("{");
  const close = open === -1 ? -1 : stream.indexOf("}", open + 1);

  if (!/[{}]/.test(stream)) return `{${stream}}-dead`;

  if (close <= open + 1) {
    throw new Error("Generation stream key has an empty or unclosed hash tag");
  }

  const base = stream.slice(0, open).replace(/:$/, "");

  return `${base}-dead${stream.slice(base.length)}`;
};

// An operator moves a stalled entry aside with this reason and a note when no
// worker build will ever accept it (gradctl usage dead-letters move). It claims
// the entry for its own consumer with operatorClaimScript, then runs
// deadLetterScript, as the worker does.
export const operatorMoveReason = "EMOVED_BY_OPERATOR";

// Claims a pending entry for the operator's consumer only if it was delivered
// more than once. A stalled entry is retried on every pass; an entry delivered
// once may be in a worker's ClickHouse insert right now, and moving it would
// both bill and dead-letter that generation. KEYS[1] generation stream,
// ARGV[1] group, ARGV[2] consumer, ARGV[3] entry ID. Returns {claimed (0 or 1),
// delivery count (0 if not pending)}. gradctl keeps a verbatim copy.
export const operatorClaimScript = `
local pending = redis.call('XPENDING', KEYS[1], ARGV[1], ARGV[3], ARGV[3], 1)
if #pending == 0 then return {0, 0} end
local deliveries = pending[1][4]
if deliveries <= 1 then return {0, deliveries} end
redis.call('XCLAIM', KEYS[1], ARGV[1], ARGV[2], 0, ARGV[3], 'JUSTID')
return {1, deliveries}`;

// Copies the entry only while this consumer still owns it, then acknowledges
// and deletes it in the same script, so the entry is never lost or duplicated.
// The dead-letter stream is never trimmed: each entry is an unbilled
// generation until an operator replays it (gradctl usage dead-letters).
// gradctl keeps a verbatim copy of this script; its tests compare the two.
export const deadLetterScript = `
local pending = redis.call('XPENDING', KEYS[1], ARGV[1], ARGV[3], ARGV[3], 1)
if #pending == 0 or pending[1][2] ~= ARGV[2] then return 0 end
local entries = redis.call('XRANGE', KEYS[1], ARGV[3], ARGV[3])
if #entries == 0 then return 0 end
local fields = entries[1][2]
table.insert(fields, 'dead_letter_source_id')
table.insert(fields, ARGV[3])
table.insert(fields, 'dead_letter_reason')
table.insert(fields, ARGV[4])
if ARGV[5] then
  table.insert(fields, 'dead_letter_note')
  table.insert(fields, ARGV[5])
end
redis.call('XADD', KEYS[2], '*', unpack(fields))
redis.call('XACK', KEYS[1], ARGV[1], ARGV[3])
redis.call('XDEL', KEYS[1], ARGV[3])
return 1`;

export const deadLetterEntry = async (
  client: Pick<RedisClientType, "eval">,
  config: {
    stream: string;
    deadLetterStream: string;
    group: string;
    consumer: string;
  },
  id: string,
  reason: DeadLetterReason | typeof operatorMoveReason,
  note?: string,
): Promise<boolean> =>
  Number(
    await client.eval(deadLetterScript, {
      keys: [config.stream, config.deadLetterStream],
      arguments: [
        config.group,
        config.consumer,
        id,
        reason,
        ...(note === undefined ? [] : [note]),
      ],
    }),
  ) === 1;
