import { describe, expect, it } from "vitest";

import { deadLetterStreamKey } from "../src/generation-dead-letter.js";

describe("dead-letter stream key", () => {
  it.each([
    [
      "generation-settled:{settlement-0}",
      "generation-settled-dead:{settlement-0}",
    ],
    ["stream{tag}suffix", "stream-dead{tag}suffix"],
    ["generation-settled-test:abc", "{generation-settled-test:abc}-dead"],
  ])("derives %s -> %s in the same cluster slot", (stream, expected) => {
    expect(deadLetterStreamKey(stream)).toBe(expected);
  });

  it.each(["stream{}", "stream{open", "stream}close"])(
    "refuses %s, whose hash tag it cannot keep",
    (stream) => {
      expect(() => deadLetterStreamKey(stream)).toThrow("hash tag");
    },
  );
});
