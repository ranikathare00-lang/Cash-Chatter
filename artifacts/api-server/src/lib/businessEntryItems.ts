import { minor, money } from "./businessAccounting";

export type BusinessEntryItemInput = {
  description: string;
  quantity: number;
  unitPrice: number;
  gstRate?: number;
};

export type BusinessEntryItem = BusinessEntryItemInput & {
  taxableValue: number;
  gstAmount: number;
  cgst: number;
  sgst: number;
  igst: number;
  lineTotal: number;
};

const MAX_TOTAL_CENTS = 99_999_999_900;
const roundDivide = (value: bigint, divisor: bigint) => Number((value + divisor / 2n) / divisor);

export function normalizeBusinessEntryItems(
  input: unknown,
  amountType: "inclusive" | "exclusive",
  interstate: boolean,
) {
  if (!Array.isArray(input) || input.length < 1 || input.length > 100) {
    throw new Error("Add between one and 100 items.");
  }

  let taxableCents = 0;
  let taxCents = 0;
  let totalCents = 0;
  const rates = new Set<number>();
  const items = input.map((candidate): BusinessEntryItem => {
    if (!candidate || typeof candidate !== "object") throw new Error("Check each item's description and amount.");
    const item = candidate as Partial<BusinessEntryItemInput>;
    const description = typeof item.description === "string" ? item.description.trim() : "";
    if (!description || description.length > 300) throw new Error("Each item needs a description of 300 characters or fewer.");
    const quantity = Number(item.quantity);
    const quantityMilli = Math.round(quantity * 1000);
    if (!Number.isFinite(quantity) || quantity <= 0 || quantity > 1_000_000 ||
      Math.abs(quantity * 1000 - quantityMilli) > 0.000001) {
      throw new Error("Enter a quantity with up to three decimal places.");
    }
    let unitPriceCents: number;
    let rateMilli: number;
    try {
      unitPriceCents = minor(item.unitPrice);
      rateMilli = item.gstRate == null ? 0 : minor(item.gstRate, 3);
    } catch {
      throw new Error("Check each item's price and GST rate.");
    }
    if (unitPriceCents < 0 || unitPriceCents > MAX_TOTAL_CENTS || rateMilli < 0 || rateMilli > 100_000) {
      throw new Error("An item price or GST rate is outside the supported range.");
    }

    const rawCents = Number((BigInt(unitPriceCents) * BigInt(quantityMilli) + 500n) / 1000n);
    const itemTaxableCents = amountType === "inclusive"
      ? roundDivide(BigInt(rawCents) * 100_000n, BigInt(100_000 + rateMilli))
      : rawCents;
    const itemTaxCents = amountType === "inclusive"
      ? rawCents - itemTaxableCents
      : roundDivide(BigInt(itemTaxableCents) * BigInt(rateMilli), 100_000n);
    const itemTotalCents = itemTaxableCents + itemTaxCents;
    if (!Number.isSafeInteger(itemTotalCents) || itemTotalCents > MAX_TOTAL_CENTS) {
      throw new Error("An item total is too large.");
    }
    const cgstCents = interstate ? 0 : Math.floor(itemTaxCents / 2);
    taxableCents += itemTaxableCents;
    taxCents += itemTaxCents;
    totalCents += itemTotalCents;
    if (totalCents > MAX_TOTAL_CENTS) throw new Error("The item total is outside the supported range.");
    rates.add(rateMilli);

    return {
      description,
      quantity: quantityMilli / 1000,
      unitPrice: money(unitPriceCents),
      gstRate: rateMilli / 1000,
      taxableValue: money(itemTaxableCents),
      gstAmount: money(itemTaxCents),
      cgst: money(cgstCents),
      sgst: money(interstate ? 0 : itemTaxCents - cgstCents),
      igst: money(interstate ? itemTaxCents : 0),
      lineTotal: money(itemTotalCents),
    };
  });
  const weightedRateMilli = taxableCents
    ? roundDivide(BigInt(taxCents) * 100_000n, BigInt(taxableCents))
    : 0;

  return {
    items,
    totalAmount: money(totalCents),
    taxableValue: money(taxableCents),
    gstAmount: money(taxCents),
    cgst: money(items.reduce((sum, item) => sum + minor(item.cgst), 0)),
    sgst: money(items.reduce((sum, item) => sum + minor(item.sgst), 0)),
    igst: money(items.reduce((sum, item) => sum + minor(item.igst), 0)),
    gstApplicable: taxCents > 0,
    gstRate: rates.size === 1 ? [...rates][0] / 1000 : weightedRateMilli / 1000,
  };
}
