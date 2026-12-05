import {
  GenerationSettledSchema,
  type GenerationSettled,
} from "@gradiated/contracts";
import { storedGenerationPropertiesSchema } from "@gradiated/control";
import type { z } from "zod";

import { WorkerInvariantError } from "./errors.js";
import { slotContaining } from "./settlement-slot.js";
import { parseStreamId } from "./stream-id.js";

export type StreamMessage = {
  id: string;
  message: Record<string, string>;
};

export type GenerationStreamEntry = {
  event: GenerationSettled;
  slotId: string;
};

const knownStreamFields = new Set(["generation_id", "properties"]);

// A missing or empty field is garbled; an additional field may come from a
// newer gateway, so it is reported separately and never dead-lettered.
const readFields = ({ id, message }: StreamMessage) => {
  const { generation_id: generationId, properties } = message;

  if (!generationId || !properties) {
    throw new WorkerInvariantError(
      "EINVALID_STREAM_ENTRY",
      `Invalid generation stream fields at ${id}`,
    );
  }

  if (Object.keys(message).some((field) => !knownStreamFields.has(field))) {
    throw new WorkerInvariantError(
      "EUNEXPECTED_STREAM_FIELD",
      `Unexpected generation stream field at ${id}`,
    );
  }

  return { generationId, properties };
};

const parseJson = (id: string, serialized: string): unknown => {
  try {
    return JSON.parse(serialized);
  } catch (error) {
    throw new WorkerInvariantError(
      "EINVALID_GENERATION_JSON",
      `Invalid generation properties JSON at ${id}`,
      { cause: error },
    );
  }
};

const requireValid = <T>(id: string, result: z.ZodSafeParseResult<T>): T => {
  if (!result.success) {
    throw new WorkerInvariantError(
      "EINVALID_GENERATION_EVENT",
      `Invalid generation event at ${id}`,
      { cause: result.error },
    );
  }

  return result.data;
};

export const parseGenerationStreamEntry = (
  entry: StreamMessage,
): GenerationStreamEntry => {
  const { generationId, properties } = readFields(entry);
  const slotId = slotContaining(parseStreamId(entry.id).milliseconds).id;

  const event = requireValid(
    entry.id,
    GenerationSettledSchema.safeParse({
      generation_id: generationId,
      properties: parseJson(entry.id, properties),
    }),
  );

  requireValid(
    entry.id,
    storedGenerationPropertiesSchema.safeParse({
      ...event.properties,
      settlement: { slot_id: slotId },
    }),
  );

  return { event, slotId };
};
