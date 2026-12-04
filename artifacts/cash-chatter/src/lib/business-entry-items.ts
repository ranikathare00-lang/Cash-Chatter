export type BusinessEntryItemDraft = {
  description: string;
  quantity: string;
  unitPrice: string;
  gstRate: string;
};

export const makeBusinessEntryItem = (): BusinessEntryItemDraft => ({
  description: "",
  quantity: "1",
  unitPrice: "",
  gstRate: "0",
});

export function calculateBusinessEntryItems(
  items: BusinessEntryItemDraft[],
  amountType: "inclusive" | "exclusive",
) {
  if (!items.length || items.length > 100) return null;
  let totalCents = 0;
  const inputs = [];
  for (const item of items) {
    const quantity = Number(item.quantity);
    const quantityMilli = Math.round(quantity * 1000);
    const price = Number(item.unitPrice);
    const unitPriceCents = Math.round(price * 100);
    const gstRate = Number(item.gstRate);
    const gstRateMilli = Math.round(gstRate * 1000);
    if (!item.description.trim() || item.description.trim().length > 300 ||
      !Number.isFinite(quantity) || quantity <= 0 || quantity > 1_000_000 ||
      Math.abs(quantity * 1000 - quantityMilli) > 0.000001 ||
      !Number.isFinite(price) || price < 0 || Math.abs(price * 100 - unitPriceCents) > 0.000001 ||
      !Number.isFinite(gstRate) || gstRate < 0 || gstRate > 100 ||
      Math.abs(gstRate * 1000 - gstRateMilli) > 0.000001) return null;

    const rawCents = Number((BigInt(unitPriceCents) * BigInt(quantityMilli) + 500n) / 1000n);
    const taxableCents = amountType === "inclusive"
      ? Number((BigInt(rawCents) * 100_000n + BigInt(100_000 + gstRateMilli) / 2n) / BigInt(100_000 + gstRateMilli))
      : rawCents;
    const taxCents = amountType === "inclusive"
      ? rawCents - taxableCents
      : Number((BigInt(taxableCents) * BigInt(gstRateMilli) + 50_000n) / 100_000n);
    const lineTotalCents = taxableCents + taxCents;
    totalCents += lineTotalCents;
    if (!Number.isSafeInteger(totalCents) || totalCents > 99_999_999_900) return null;
    inputs.push({
      description: item.description.trim(),
      quantity: quantityMilli / 1000,
      unitPrice: unitPriceCents / 100,
      gstRate: gstRateMilli / 1000,
    });
  }
  return { total: totalCents / 100, inputs };
}
