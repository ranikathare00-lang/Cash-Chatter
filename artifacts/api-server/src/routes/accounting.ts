import { Router } from "express";
import { and, eq, gte, lte, lt, asc } from "drizzle-orm";
import {
  db, entriesTable, storesTable, categoriesTable, invoicesTable,
} from "@workspace/db";
import {
  GetLedgerStatementQueryParams, GetLedgerStatementResponse,
  GetFinancialYearLedgerQueryParams, GetFinancialYearLedgerResponse,
  ExportLedgerCsvQueryParams,
  GetGstSummaryQueryParams, GetGstSummaryResponse, UpdateLedgerSettingsParams,
  UpdateLedgerSettingsBody, UpdateLedgerSettingsResponse,
} from "@workspace/api-zod";
import {
  buildLedgerLines, calculateClosingBalance, calculateGst, centsMoney, financialYearRange, indiaLocalDateRangeUtc,
  moneyCents, type CashEntry,
} from "../lib/accounting";
import { csvCell } from "../lib/csv";
import { lockStoreAndAssignVouchers } from "../lib/vouchers";

const router = Router();

function auth(req: any, res: any): number | null {
  if (!req.session?.userId) { res.status(401).json({ error: "Not authenticated" }); return null; }
  return req.session.userId as number;
}

function validDateRange(startDate: string, endDate: string): boolean {
  const datePattern = /^\d{4}-\d{2}-\d{2}$/;
  if (!datePattern.test(startDate) || !datePattern.test(endDate) || startDate > endDate) return false;
  const start = new Date(`${startDate}T00:00:00Z`);
  const end = new Date(`${endDate}T00:00:00Z`);
  return Number.isFinite(start.getTime()) && Number.isFinite(end.getTime()) &&
    start.toISOString().slice(0, 10) === startDate && end.toISOString().slice(0, 10) === endDate;
}

async function ledgerData(userId: number, storeId: number, startDate: string, endDate: string) {
  const store = await db.transaction(async tx => lockStoreAndAssignVouchers(tx, storeId, userId));
  if (!store) return null;
  const records = await db.select({ entry: entriesTable, categoryName: categoriesTable.name })
    .from(entriesTable).leftJoin(categoriesTable, eq(entriesTable.categoryId, categoriesTable.id))
    .where(and(eq(entriesTable.storeId, storeId), lte(entriesTable.date, endDate)))
    .orderBy(asc(entriesTable.date), asc(entriesTable.id));
  const toCashEntry = (record: typeof records[number]): CashEntry => ({
    id: record.entry.id, storeId: record.entry.storeId, date: record.entry.date,
    description: record.entry.description, voucherNumber: record.entry.voucherNumber ?? "",
    paymentMethod: record.entry.paymentMethod, categoryName: record.categoryName,
    invest: Number(record.entry.invest), profit: Number(record.entry.profit),
  });
  const prior = records.filter(record => record.entry.date < startDate);
  const period = records.filter(record => record.entry.date >= startDate);
  const openingCents = moneyCents(Number(store.openingBalance)) + prior.reduce((sum, record) =>
    sum + moneyCents(Number(record.entry.profit)) - moneyCents(Number(record.entry.invest)), 0);
  const inflowCents = period.reduce((sum, record) => sum + moneyCents(Number(record.entry.profit)), 0);
  const outflowCents = period.reduce((sum, record) => sum + moneyCents(Number(record.entry.invest)), 0);
  const openingBalance = centsMoney(openingCents);
  const lines = buildLedgerLines(period.map(toCashEntry), openingBalance);
  return {
    store, period: period.map(toCashEntry), openingBalance,
    inflows: centsMoney(inflowCents), outflows: centsMoney(outflowCents),
    closingBalance: calculateClosingBalance(openingBalance, centsMoney(inflowCents), centsMoney(outflowCents)), lines,
  };
}

router.patch("/stores/:storeId/ledger-settings", async (req, res): Promise<void> => {
  const userId = auth(req, res); if (!userId) return;
  const params = UpdateLedgerSettingsParams.safeParse(req.params);
  const body = UpdateLedgerSettingsBody.safeParse(req.body);
  if (!params.success || !body.success || !Number.isFinite(body.data?.openingBalance)) {
    res.status(400).json({ error: "Invalid opening balance" }); return;
  }
  const [store] = await db.update(storesTable)
    .set({ openingBalance: String(body.data.openingBalance) })
    .where(and(eq(storesTable.id, params.data.storeId), eq(storesTable.userId, userId))).returning();
  if (!store) { res.status(404).json({ error: "Store not found" }); return; }
  res.json(UpdateLedgerSettingsResponse.parse({
    ...store, openingBalance: Number(store.openingBalance), createdAt: store.createdAt.toISOString(),
    archived: store.archivedAt !== null,
  }));
});

router.get("/ledger/statement", async (req, res): Promise<void> => {
  const userId = auth(req, res); if (!userId) return;
  const parsed = GetLedgerStatementQueryParams.safeParse(req.query);
  if (!parsed.success || !validDateRange(parsed.data?.startDate ?? "", parsed.data?.endDate ?? "")) {
    res.status(400).json({ error: "A valid startDate and endDate are required" }); return;
  }
  const { storeId, startDate, endDate } = parsed.data;
  const result = await ledgerData(userId, storeId, startDate, endDate);
  if (!result) { res.status(404).json({ error: "Store not found" }); return; }
  res.json(GetLedgerStatementResponse.parse({
    storeId, startDate, endDate, openingBalance: result.openingBalance, inflows: result.inflows,
    outflows: result.outflows, closingBalance: result.closingBalance, lines: result.lines,
  }));
});

router.get("/ledger/financial-year", async (req, res): Promise<void> => {
  const userId = auth(req, res); if (!userId) return;
  const parsed = GetFinancialYearLedgerQueryParams.safeParse(req.query);
  if (!parsed.success) { res.status(400).json({ error: "Invalid financial year request" }); return; }
  const { startDate, endDate } = financialYearRange(parsed.data.startYear);
  const result = await ledgerData(userId, parsed.data.storeId, startDate, endDate);
  if (!result) { res.status(404).json({ error: "Store not found" }); return; }
  res.json(GetFinancialYearLedgerResponse.parse({
    storeId: parsed.data.storeId, startDate, endDate, openingBalance: result.openingBalance,
    inflows: result.inflows, outflows: result.outflows, closingBalance: result.closingBalance,
    lines: result.lines,
  }));
});

async function exportQuery(req: any, res: any, userId: number) {
  const parsed = ExportLedgerCsvQueryParams.safeParse(req.query);
  if (!parsed.success || !validDateRange(parsed.data?.startDate ?? "", parsed.data?.endDate ?? "")) {
    res.status(400).json({ error: "A valid startDate and endDate are required" });
    return null;
  }
  const result = await ledgerData(userId, parsed.data.storeId, parsed.data.startDate, parsed.data.endDate);
  if (!result) { res.status(404).json({ error: "Store not found" }); return null; }
  return { ...result, startDate: parsed.data.startDate, endDate: parsed.data.endDate };
}

router.get("/ledger/export.csv", async (req, res): Promise<void> => {
  const userId = auth(req, res); if (!userId) return;
  const result = await exportQuery(req, res, userId);
  if (!result) return;
  const rows = [
    ["Date", "Particulars", "Voucher Name", "Account", "Debit", "Credit", "Balance"],
    ...result.lines.map(line => [
      line.date, line.particulars, line.voucherNumber, line.account, line.debit, line.credit, line.balance,
    ]),
  ];
  res.type("text/csv; charset=utf-8").set("Content-Disposition", 'attachment; filename="cash-chatter-ledger.csv"')
    .send("\uFEFF" + rows.map(row => row.map(csvCell).join(",")).join("\r\n"));
});

router.get("/reports/gst", async (req, res): Promise<void> => {
  const userId = auth(req, res); if (!userId) return;
  const parsed = GetGstSummaryQueryParams.safeParse(req.query);
  if (!parsed.success || !validDateRange(parsed.data?.startDate ?? "", parsed.data?.endDate ?? "")) {
    res.status(400).json({ error: "A valid startDate and endDate are required" }); return;
  }
  const ownedStores = parsed.data.storeId === undefined
    ? await db.select({ id: storesTable.id, name: storesTable.name }).from(storesTable).where(eq(storesTable.userId, userId))
    : await db.select({ id: storesTable.id, name: storesTable.name }).from(storesTable)
      .where(and(eq(storesTable.userId, userId), eq(storesTable.id, parsed.data.storeId)));
  if (parsed.data.storeId !== undefined && !ownedStores.length) {
    res.status(404).json({ error: "Store not found" }); return;
  }
  let taxCollectedTotal = 0;
  let taxPaidTotal = 0;
  const byStore = [];
  const invoiceBounds = indiaLocalDateRangeUtc(parsed.data.startDate, parsed.data.endDate);
  for (const store of ownedStores) {
    const invoices = await db.select().from(invoicesTable).where(and(
      eq(invoicesTable.storeId, store.id), gte(invoicesTable.createdAt, invoiceBounds.start),
      lt(invoicesTable.createdAt, invoiceBounds.endExclusive),
    ));
    const entries = await db.select({ taxPaid: entriesTable.taxPaid }).from(entriesTable).where(and(
      eq(entriesTable.storeId, store.id), gte(entriesTable.date, parsed.data.startDate),
      lte(entriesTable.date, parsed.data.endDate),
    ));
    const collectedCents = invoices.reduce((sum, invoice) => sum + (invoice.taxRate == null ? 0 :
      moneyCents(calculateGst(Number(invoice.amount), Number(invoice.taxRate)))), 0);
    const paidCents = entries.reduce((sum, entry) => sum + (entry.taxPaid == null ? 0 : moneyCents(Number(entry.taxPaid))), 0);
    const taxCollected = centsMoney(collectedCents);
    const taxPaid = centsMoney(paidCents);
    taxCollectedTotal += collectedCents;
    taxPaidTotal += paidCents;
    byStore.push({
      storeId: store.id, storeName: store.name, taxCollected, taxPaid,
      netLiability: centsMoney(collectedCents - paidCents),
    });
  }
  res.json(GetGstSummaryResponse.parse({
    startDate: parsed.data.startDate, endDate: parsed.data.endDate,
    taxCollected: centsMoney(taxCollectedTotal), taxPaid: centsMoney(taxPaidTotal),
    netLiability: centsMoney(taxCollectedTotal - taxPaidTotal),
    informationalOnly: true, taxCollectedBasis: "invoice_created_at_Asia/Kolkata", stores: byStore,
  }));
});

export default router;