import type { BalanceTransaction } from "@/api/queries";

const TRANSACTION_LABEL: Record<BalanceTransaction["type"], string> = {
  adjustment: "Adjustment",
  chargeback: "Chargeback",
  credit: "Credit",
  payment: "Payment",
  refund: "Refund",
  topup: "Top-up",
  usage: "Inference usage",
};

export const transactionLabel = (
  transaction: Pick<BalanceTransaction, "type" | "source_type">,
): string => {
  if (
    transaction.type === "usage" &&
    transaction.source_type === "usage_event"
  ) {
    return "Training usage";
  }

  return TRANSACTION_LABEL[transaction.type];
};
