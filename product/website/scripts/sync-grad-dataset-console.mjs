import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { format, resolveConfig } from "prettier";

/* Writes (or, with check, compares) the console's typed client for the dataset
   history operations. Returns false when the committed file is out of date.
   With optional (generation, not --check), missing console dependencies skip
   it with a note instead of failing; missing operations always fail. */
export const syncGradDatasetConsole = async (
  spec,
  product,
  check,
  { optional = false } = {},
) => {
  const consoleDir = join(product, "services/console");
  const destination = join(consoleDir, "src/api/grad-dataset-schema.ts");
  const operations = [
    ["/v1/datasets/{name}/versions", "get"],
    ["/v1/imports", "get"],
    ["/v1/sources/{id}/sync", "post"],
  ];
  const missing = operations.filter(
    ([path, method]) => !spec.paths[path]?.[method],
  );
  const names = missing
    .map(([path, method]) => `${method.toUpperCase()} ${path}`)
    .join(", ");
  // A spec with version history but without these operations is a renamed
  // contract: always an error, so the client never goes stale silently.
  if (missing.length) throw new Error(`missing Grad operations: ${names}`);
  const reason = existsSync(
    join(consoleDir, "node_modules/.bin/openapi-typescript"),
  )
    ? null
    : `${consoleDir} has no dependencies installed (run pnpm install)`;
  if (reason) {
    if (!optional) throw new Error(reason);
    console.log(`Skipped the console dataset client: ${reason}.`);

    return true;
  }
  const paths = Object.fromEntries(
    operations.map(([path, method]) => [
      path,
      { [method]: spec.paths[path][method] },
    ]),
  );
  const components = {};
  const copyReferences = (value) => {
    if (value === null || typeof value !== "object") return;
    if (typeof value.$ref === "string") {
      const [, section, name] =
        /^#\/components\/(\w+)\/([^/]+)$/.exec(value.$ref) ?? [];
      const target = spec.components?.[section]?.[name];
      if (!target) throw new Error(`Unresolved Grad reference ${value.$ref}`);
      const group = (components[section] ??= {});
      if (group[name]) return;
      group[name] = target;
      copyReferences(target);
    }
    for (const child of Object.values(value)) copyReferences(child);
  };
  copyReferences(paths);

  const scratch = mkdtempSync(join(tmpdir(), "grad-dataset-schema-"));
  try {
    const input = join(scratch, "openapi.json");
    const output = join(scratch, "schema.ts");
    writeFileSync(
      input,
      JSON.stringify({
        openapi: spec.openapi,
        info: spec.info,
        paths,
        components,
      }),
    );
    execFileSync("pnpm", ["exec", "openapi-typescript", input, "-o", output], {
      cwd: consoleDir,
      stdio: "inherit",
    });
    // Format as the committed file, so the repository's Prettier config applies.
    const formatted = await format(readFileSync(output, "utf8"), {
      ...(await resolveConfig(destination)),
      filepath: destination,
    });
    let current = null;
    try {
      current = readFileSync(destination, "utf8");
    } catch {
      // Not generated yet.
    }
    if (formatted === current) return true;
    if (check) {
      console.error(`${destination} is out of date with the Grad spec`);
      return false;
    }
    writeFileSync(destination, formatted);
    console.log(`wrote ${destination}`);
    return true;
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
};
