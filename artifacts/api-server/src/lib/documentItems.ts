import { minor, money } from "./businessAccounting";

export type DocumentLineItemInput = {
  description: string;
  quantity: number;
  unitPrice: number;
};

export type DocumentLineItem = DocumentLineItemInput & { lineTotal: number };

export class DocumentItemsError extends Error {}

const MAX_LINE_CENTS = 99_999_999_900;

/** Normalize each row to cents so browser previews and issued snapshots agree. */
export function normalizeDocumentItems(
  input: unknown,
  expectedSubtotal?: unknown,
): { items: DocumentLineItem[]; subtotal: number; subtotalCents: number } {
  if (!Array.isArray(input) || input.length < 1 || input.length > 100) {
    throw new DocumentItemsError("Add between one and 100 items.");
  }

  let subtotalCents = 0;
  const items = input.map((candidate): DocumentLineItem => {
    if (!candidate || typeof candidate !== "object") {
      throw new DocumentItemsError("Check each item's description, quantity and price.");
    }
    const item = candidate as Partial<DocumentLineItemInput>;
    const description = typeof item.description === "string" ? item.description.trim() : "";
    if (!description || description.length > 300) {
      throw new DocumentItemsError("Each item needs a description of 300 characters or fewer.");
    }
    const quantity = Number(item.quantity);
    const quantityMilli = Math.round(quantity * 1000);
    if (!Number.isFinite(quantity) || quantity <= 0 || quantity > 1_000_000 ||
      Math.abs(quantity * 1000 - quantityMilli) > 0.000001) {
      throw new DocumentItemsError("Enter a quantity with up to three decimal places.");
    }
    let unitPriceCents: number;
    try {
      unitPriceCents = minor(item.unitPrice);
    } catch {
      throw new DocumentItemsError("Enter each unit price with up to two decimal places.");
    }
    if (unitPriceCents < 0 || unitPriceCents > MAX_LINE_CENTS) {
      throw new DocumentItemsError("An item price is outside the supported range.");
    }
    const rawLineCents = BigInt(unitPriceCents) * BigInt(quantityMilli);
    const lineTotalCents = Number((rawLineCents + 500n) / 1000n);
    if (!Number.isSafeInteger(lineTotalCents) || lineTotalCents > MAX_LINE_CENTS) {
      throw new DocumentItemsError("An item total is too large.");
    }
    subtotalCents += lineTotalCents;
    if (subtotalCents > MAX_LINE_CENTS) {
      throw new DocumentItemsError("The item subtotal is outside the supported range.");
    }
    return {
      description,
      quantity: quantityMilli / 1000,
      unitPrice: money(unitPriceCents),
      lineTotal: money(lineTotalCents),
    };
  });

  if (expectedSubtotal !== undefined) {
    let expectedCents: number;
    try {
      expectedCents = minor(expectedSubtotal);
    } catch {
      throw new DocumentItemsError("The linked entry amount is invalid.");
    }
    if (subtotalCents !== expectedCents) {
      throw new DocumentItemsError("Item totals must match the linked cash book entry.");
    }
  }
  return { items, subtotal: money(subtotalCents), subtotalCents };
}

export function calculateInvoiceDocumentAmounts(
  subtotal: number,
  taxRate: number | null,
  paymentReceived: number,
): { taxAmount: number; totalAmount: number; amountPaid: number; amountDue: number } {
  let subtotalCents: number, paidCents: number, rateMilli: number;
  try {
    subtotalCents = minor(subtotal);
    paidCents = minor(paymentReceived);
    rateMilli = taxRate == null ? 0 : minor(taxRate, 3);
  } catch {
    throw new DocumentItemsError("Check the invoice amount, tax rate and payment.");
  }
  if (subtotalCents < 0 || paidCents < 0 || rateMilli < 0 || rateMilli > 100_000) {
    throw new DocumentItemsError("Invoice totals cannot be negative and tax cannot exceed 100%.");
  }
  const taxCents = Number((BigInt(subtotalCents) * BigInt(rateMilli) + 50_000n) / 100_000n);
  const totalCents = subtotalCents + taxCents;
  return {
    taxAmount: money(taxCents),
    totalAmount: money(totalCents),
    amountPaid: money(Math.min(totalCents, paidCents)),
    amountDue: money(Math.max(0, totalCents - paidCents)),
  };
}
