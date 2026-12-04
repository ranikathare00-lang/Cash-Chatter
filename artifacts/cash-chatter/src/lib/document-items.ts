import type { DocumentLineItemInput } from "@workspace/api-client-react";

export type DocumentLineItemDraft = {
  description: string;
  quantity: string;
  unitPrice: string;
};

export const makeDocumentLineItem = (description = "", unitPrice = ""): DocumentLineItemDraft => ({
  description,
  quantity: "1",
  unitPrice,
});

function lineCents(item: DocumentLineItemDraft): number | null {
  const quantity = Number(item.quantity);
  const unitPrice = Number(item.unitPrice);
  const quantityMilli = Math.round(quantity * 1000);
  const unitPriceCents = Math.round(unitPrice * 100);
  if (!item.description.trim() || item.description.trim().length > 300 ||
    !Number.isFinite(quantity) || quantity <= 0 || quantity > 1_000_000 ||
    Math.abs(quantity * 1000 - quantityMilli) > 0.000001 ||
    !Number.isFinite(unitPrice) || unitPrice < 0 ||
    Math.abs(unitPrice * 100 - unitPriceCents) > 0.000001 ||
    unitPriceCents > 99_999_999_900) return null;
  const total = Number((BigInt(unitPriceCents) * BigInt(quantityMilli) + 500n) / 1000n);
  return Number.isSafeInteger(total) ? total : null;
}

export function documentLineTotal(item: DocumentLineItemDraft): number | null {
  const cents = lineCents(item);
  return cents == null ? null : cents / 100;
}

export function documentSubtotalCents(items: DocumentLineItemDraft[]): number | null {
  if (!items.length || items.length > 100) return null;
  let total = 0;
  for (const item of items) {
    const cents = lineCents(item);
    if (cents == null) return null;
    total += cents;
    if (!Number.isSafeInteger(total) || total > 99_999_999_900) return null;
  }
  return total;
}

export function documentLineItemsMatch(items: DocumentLineItemDraft[], expectedAmount: number): boolean {
  if (!Number.isFinite(expectedAmount) || expectedAmount < 0) return false;
  const subtotal = documentSubtotalCents(items);
  return subtotal !== null && subtotal === Math.round(expectedAmount * 100);
}

export function documentLineItemInputs(items: DocumentLineItemDraft[]): DocumentLineItemInput[] | null {
  if (documentSubtotalCents(items) === null) return null;
  return items.map(item => ({
    description: item.description.trim(),
    quantity: Number(item.quantity),
    unitPrice: Math.round(Number(item.unitPrice) * 100) / 100,
  }));
}
