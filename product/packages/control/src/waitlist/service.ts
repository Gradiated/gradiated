import { eq } from "drizzle-orm";
import { z } from "zod";

import type { ControlDatabase } from "../db/client.js";
import { waitlistSignups } from "../db/schema/waitlist.js";

export const COMPANY_SIZES = [
  "1-10",
  "11-50",
  "51-200",
  "201-500",
  "501-1000",
  "1001-5000",
  "5001+",
] as const;

export const waitlistSignupSchema = z.strictObject({
  email: z.string().trim().toLowerCase().email().max(320),
  fullName: z.string().trim().min(1).max(200).optional(),
  companySize: z.enum(COMPANY_SIZES),
  monthlyTokenSpendUsd: z.string().trim().min(1).max(100),
  motivation: z.string().trim().min(1).max(4000),
});

export type WaitlistSignupInput = z.infer<typeof waitlistSignupSchema>;

export interface WaitlistService {
  join(
    value: unknown,
  ): Promise<{ id: string; created: boolean; email: string }>;
}

// The welcome email goes only to a first signup, so the insert and the update
// are separate steps rather than one upsert.
export const createWaitlistService = (
  database: ControlDatabase,
): WaitlistService => ({
  async join(value) {
    const input = waitlistSignupSchema.parse(value);

    const [inserted] = await database
      .insert(waitlistSignups)
      .values(input)
      .onConflictDoNothing({ target: waitlistSignups.email })
      .returning({ id: waitlistSignups.id });
    if (inserted) return { id: inserted.id, created: true, email: input.email };

    const [updated] = await database
      .update(waitlistSignups)
      .set({
        fullName: input.fullName,
        companySize: input.companySize,
        monthlyTokenSpendUsd: input.monthlyTokenSpendUsd,
        motivation: input.motivation,
        updatedAt: new Date(),
      })
      .where(eq(waitlistSignups.email, input.email))
      .returning({ id: waitlistSignups.id });
    if (!updated) throw new Error("Waitlist signup disappeared during join");

    return { id: updated.id, created: false, email: input.email };
  },
});
