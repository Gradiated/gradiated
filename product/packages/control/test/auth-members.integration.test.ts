import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { organizationMembers, users } from "../src/db/schema/index.js";
import {
  seedMember,
  seedOrganization,
  seedUser,
  seedWorkspace,
  type MemberSeed,
} from "./support/fixtures.js";
import { createTestDatabase, type TestDatabase } from "./support/postgres.js";

type Member = {
  user_id: string;
  workspace_id: string;
  organization_id: string;
  organization_slug: string;
  workspace_name: string;
  role: string;
  status: string;
};

// grad's lookup for a user token, as grad will send it.
const gradLookup = `SELECT user_id::text, workspace_id::text, organization_id::text,
        organization_slug, workspace_name, role, status
   FROM auth_members_v1 WHERE user_id = $1 AND workspace_id = $2 LIMIT 1`;

describe("auth_members_v1", () => {
  let testDatabase: TestDatabase;

  beforeAll(async () => {
    testDatabase = await createTestDatabase();
  });

  afterAll(() => testDatabase.dispose());

  const member = async (
    userId: string,
    workspaceId: string,
  ): Promise<Member | undefined> => {
    const { rows } = await testDatabase.pool.query<Member>(gradLookup, [
      userId,
      workspaceId,
    ]);

    return rows[0];
  };

  const memberships = async (userId: string) => {
    const { rows } = await testDatabase.pool.query<Member>(
      "select * from auth_members_v1 where user_id = $1",
      [userId],
    );

    return rows;
  };

  const seedStaff = async () => {
    const staffId = await seedUser(testDatabase.database, {
      emailVerified: true,
    });
    await testDatabase.database
      .update(users)
      .set({ isStaff: true })
      .where(eq(users.id, staffId));

    return staffId;
  };

  it("describes an active member of a workspace", async () => {
    const seeded = await seedMember(testDatabase.database, { role: "member" });

    expect(await member(seeded.userId, seeded.workspaceId)).toEqual({
      user_id: seeded.userId,
      workspace_id: seeded.workspaceId,
      organization_id: seeded.organizationId,
      organization_slug: expect.any(String),
      workspace_name: `Workspace ${seeded.workspaceId}`,
      role: "member",
      status: "active",
    });
  });

  it("gives an admin the admin role", async () => {
    const seeded = await seedMember(testDatabase.database, { role: "admin" });

    expect(await member(seeded.userId, seeded.workspaceId)).toMatchObject({
      role: "admin",
      status: "active",
    });
  });

  it("has a row for every workspace of the member's organization", async () => {
    const seeded = await seedMember(testDatabase.database, { role: "member" });
    const second = await seedWorkspace(testDatabase.database, {
      organizationId: seeded.organizationId,
    });

    expect(
      (await memberships(seeded.userId)).map((row) => row.workspace_id).sort(),
    ).toEqual([seeded.workspaceId, second].sort());
  });

  it.each<[string, MemberSeed]>([
    [
      "a suspended organization",
      { role: "admin", organization: { status: "suspended" } },
    ],
    ["an archived workspace", { role: "admin", workspace: { archived: true } }],
    ["a suspended member", { role: "admin", memberStatus: "suspended" }],
  ])("is suspended for %s", async (_name, seed) => {
    const seeded = await seedMember(testDatabase.database, seed);

    expect(await member(seeded.userId, seeded.workspaceId)).toMatchObject({
      role: "admin",
      status: "suspended",
    });
  });

  it("has no row once the member leaves the organization", async () => {
    const seeded = await seedMember(testDatabase.database, { role: "admin" });

    await testDatabase.database
      .delete(organizationMembers)
      .where(eq(organizationMembers.userId, seeded.userId));

    expect(await member(seeded.userId, seeded.workspaceId)).toBeUndefined();
  });

  it("has no row for another organization's workspace", async () => {
    const seeded = await seedMember(testDatabase.database, { role: "admin" });
    const other = await seedMember(testDatabase.database, { role: "admin" });

    expect(await member(seeded.userId, other.workspaceId)).toBeUndefined();
  });

  it("has no row in a distribution channel", async () => {
    const seeded = await seedMember(testDatabase.database, {
      role: "admin",
      organization: { kind: "distribution_channel" },
    });

    expect(await member(seeded.userId, seeded.workspaceId)).toBeUndefined();
  });

  it("treats verified staff as an active admin of any customer workspace, as the API does", async () => {
    const staffId = await seedStaff();
    const customer = await seedMember(testDatabase.database, {
      role: "member",
    });
    const archived = await seedWorkspace(testDatabase.database, {
      organizationId: customer.organizationId,
      archived: true,
    });

    expect(await member(staffId, customer.workspaceId)).toMatchObject({
      organization_id: customer.organizationId,
      role: "admin",
      status: "active",
    });
    expect(await member(staffId, archived)).toMatchObject({
      role: "admin",
      status: "suspended",
    });
  });

  it("keeps staff active when their own membership is suspended", async () => {
    const staffId = await seedStaff();
    const workspaceId = await seedWorkspace(testDatabase.database, {
      organizationId: await seedOrganization(testDatabase.database, {
        members: [{ userId: staffId, role: "member", status: "suspended" }],
      }),
    });

    expect(await member(staffId, workspaceId)).toMatchObject({
      role: "admin",
      status: "active",
    });
  });

  it.each([
    ["unverified staff", { isStaff: true, emailVerified: false }],
    [
      "a verified user who is not staff",
      { isStaff: false, emailVerified: true },
    ],
  ])("gives %s no access by itself", async (_name, flags) => {
    const userId = await seedUser(testDatabase.database);
    await testDatabase.database
      .update(users)
      .set(flags)
      .where(eq(users.id, userId));
    const customer = await seedMember(testDatabase.database, {
      role: "member",
    });

    expect(await member(userId, customer.workspaceId)).toBeUndefined();
  });

  describe("grad_auth_reader", () => {
    const asReader = async (
      statement: string,
      values: unknown[] = [],
      setup: string[] = [],
    ) => {
      const client = await testDatabase.pool.connect();

      try {
        await client.query("begin");
        await client.query("set local role grad_auth_reader");
        for (const command of setup) await client.query(command);
        return await client.query(statement, values);
      } finally {
        await client.query("rollback");
        client.release();
      }
    };

    it("answers grad's lookup", async () => {
      const seeded = await seedMember(testDatabase.database, {
        role: "member",
      });

      const { rows } = await asReader(gradLookup, [
        seeded.userId,
        seeded.workspaceId,
      ]);

      expect(rows).toEqual([
        {
          user_id: seeded.userId,
          workspace_id: seeded.workspaceId,
          organization_id: seeded.organizationId,
          organization_slug: expect.any(String),
          workspace_name: `Workspace ${seeded.workspaceId}`,
          role: "member",
          status: "active",
        },
      ]);
    });

    // security_barrier must not stop the user and workspace IDs from reaching
    // the primary keys, or every lookup would scan every user and workspace.
    it("finds the member through the primary keys", async () => {
      const { rows } = await asReader(
        `explain (format json) ${gradLookup}`,
        [
          "00000000-0000-0000-0000-000000000001",
          "00000000-0000-0000-0000-000000000002",
        ],
        ["set local enable_seqscan = off"],
      );
      const plan = JSON.stringify(rows);

      expect(plan).toContain("users_pkey");
      expect(plan).toContain("workspaces_pkey");
      expect(plan).not.toContain("Seq Scan");
    });

    it.each(["organization_members", "organizations", "workspaces", "users"])(
      "cannot read %s",
      async (table) => {
        await expect(asReader(`select 1 from ${table}`)).rejects.toThrow(
          /permission denied/,
        );
      },
    );
  });
});
