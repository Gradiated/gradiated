import { and, asc, eq, inArray, sql, type SQL } from "drizzle-orm";
import { z } from "zod";

import {
  CurrentOrganizationSchema,
  EmailDomainSchema,
  OrganizationActionSchema,
  OrganizationCompletedActionsSchema,
  OrganizationMetadataSchema,
  OrganizationNdaSchema,
  OrganizationOnboardingSchema,
  TimestampSchema,
  UpdateOrganizationSchema,
  UpdateStaffOrganizationSchema,
  UuidSchema,
  type OrganizationAction,
  type OrganizationNda,
  type OrganizationOnboarding,
  type UpdateOrganization,
  type UpdateStaffOrganization,
} from "@gradiated/contracts";
import type { ControlDatabase } from "../db/client.js";
import {
  organizations,
  organizationMembers,
  users,
  workspaces,
} from "../db/schema/index.js";
import {
  customerAccess,
  customerRole,
  activeCustomerOrganization,
  verifiedStaff,
} from "../access.js";
import { ControlServiceError } from "../errors.js";
import {
  isTakenOrganizationSlug,
  lockModelNamespaces,
  requireChangeableSlug,
} from "./slugs.js";

const onboardingPath = sql`${organizations.metadata} -> 'training_onboarding'`;
const completedActionsPath = sql`${organizations.metadata} -> 'completed_actions'`;

const OrganizationRecordSchema = CurrentOrganizationSchema.pick({
  id: true,
  name: true,
  slug: true,
  status: true,
  role: true,
})
  .extend({
    defaultWorkspaceId: UuidSchema,
    autoJoinDomain: EmailDomainSchema.nullable(),
    onboardedAt: z.date().nullable(),
    cyberAccess: z.boolean(),
    completedActions: OrganizationCompletedActionsSchema.nullish(),
  })
  .transform(({ onboardedAt, completedActions, ...organization }) => ({
    ...organization,
    onboardingCompleted: onboardedAt !== null,
    completedActions: completedActions ?? {},
  }));

const SignupEmailSchema = z.object({
  email: z.email(),
  emailVerified: z.boolean(),
});

const organizationColumns = (userId: string) => ({
  id: organizations.id,
  name: organizations.name,
  slug: organizations.slug,
  status: organizations.status,
  role: customerRole(userId),
  defaultWorkspaceId: workspaces.id,
  autoJoinDomain: organizations.autoJoinDomain,
  onboardedAt: organizations.onboardedAt,
  cyberAccess: organizations.cyberAccess,
  completedActions: completedActionsPath,
});

const MetadataRowSchema = z
  .object({ metadata: OrganizationMetadataSchema })
  .transform(({ metadata }) => metadata.training_onboarding ?? {});

const StaffOrganizationUpdateRowSchema = z.object({
  cyberAccess: z.boolean(),
});

export const createOrganizationStore = (database: ControlDatabase) => {
  const readOnboarding = async (organizationId: string) => {
    const [row] = await database
      .select({ metadata: organizations.metadata })
      .from(organizations)
      .where(eq(organizations.id, organizationId));

    return row ? MetadataRowSchema.parse(row) : undefined;
  };

  const mergeOnboarding = async (
    organizationId: string,
    patch: OrganizationOnboarding,
    condition: SQL,
  ) => {
    const value = JSON.stringify(OrganizationOnboardingSchema.parse(patch));
    const rows = await database
      .update(organizations)
      .set({
        metadata: sql`jsonb_set(${organizations.metadata}, '{training_onboarding}', coalesce(${onboardingPath}, '{}'::jsonb) || ${value}::jsonb)`,
        updatedAt: new Date(),
      })
      .where(and(eq(organizations.id, organizationId), condition))
      .returning({ metadata: organizations.metadata });

    return rows[0] ? MetadataRowSchema.parse(rows[0]) : undefined;
  };

  const listForUser = async (
    userId: string,
    organizationId?: string,
    page?: { search: string; limit: number; offset: number },
    executor: Pick<ControlDatabase, "select"> = database,
  ) => {
    const query = executor
      .select(organizationColumns(userId))
      .from(organizations)
      .leftJoin(
        organizationMembers,
        and(
          eq(organizations.id, organizationMembers.organizationId),
          eq(organizationMembers.userId, userId),
        ),
      )
      .innerJoin(
        workspaces,
        and(
          eq(workspaces.organizationId, organizations.id),
          eq(workspaces.isDefault, true),
        ),
      )
      .where(
        and(
          customerAccess({ userId, organizationId }),
          !organizationId && !page
            ? and(
                eq(organizationMembers.userId, userId),
                eq(organizationMembers.status, "active"),
              )
            : undefined,
          page?.search
            ? sql`strpos(lower(${organizations.name}), lower(${page.search})) > 0`
            : undefined,
        ),
      )
      .orderBy(asc(organizations.createdAt), asc(organizations.id));
    const rows = page
      ? await query.limit(page.limit).offset(page.offset)
      : organizationId
        ? await query.limit(1)
        : await query;

    return rows.map((row) => OrganizationRecordSchema.parse(row));
  };

  return {
    listForUser,
    readOnboarding,

    async recordOnboardingNda(organizationId: string, nda: OrganizationNda) {
      const parsed = OrganizationNdaSchema.parse(nda);
      const recorded = await mergeOnboarding(
        organizationId,
        { nda: parsed },
        sql`(${onboardingPath} -> 'nda' ->> 'template_version') is distinct from ${parsed.template_version}`,
      );

      return recorded ?? readOnboarding(organizationId);
    },

    async submitOnboarding(
      organizationId: string,
      submission: Required<
        Pick<
          OrganizationOnboarding,
          "submitted_at" | "submitted_by" | "contact_channel"
        >
      >,
    ) {
      const submitted = await mergeOnboarding(
        organizationId,
        submission,
        sql`(${onboardingPath} ->> 'submitted_at') is null`,
      );
      if (submitted) return { submitted: true, onboarding: submitted };

      const onboarding = await readOnboarding(organizationId);

      return onboarding && { submitted: false, onboarding };
    },

    /* Reserve the submission for one request while it notifies the team.
       Fails while another unexpired claim exists or once submitted. */
    async claimOnboardingSubmission(
      organizationId: string,
      claimedAt: string,
      staleBefore: string,
    ) {
      return Boolean(
        await mergeOnboarding(
          organizationId,
          { submission_claimed_at: claimedAt },
          sql`(${onboardingPath} ->> 'submitted_at') is null and ((${onboardingPath} ->> 'submission_claimed_at') is null or (${onboardingPath} ->> 'submission_claimed_at')::timestamptz < ${staleBefore}::timestamptz)`,
        ),
      );
    },

    async releaseOnboardingSubmission(
      organizationId: string,
      claimedAt: string,
    ) {
      await database
        .update(organizations)
        .set({
          metadata: sql`jsonb_set(${organizations.metadata}, '{training_onboarding}', (${onboardingPath}) - 'submission_claimed_at'::text)`,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(organizations.id, organizationId),
            sql`(${onboardingPath} ->> 'submission_claimed_at') = ${claimedAt}`,
          ),
        );
    },

    /* Local test mode only: forget the submission so the journey can be
       walked again. Keeps the recorded NDA. */
    async resetOnboardingSubmission(organizationId: string) {
      await database
        .update(organizations)
        .set({
          metadata: sql`jsonb_set(${organizations.metadata}, '{training_onboarding}', coalesce(${onboardingPath}, '{}'::jsonb) - 'submitted_at' - 'submitted_by' - 'contact_channel' - 'submission_claimed_at')`,
          updatedAt: new Date(),
        })
        .where(eq(organizations.id, organizationId));
    },

    async recordAction(
      organizationId: string,
      action: OrganizationAction,
      recordedAt: string,
    ) {
      const parsedOrgId = UuidSchema.parse(organizationId);
      const parsedAction = OrganizationActionSchema.parse(action);
      const parsedTimestamp = TimestampSchema.parse(recordedAt);
      const patch = JSON.stringify({ [parsedAction]: parsedTimestamp });

      await database
        .update(organizations)
        .set({
          // Existing keys win so the first completion timestamp is preserved.
          metadata: sql`jsonb_set(${organizations.metadata}, '{completed_actions}', ${patch}::jsonb || coalesce(${completedActionsPath}, '{}'::jsonb))`,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(organizations.id, parsedOrgId),
            sql`not (coalesce(${completedActionsPath}, '{}'::jsonb) ? ${parsedAction})`,
          ),
        );
    },

    async recordActionForWorkspaces(
      workspaceIds: readonly string[],
      action: OrganizationAction,
      recordedAt: string,
    ) {
      const parsedIds = [
        ...new Set(workspaceIds.map((id) => UuidSchema.parse(id))),
      ];

      if (parsedIds.length === 0) return;

      const parsedAction = OrganizationActionSchema.parse(action);
      const parsedTimestamp = TimestampSchema.parse(recordedAt);
      const patch = JSON.stringify({ [parsedAction]: parsedTimestamp });

      await database
        .update(organizations)
        .set({
          metadata: sql`jsonb_set(${organizations.metadata}, '{completed_actions}', ${patch}::jsonb || coalesce(${completedActionsPath}, '{}'::jsonb))`,
          updatedAt: new Date(),
        })
        .where(
          and(
            inArray(
              organizations.id,
              database
                .select({ organizationId: workspaces.organizationId })
                .from(workspaces)
                .where(inArray(workspaces.id, parsedIds)),
            ),
            sql`not (coalesce(${completedActionsPath}, '{}'::jsonb) ? ${parsedAction})`,
          ),
        );
    },

    async recordActionForWorkspace(
      workspaceId: string,
      action: OrganizationAction,
      recordedAt: string,
    ) {
      const parsedWorkspaceId = UuidSchema.parse(workspaceId);
      const parsedAction = OrganizationActionSchema.parse(action);
      const parsedTimestamp = TimestampSchema.parse(recordedAt);
      const patch = JSON.stringify({ [parsedAction]: parsedTimestamp });

      await database
        .update(organizations)
        .set({
          metadata: sql`jsonb_set(${organizations.metadata}, '{completed_actions}', ${patch}::jsonb || coalesce(${completedActionsPath}, '{}'::jsonb))`,
          updatedAt: new Date(),
        })
        .where(
          and(
            sql`${organizations.id} = (select ${workspaces.organizationId} from ${workspaces} where ${workspaces.id} = ${parsedWorkspaceId})`,
            sql`not (coalesce(${completedActionsPath}, '{}'::jsonb) ? ${parsedAction})`,
          ),
        );
    },

    async findUser(userId: string) {
      const [user] = await database
        .select({ email: users.email, emailVerified: users.emailVerified })
        .from(users)
        .where(eq(users.id, userId));

      return user ? SignupEmailSchema.parse(user) : undefined;
    },

    async joinByDomain(userId: string, domain: string) {
      return database.transaction(async (transaction) => {
        const [organization] = await transaction
          .select({ id: organizations.id })
          .from(organizations)
          .where(
            and(
              eq(organizations.autoJoinDomain, domain),
              activeCustomerOrganization,
            ),
          )
          .for("share");
        if (!organization) return undefined;

        const now = new Date();
        await transaction
          .insert(organizationMembers)
          .values({
            organizationId: organization.id,
            userId,
            role: "member",
            status: "active",
            createdAt: now,
            updatedAt: now,
          })
          .onConflictDoNothing();

        return organization.id;
      });
    },

    async update(
      userId: string,
      organizationId: string,
      input: UpdateOrganization,
    ) {
      const update = UpdateOrganizationSchema.parse(input);

      await database
        .transaction(async (transaction) => {
          // Before the organization row, in the order catalog apply takes them.
          if (update.slug !== undefined) await lockModelNamespaces(transaction);
          const [current] = await transaction
            .select({ slug: organizations.slug })
            .from(organizations)
            .where(eq(organizations.id, organizationId))
            .for("update");
          if (update.slug !== undefined && update.slug !== current?.slug)
            await requireChangeableSlug(
              transaction,
              organizationId,
              update.slug,
            );

          await transaction
            .update(organizations)
            .set({
              name: update.name,
              slug: update.slug,
              autoJoinDomain: update.auto_join_domain,
              onboardedAt: update.onboarding_completed
                ? sql`coalesce(${organizations.onboardedAt}, now())`
                : undefined,
              updatedAt: new Date(),
            })
            .where(eq(organizations.id, organizationId));
        })
        .catch((error: unknown) => {
          if (isTakenOrganizationSlug(error))
            throw new ControlServiceError(
              "conflict",
              "Another organization already uses this slug.",
              error,
            );
          if (isClaimedDomain(error))
            throw new ControlServiceError(
              "conflict",
              "Another organization already lets this email domain join automatically.",
              error,
            );
          throw error;
        });

      const [organization] = await listForUser(userId, organizationId);

      return organization;
    },

    async updateByStaff(
      userId: string,
      organizationId: string,
      input: UpdateStaffOrganization,
    ) {
      const update = UpdateStaffOrganizationSchema.parse(input);

      // Cyber models are not resold through distribution channels; staff manage
      // approval flags for customer organizations only.
      return database.transaction(async (transaction) => {
        const [existing] = await listForUser(
          userId,
          organizationId,
          undefined,
          transaction,
        );

        if (!existing) return undefined;

        const updated = await transaction
          .update(organizations)
          .set({
            cyberAccess: update.cyber_access,
            cyberAccessVersion: sql`${organizations.cyberAccessVersion} + 1`,
            updatedAt: new Date(),
          })
          .where(
            and(
              eq(organizations.id, organizationId),
              eq(organizations.kind, "customer"),
              verifiedStaff(userId),
              sql`${organizations.cyberAccess} is distinct from ${update.cyber_access}`,
            ),
          )
          .returning({
            cyberAccess: organizations.cyberAccess,
          });
        const changedCyberAccess = updated[0]
          ? StaffOrganizationUpdateRowSchema.parse(updated[0]).cyberAccess
          : null;
        const [current] = await listForUser(
          userId,
          organizationId,
          undefined,
          transaction,
        );

        if (!current) return undefined;

        if (
          changedCyberAccess === null &&
          current.cyberAccess !== update.cyber_access
        )
          throw new ControlServiceError("forbidden", "Staff access required.");

        return {
          organization: current,
          changedCyberAccess,
        };
      });
    },
  };
};

const isClaimedDomain = (error: unknown): boolean => {
  if (!error || typeof error !== "object") return false;
  if (
    "code" in error &&
    error.code === "23505" &&
    "constraint" in error &&
    error.constraint === "organizations_auto_join_domain_unique"
  )
    return true;
  return (
    "cause" in error && error.cause !== error && isClaimedDomain(error.cause)
  );
};
