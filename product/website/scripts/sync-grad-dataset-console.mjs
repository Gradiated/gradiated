import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export const syncGradDatasetConsole = (spec, product, check) => {
  const consoleDir = join(product, "services/console");
  const destination = join(consoleDir, "src/api/grad-dataset-schema.ts");
  const operations = [
    ["/v1/datasets/{name}/versions", "get"],
    ["/v1/imports", "get"],
    ["/v1/sources/{id}/sync", "post"],
  ];
  const paths = Object.fromEntries(
    operations.map(([path, method]) => {
      const operation = spec.paths[path]?.[method];
      if (!operation)
        throw new Error(`Missing Grad operation ${method} ${path}`);

      return [path, { [method]: operation }];
    }),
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
    const formatted = execFileSync("pnpm", ["exec", "prettier", output], {
      cwd: product,
      encoding: "utf8",
    });
    if (check) {
      if (formatted !== readFileSync(destination, "utf8"))
        throw new Error(`${destination} needs regeneration`);
    } else {
      writeFileSync(destination, formatted);
    }
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
};
