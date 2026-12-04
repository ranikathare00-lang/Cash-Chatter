export type ReceiptDirection = "income" | "expense" | undefined;

export function readReceiptDirection(text: string): ReceiptDirection {
  if (/\b(?:sales?\s+(?:receipt|invoice|bill)|payment\s+received|amount\s+received|cash\s+received|received\s+from\s+(?:customer|client))\b/i.test(text)) {
    return "income";
  }
  return undefined;
}

export function mapReceiptAmount(direction: ReceiptDirection, amount: number): {
  isIncome: boolean;
  invest: number;
  profit: number;
} {
  const isIncome = direction === "income";
  return {
    isIncome,
    invest: isIncome ? 0 : amount,
    profit: isIncome ? amount : 0,
  };
}

export function receiptEntryType(
  direction: ReceiptDirection,
  currentType: "income" | "expense",
): "income" | "expense" {
  return direction ?? currentType;
}
