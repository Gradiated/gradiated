import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";

import {
  ogArtPages,
  ogImageFor,
  ogPages,
  twitterCardFor,
} from "../src/og-pages";

const publicDir = fileURLToPath(new URL("../public", import.meta.url));

it("has a share image file for every listed page", () => {
  const missing = [...Object.keys(ogPages), ...ogArtPages].filter(
    (path) => !existsSync(`${publicDir}${ogImageFor(path)}`),
  );
  expect(missing).toEqual([]);
});

it("finds a listed page even when its name is empty", () => {
  ogPages["/unnamed/"] = "";
  try {
    expect(ogImageFor("/unnamed/")).toBe("/og/unnamed.jpg");
  } finally {
    delete ogPages["/unnamed/"];
  }
  expect(ogImageFor("/not-listed/")).toBeUndefined();
});

it("gives every share image but the brand mark a large card", () => {
  expect(twitterCardFor("/og/docs--training.jpg")).toBe("summary_large_image");
  expect(twitterCardFor("/brand/library/kimi-k31-pro.jpg")).toBe(
    "summary_large_image",
  );
  expect(twitterCardFor("/brand/png/gradiated-mark-dark-1024.png")).toBe(
    "summary",
  );
});
