import { readdir, readFile } from "node:fs/promises";

import { describe, expect, it } from "vitest";

import journal from "../migrations/meta/_journal.json" with { type: "json" };

// drizzle-orm applies a migration only when its `when` is newer than the last
// applied one, so a migration renumbered by hand with an older `when` would be
// skipped silently. Regenerate migrations with drizzle-kit after a rebase.
describe("the PostgreSQL migration journal", () => {
  it("numbers its entries in order", () => {
    journal.entries.forEach((entry, index) => {
      expect(entry.idx, entry.tag).toBe(index);
      expect(entry.tag.slice(0, 5), entry.tag).toBe(
        `${String(index).padStart(4, "0")}_`,
      );
    });
  });

  it("has strictly increasing when values", () => {
    for (const [index, entry] of journal.entries.entries()) {
      if (index === 0) continue;
      const previous = journal.entries[index - 1]!;

      expect(
        entry.when,
        `${entry.tag} must be newer than ${previous.tag}: regenerate it with drizzle-kit`,
      ).toBeGreaterThan(previous.when);
    }
  });

  it("has exactly one SQL file per entry", async () => {
    const directory = new URL("../migrations/", import.meta.url);
    const files = (await readdir(directory))
      .filter((name) => name.endsWith(".sql"))
      .sort();

    expect(files).toEqual(journal.entries.map(({ tag }) => `${tag}.sql`));
    for (const { tag } of journal.entries)
      expect(
        (await readFile(new URL(`${tag}.sql`, directory), "utf8")).trim(),
        tag,
      ).not.toBe("");
  });
});
