import { describe, expect, it } from "vitest";
import { ZodError } from "zod";

import { parseGenerationStreamEntry } from "../src/generation-stream-entry.js";
import {
  generationSettled,
  mispricedFields,
  streamFields,
} from "./support/generation.js";

const event = generationSettled();
const entry = { id: "1786797061000-4", message: streamFields(event) };

describe("generation stream entries", () => {
  it("validates the complete stream event and derives its slot", () => {
    expect(parseGenerationStreamEntry(entry)).toEqual({
      event,
      slotId: "20260815T123000Z-300s-v1",
    });
  });

  it("keeps an API key event without credential fields unchanged", () => {
    const { event: parsed } = parseGenerationStreamEntry(entry);

    expect(parsed.properties).toStrictEqual(event.properties);
    expect(parsed.properties).not.toHaveProperty("credential_kind");
    expect(parsed.properties).not.toHaveProperty("client_id");
  });

  it.each([
    [
      "a user token with a null API key",
      {
        api_key_id: null,
        credential_kind: "user_token",
        client_id: "grad-cli",
      },
    ],
    [
      "a service token without an API key",
      {
        api_key_id: undefined,
        credential_kind: "service_token",
        client_id: "service:grad",
      },
    ],
    [
      "an API key that names its credential kind",
      { credential_kind: "api_key", client_id: null },
    ],
  ] as const)("accepts %s", (_case, credential) => {
    const properties = JSON.parse(
      JSON.stringify({ ...event.properties, ...credential }),
    );

    const parsed = parseGenerationStreamEntry({
      ...entry,
      message: { ...entry.message, properties: JSON.stringify(properties) },
    });

    expect(parsed.event.properties).toStrictEqual(properties);
  });

  it.each([
    ["an unknown credential kind", { credential_kind: "oauth_token" }],
    ["a keyless event without a credential kind", { api_key_id: null }],
    [
      "a keyless event that claims an API key",
      { api_key_id: null, credential_kind: "api_key" },
    ],
    ["a user token that names an API key", { credential_kind: "user_token" }],
    ["an empty client ID", { client_id: "" }],
    [
      "a user token without a client ID",
      { api_key_id: null, credential_kind: "user_token" },
    ],
    ["an API key event that names a client", { client_id: "grad-cli" }],
    [
      "an explicit API key event that names a client",
      { credential_kind: "api_key", client_id: "grad-cli" },
    ],
    [
      "a service token with a null client ID",
      { api_key_id: null, credential_kind: "service_token", client_id: null },
    ],
  ])("rejects %s", (_case, credential) => {
    const message = {
      ...entry.message,
      properties: JSON.stringify({ ...event.properties, ...credential }),
    };

    expect(() => parseGenerationStreamEntry({ ...entry, message })).toThrow(
      expect.objectContaining({
        code: "EINVALID_GENERATION_EVENT",
        cause: expect.any(ZodError),
      }),
    );
  });

  it("reports an extra field apart from a garbled entry", () => {
    const message = { ...entry.message, prompt: "secret" };

    expect(() => parseGenerationStreamEntry({ ...entry, message })).toThrow(
      expect.objectContaining({ code: "EUNEXPECTED_STREAM_FIELD" }),
    );
  });

  it.each([
    ["a missing field", { generation_id: event.generation_id }],
    ["an empty field", { ...entry.message, generation_id: "" }],
  ])("rejects an entry with %s", (_case, message) => {
    expect(() => parseGenerationStreamEntry({ ...entry, message })).toThrow(
      expect.objectContaining({ code: "EINVALID_STREAM_ENTRY" }),
    );
  });

  it("rejects properties that are not JSON", () => {
    const message = { ...entry.message, properties: "{not json" };

    expect(() => parseGenerationStreamEntry({ ...entry, message })).toThrow(
      expect.objectContaining({ code: "EINVALID_GENERATION_JSON" }),
    );
  });

  it.each([
    ["an invalid event", { ...entry.message, properties: JSON.stringify({}) }],
    ["a charge that differs from its components", mispricedFields(event)],
  ])(
    "rejects %s and keeps the validation error as the cause",
    (_case, message) => {
      expect(() => parseGenerationStreamEntry({ ...entry, message })).toThrow(
        expect.objectContaining({
          code: "EINVALID_GENERATION_EVENT",
          cause: expect.any(ZodError),
        }),
      );
    },
  );

  it("rejects an invalid stream ID", () => {
    expect(() => parseGenerationStreamEntry({ ...entry, id: "x" })).toThrow(
      expect.objectContaining({ code: "EINVALID_STREAM_ID" }),
    );
  });
});
