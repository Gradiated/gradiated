import { describe, expect, it } from "vitest";

import { transactionLabel } from "@/lib/billing-transactions";

describe("transactionLabel", () => {
  it("distinguishes training usage events from inference settlement batches", () => {
    expect(
      transactionLabel({ type: "usage", source_type: "usage_event" }),
    ).toBe("Training usage");
    expect(
      transactionLabel({
        type: "usage",
        source_type: "generation_settlement_batch",
      }),
    ).toBe("Inference usage");
  });

  it("keeps standard labels for non-usage transaction types", () => {
    expect(
      transactionLabel({
        type: "topup",
        source_type: "stripe_checkout_session",
      }),
    ).toBe("Top-up");
    expect(transactionLabel({ type: "credit", source_type: "operator" })).toBe(
      "Credit",
    );
    expect(
      transactionLabel({ type: "refund", source_type: "stripe_refund" }),
    ).toBe("Refund");
  });
});
