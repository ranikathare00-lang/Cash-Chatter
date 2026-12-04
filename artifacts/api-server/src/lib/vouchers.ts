import { and, asc, eq, isNull } from "drizzle-orm";
import { entriesTable, entryAuditTable, invoicesTable, storesTable } from "@workspace/db";
import { makeImportedAuditBaseline, maxVoucherSequence, voucherNumber } from "./accounting";

async function storeVoucherNumbers(tx: any, storeId: number): Promise<Array<string | null>> {
  const [entries, auditEvents, invoices] = await Promise.all([
    tx.select({ voucherNumber: entriesTable.voucherNumber }).from(entriesTable)
      .where(eq(entriesTable.storeId, storeId)),
    tx.select({ voucherNumber: entryAuditTable.voucherNumber }).from(entryAuditTable)
      .where(eq(entryAuditTable.storeId, storeId)),
    tx.select({ voucherNumber: invoicesTable.voucherNumber }).from(invoicesTable)
      .where(eq(invoicesTable.storeId, storeId)),
  ]);
  return [
    ...entries.map((row: { voucherNumber: string | null }) => row.voucherNumber),
    ...auditEvents.map((row: { voucherNumber: string | null }) => row.voucherNumber),
    ...invoices.map((row: { voucherNumber: string | null }) => row.voucherNumber),
  ];
}

/**
 * Backfill is deliberately transactional and called only while the store row is
 * locked. Existing entries are ordered by date then ID, so retries and
 * concurrent writers cannot change their assigned voucher numbers.
 */
export async function assignMissingVouchers(tx: any, storeId: number, actorUserId: number): Promise<void> {
  const existing = await tx.select({
    id: entriesTable.id,
    date: entriesTable.date,
    description: entriesTable.description,
    invest: entriesTable.invest,
    profit: entriesTable.profit,
    total: entriesTable.total,
    paymentMethod: entriesTable.paymentMethod,
    categoryId: entriesTable.categoryId,
    taxPaid: entriesTable.taxPaid,
    imageUrl: entriesTable.imageUrl,
    voucherNumber: entriesTable.voucherNumber,
  }).from(entriesTable).where(eq(entriesTable.storeId, storeId));
  const allVoucherNumbers = await storeVoucherNumbers(tx, storeId);
  const nextByYear = new Map<number, number>();
  for (const entry of existing) {
    const year = Number(entry.date.slice(0, 4));
    nextByYear.set(year, Math.max(
      nextByYear.get(year) ?? 0,
      maxVoucherSequence(year, allVoucherNumbers),
      maxVoucherSequence(year, [entry.voucherNumber]),
    ));
  }

  const missing = await tx.select({
    id: entriesTable.id,
    date: entriesTable.date,
    description: entriesTable.description,
    invest: entriesTable.invest,
    profit: entriesTable.profit,
    total: entriesTable.total,
    paymentMethod: entriesTable.paymentMethod,
    categoryId: entriesTable.categoryId,
    taxPaid: entriesTable.taxPaid,
    imageUrl: entriesTable.imageUrl,
  }).from(entriesTable)
    .where(and(eq(entriesTable.storeId, storeId), isNull(entriesTable.voucherNumber)))
    .orderBy(asc(entriesTable.date), asc(entriesTable.id));

  for (const entry of missing) {
    const year = Number(entry.date.slice(0, 4));
    const next = Math.max(nextByYear.get(year) ?? 0, maxVoucherSequence(year, allVoucherNumbers)) + 1;
    nextByYear.set(year, next);
    const number = voucherNumber(year, next);
    await tx.update(entriesTable).set({ voucherNumber: number })
      .where(eq(entriesTable.id, entry.id));

    allVoucherNumbers.push(number);
  }

  // Also repair entries that were assigned vouchers by an earlier deployment
  // but have no audit history yet.
  const baselineEntries = await tx.select({
    id: entriesTable.id,
    description: entriesTable.description,
    invest: entriesTable.invest,
    profit: entriesTable.profit,
    total: entriesTable.total,
    paymentMethod: entriesTable.paymentMethod,
    date: entriesTable.date,
    categoryId: entriesTable.categoryId,
    taxPaid: entriesTable.taxPaid,
    imageUrl: entriesTable.imageUrl,
    voucherNumber: entriesTable.voucherNumber,
  }).from(entriesTable).where(eq(entriesTable.storeId, storeId));
  for (const entry of baselineEntries) {
    if (!entry.voucherNumber) continue;
    const [priorAudit] = await tx.select({ id: entryAuditTable.id }).from(entryAuditTable)
      .where(and(eq(entryAuditTable.storeId, storeId), eq(entryAuditTable.entryId, entry.id))).limit(1);
    if (priorAudit) continue;
    await tx.insert(entryAuditTable).values({
      entryId: entry.id,
      storeId,
      actorUserId,
      action: "imported",
      voucherNumber: entry.voucherNumber,
      entryDescription: entry.description,
      oldValues: null,
      newValues: makeImportedAuditBaseline(entry),
    });
  }

  // Voucher IDs are an additive invoice snapshot field. Populate it on legacy
  // invoices without changing any of their historical values.
  const invoicesMissingVoucher = await tx.select({
    id: invoicesTable.id,
    entryId: invoicesTable.entryId,
  }).from(invoicesTable).where(and(
    eq(invoicesTable.storeId, storeId), isNull(invoicesTable.voucherNumber),
  ));
  for (const invoice of invoicesMissingVoucher) {
    const [entry] = await tx.select({ voucherNumber: entriesTable.voucherNumber }).from(entriesTable)
      .where(and(eq(entriesTable.storeId, storeId), eq(entriesTable.id, invoice.entryId))).limit(1);
    if (entry?.voucherNumber) {
      await tx.update(invoicesTable).set({ voucherNumber: entry.voucherNumber })
        .where(eq(invoicesTable.id, invoice.id));
    }
  }
}

export async function nextStoreVoucher(tx: any, storeId: number, date: string, actorUserId: number): Promise<string> {
  await assignMissingVouchers(tx, storeId, actorUserId);
  const year = Number(date.slice(0, 4));
  const numbers = await storeVoucherNumbers(tx, storeId);
  return voucherNumber(year, maxVoucherSequence(year, numbers) + 1);
}

export async function lockStoreAndAssignVouchers(tx: any, storeId: number, userId: number) {
  const [store] = await tx.select().from(storesTable)
    .where(and(eq(storesTable.id, storeId), eq(storesTable.userId, userId)))
    .for("update").limit(1);
  if (!store) return null;
  await assignMissingVouchers(tx, storeId, userId);
  return store;
}