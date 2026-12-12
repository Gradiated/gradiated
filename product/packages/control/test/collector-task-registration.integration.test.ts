import { execFile, spawn, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { eq } from "drizzle-orm";
import { Client } from "pg";
import { v7 as uuidv7 } from "uuid";
import { afterAll, beforeAll, expect, it } from "vitest";

import { tasks, workspaces } from "../src/db/schema/index.js";
import { seedMember } from "./support/fixtures.js";
import { createTestDatabase, type TestDatabase } from "./support/postgres.js";

const collector = fileURLToPath(
  new URL("../../../services/collector/", import.meta.url),
);
const execute = promisify(execFile);
const token = "local-test-token-with-at-least-32-characters";
let db: TestDatabase;
let collectorUrl: string;
let roleCreated = false;
const role = `collector_test_${randomUUID().replaceAll("-", "")}`;

beforeAll(async () => {
  await execute(
    "cargo",
    ["build", "--locked", "--manifest-path", join(collector, "Cargo.toml")],
    { timeout: 180_000 },
  );
  db = await createTestDatabase();
  // Before PostgreSQL 16, membership always permits SET ROLE. On newer
  // servers a role creator can already have membership with SET disabled.
  const { rows } = await db.pool.query<{ server_version_num: string }>(
    "SHOW server_version_num",
  );
  const setOption =
    Number(rows[0]!.server_version_num) >= 160000 ? " WITH SET TRUE" : "";
  await db.pool.query(`
    CREATE ROLE ${role} NOLOGIN;
    GRANT ${role} TO CURRENT_USER${setOption};
    ALTER TABLE tasks ADD COLUMN registered_by name DEFAULT current_user;
    GRANT USAGE ON SCHEMA public TO ${role};
    GRANT SELECT (id) ON workspaces, models TO ${role};
    GRANT INSERT (id, workspace_id, name, base_model_id),
          SELECT (workspace_id, name) ON tasks TO ${role};
  `);

  roleCreated = true;
  const url = new URL(db.pool.options.connectionString!);
  const options = url.searchParams.get("options");
  url.searchParams.set(
    "options",
    [options, `-crole=${role}`].filter(Boolean).join(" "),
  );
  // tokio-postgres percent-decodes the query but leaves literal plus signs intact.
  url.search = url.searchParams.toString().replaceAll("+", "%20");
  collectorUrl = url.toString();
}, 190_000);
afterAll(async () => {
  if (!db) return;
  try {
    if (roleCreated)
      await db.pool.query(`DROP OWNED BY ${role}; DROP ROLE ${role}`);
  } finally {
    await db.dispose();
  }
});

const waitFor = async (predicate: () => Promise<boolean>) => {
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    if (await predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error("Collector condition did not become ready.");
};

const freePort = async () => {
  const socket = createServer();
  socket.listen(0, "127.0.0.1");
  await once(socket, "listening");
  const address = socket.address();
  if (!address || typeof address === "string")
    throw new Error("Missing test port.");
  await new Promise<void>((resolve, reject) =>
    socket.close((error) => (error ? reject(error) : resolve())),
  );
  return address.port;
};

const start = async (directory: string, databaseUrl: string) => {
  const port = await freePort();
  const admin = await freePort();
  const process: ChildProcess = spawn(
    join(collector, "target/debug/gradiated-collector"),
    [],
    {
      env: {
        PATH: globalThis.process.env.PATH,
        DATABASE_URL: databaseUrl,
        COLLECTOR_DATA_DIR: join(directory, "spool"),
        COLLECTOR_LOCAL_STORE_DIR: join(directory, "objects"),
        COLLECTOR_TOKEN: token,
        COLLECTOR_BIND_ADDRESS: `127.0.0.1:${port}`,
        COLLECTOR_ADMIN_ADDRESS: `127.0.0.1:${admin}`,
        COLLECTOR_MAX_BATCH_SECONDS: "1",
        COLLECTOR_DRAIN_SECONDS: "1",
        RUST_LOG: "error",
      },
      stdio: "ignore",
    },
  );
  const stop = async () => {
    if (process.exitCode !== null || process.signalCode !== null) return;
    const exited = once(process, "exit");
    process.kill("SIGTERM");
    await exited;
  };
  try {
    await waitFor(async () => {
      if (process.exitCode !== null)
        throw new Error("Collector exited before readiness.");
      return fetch(`http://127.0.0.1:${admin}/health/ready`)
        .then((response) => response.ok)
        .catch(() => false);
    });
  } catch (error) {
    await stop();
    throw error;
  }

  return { stop, port, admin };
};

const send = async (port: number, workspaceId: string, task: string) =>
  fetch(`http://127.0.0.1:${port}/v1/contents`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${token}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      schema: "gradiated.generation-content/1",
      generation_id: uuidv7(),
      workspace_id: workspaceId,
      task,
      trace_id: null,
      session_id: null,
      model: "test/model",
      provider: "gradiated",
      source: "hosted",
      trainable: true,
      started_at: new Date().toISOString(),
      completed_at: null,
      usage: null,
      retention_days: 30,
    }),
  });

it("rejects broader reads and task changes under the collector role", async () => {
  const client = new Client({ connectionString: collectorUrl });
  await client.connect();
  try {
    expect((await client.query("SELECT current_user")).rows).toEqual([
      { current_user: role },
    ]);
    for (const statement of [
      "SELECT organization_id FROM workspaces",
      "SELECT * FROM models",
      "SELECT comparison_model_id FROM tasks",
      "INSERT INTO tasks (organization_id) VALUES (NULL)",
      "UPDATE tasks SET name = name WHERE false",
      "DELETE FROM tasks WHERE false",
    ]) {
      await expect(client.query(statement)).rejects.toMatchObject({
        code: "42501",
      });
    }
  } finally {
    await client.end();
  }
});

it("registers tasks once at capture, preserving existing IDs and settings", async () => {
  const member = await seedMember(db.database, { role: "admin" });
  const directory = await mkdtemp(join(tmpdir(), "collector-tasks-"));
  let service = await start(directory, collectorUrl);
  try {
    for (const name of ["support-triage", "Billing Questions", ".", ".."])
      expect((await send(service.port, member.workspaceId, name)).status).toBe(
        202,
      );

    await waitFor(
      async () =>
        (
          await db.database
            .select()
            .from(tasks)
            .where(eq(tasks.workspaceId, member.workspaceId))
        ).length === 2,
    );
    // Observe the writer inside PostgreSQL, independently of the Node client.
    const writers = await db.pool.query(
      "SELECT DISTINCT registered_by FROM tasks WHERE workspace_id = $1",
      [member.workspaceId],
    );
    expect(writers.rows).toEqual([{ registered_by: role }]);

    const before = await db.database
      .select()
      .from(tasks)
      .where(eq(tasks.workspaceId, member.workspaceId));
    expect(before.map((task) => task.name).sort()).toEqual([
      "Billing Questions",
      "support-triage",
    ]);
    await db.database
      .update(tasks)
      .set({ comparisonModelId: "openai/gpt-5" })
      .where(eq(tasks.id, before[0]!.id));

    for (let i = 0; i < 10; i++)
      expect(
        (await send(service.port, member.workspaceId, before[0]!.name)).status,
      ).toBe(202);
    const after = await db.database
      .select()
      .from(tasks)
      .where(eq(tasks.workspaceId, member.workspaceId));
    expect(after.map((task) => task.id).sort()).toEqual(
      before.map((task) => task.id).sort(),
    );
    expect(
      after.find((task) => task.id === before[0]!.id)?.comparisonModelId,
    ).toBe("openai/gpt-5");
    const metrics = await fetch(
      `http://127.0.0.1:${service.admin}/metrics`,
    ).then((response) => response.text());
    expect(metrics).toContain("gradiated_collector_tasks_registered_total 2");

    await service.stop();
    service = await start(directory, collectorUrl);
    expect(
      (await send(service.port, member.workspaceId, before[0]!.name)).status,
    ).toBe(202);
    await waitFor(async () =>
      (
        await fetch(`http://127.0.0.1:${service.admin}/metrics`).then(
          (response) => response.text(),
        )
      ).includes("gradiated_collector_tasks_registered_total 1"),
    );
    const replayed = await db.database
      .select()
      .from(tasks)
      .where(eq(tasks.id, before[0]!.id));
    expect(replayed[0]).toMatchObject({
      name: before[0]!.name,
      comparisonModelId: "openai/gpt-5",
    });
    expect(
      (await send(service.port, member.workspaceId, "new-default-task")).status,
    ).toBe(202);
    await waitFor(async () => {
      const rows = await db.database
        .select()
        .from(tasks)
        .where(eq(tasks.workspaceId, member.workspaceId));
      return rows.some((task) => task.name === "new-default-task");
    });
  } finally {
    await service.stop();
    await rm(directory, { recursive: true, force: true });
  }
}, 30_000);

it("accepts and uploads during a PostgreSQL outage, then registers pending tasks after restart", async () => {
  const member = await seedMember(db.database, { role: "admin" });
  const directory = await mkdtemp(join(tmpdir(), "collector-outage-"));
  let service = await start(
    directory,
    "postgresql://test:test@127.0.0.1:1/test",
  );
  try {
    expect(
      (await send(service.port, member.workspaceId, "outage-task")).status,
    ).toBe(202);
    await waitFor(async () =>
      (await readdir(join(directory, "objects"), { recursive: true })).some(
        (name) => name.endsWith(".manifest.json"),
      ),
    );
    expect(
      await readdir(join(directory, "spool/task-registrations")),
    ).toHaveLength(1);
    await service.stop();

    service = await start(directory, collectorUrl);
    await waitFor(
      async () =>
        (
          await db.database
            .select()
            .from(tasks)
            .where(eq(tasks.workspaceId, member.workspaceId))
        ).length === 1,
    );
    await waitFor(
      async () =>
        (await readdir(join(directory, "spool/task-registrations"))).length ===
        0,
    );
    expect(
      (
        await db.database
          .select()
          .from(tasks)
          .where(eq(tasks.workspaceId, member.workspaceId))
      )[0]?.name,
    ).toBe("outage-task");
  } finally {
    await service.stop();
    await rm(directory, { recursive: true, force: true });
  }
}, 30_000);
