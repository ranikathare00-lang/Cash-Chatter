import { Router } from "express";
import { and, eq, gte, lte, inArray, lt } from "drizzle-orm";
import { db, entriesTable, storesTable, categoriesTable } from "@workspace/db";
import {
  GetStoreComparisonQueryParams, GetStoreComparisonResponse,
  GetPeriodReportQueryParams, GetPeriodReportResponse,
  GetProfitTrendQueryParams, GetProfitTrendResponse,
  ExportPeriodReportCsvQueryParams,
} from "@workspace/api-zod";
import { csvCell } from "../lib/csv";
import {
  calculateBalancePeriod,
  calculateProfitTrendSummary,
  centsMoney,
  moneyCents,
} from "../lib/accounting";

const router = Router();
const money = (value: number) => Math.round((value + Number.EPSILON) * 100) / 100;
function auth(req: any, res: any): number | null {
  if (!req.session?.userId) { res.status(401).json({ error: "Not authenticated" }); return null; }
  return req.session.userId as number;
}
function monthStart(date: Date) { return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1)).toISOString().slice(0, 10); }
function previousMonthStart(date: Date) { return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() - 1, 1)).toISOString().slice(0, 10); }
function previousMonthEnd(date: Date) { return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 0)).toISOString().slice(0, 10); }
function isoDay(date: Date) { return date.toISOString().slice(0, 10); }

router.get("/analytics/stores", async (req, res): Promise<void> => {
  const userId = auth(req, res); if (!userId) return;
  const query = GetStoreComparisonQueryParams.safeParse(req.query);
  if (!query.success) { res.status(400).json({ error: query.error.message }); return; }
  const stores = await db.select().from(storesTable).where(eq(storesTable.userId, userId));
  if (!stores.length) { res.json([]); return; }
  const entries = await db.select().from(entriesTable).where(and(
    inArray(entriesTable.storeId, stores.map(s => s.id)),
    gte(entriesTable.date, query.data.startDate), lte(entriesTable.date, query.data.endDate),
  ));
  const previous = await db.select().from(entriesTable).where(and(
    inArray(entriesTable.storeId, stores.map(store => store.id)),
    lt(entriesTable.date, query.data.startDate),
  ));
  const previousByStore = new Map<number, typeof previous>();
  for (const entry of previous) {
    const rows = previousByStore.get(entry.storeId) ?? [];
    rows.push(entry);
    previousByStore.set(entry.storeId, rows);
  }
  const totals = new Map<number, { invest: number; revenue: number; total: number; entryCount: number }>();
  for (const entry of entries) {
    const total = totals.get(entry.storeId) ?? { invest: 0, revenue: 0, total: 0, entryCount: 0 };
    total.invest += Number(entry.invest); total.revenue += Number(entry.profit); total.total += Number(entry.total); total.entryCount++;
    totals.set(entry.storeId, total);
  }
  res.json(GetStoreComparisonResponse.parse(stores.map(store => {
    const total = totals.get(store.id) ?? { invest: 0, revenue: 0, total: 0, entryCount: 0 };
    const profit = money(total.revenue - total.invest);
    const balancePeriod = calculateBalancePeriod(
      Number(store.openingBalance), previousByStore.get(store.id) ?? [], entries.filter(entry => entry.storeId === store.id),
    );
    return {
      storeId: store.id, storeName: store.name, invest: money(total.invest), revenue: money(total.revenue),
      profit, openingBalance: balancePeriod.openingBalance, net: balancePeriod.closingBalance, entryCount: total.entryCount,
    };
  })));
});

router.get("/reports/summary", async (req, res): Promise<void> => {
  const userId = auth(req, res); if (!userId) return;
  const query = GetPeriodReportQueryParams.safeParse(req.query);
  if (!query.success) { res.status(400).json({ error: query.error.message }); return; }
  const stores = await db.select().from(storesTable).where(eq(storesTable.userId, userId));
  const scopedStores = query.data.storeId === undefined ? stores : stores.filter(s => s.id === query.data.storeId);
  if (query.data.storeId !== undefined && !scopedStores.length) { res.status(404).json({ error: "Store not found" }); return; }
  const storeIds = scopedStores.map(s => s.id);
  const entries = storeIds.length ? await db.select().from(entriesTable).where(and(
    inArray(entriesTable.storeId, storeIds), gte(entriesTable.date, query.data.startDate), lte(entriesTable.date, query.data.endDate),
  )) : [];
  const previous = storeIds.length ? await db.select().from(entriesTable).where(and(
    inArray(entriesTable.storeId, storeIds), lt(entriesTable.date, query.data.startDate),
  )) : [];
  const categories = storeIds.length ? await db.select().from(categoriesTable).where(inArray(categoriesTable.storeId, storeIds)) : [];
  const categoryNames = new Map(categories.map(c => [c.id, c.name]));
  const balancePeriod = calculateBalancePeriod(scopedStores.map(store => store.openingBalance), previous, entries);
  const { periodTotals, openingBalance, closingBalance } = balancePeriod;
  const categoryTotals = new Map<string, { categoryId: number | null; name: string; invest: number; revenue: number; total: number; entryCount: number }>();
  const paymentTotals = new Map<string, { paymentMethod: string; invest: number; revenue: number; total: number; entryCount: number }>();
  for (const entry of entries) {
    const i = Number(entry.invest), p = Number(entry.profit), total = i + p;
    const key = entry.categoryId == null ? "null" : String(entry.categoryId);
    const cat = categoryTotals.get(key) ?? {
      categoryId: entry.categoryId ?? null, name: entry.categoryId == null ? "Uncategorized" : (categoryNames.get(entry.categoryId) ?? "Uncategorized"),
      invest: 0, revenue: 0, total: 0, entryCount: 0,
    };
    cat.invest += i; cat.revenue += p; cat.total += total; cat.entryCount++; categoryTotals.set(key, cat);
    const payment = paymentTotals.get(entry.paymentMethod) ?? { paymentMethod: entry.paymentMethod, invest: 0, revenue: 0, total: 0, entryCount: 0 };
    payment.invest += i; payment.revenue += p; payment.total += total; payment.entryCount++; paymentTotals.set(entry.paymentMethod, payment);
  }
  res.json(GetPeriodReportResponse.parse({
    ...query.data, openingBalance, invest: periodTotals.invest, revenue: periodTotals.revenue,
    profit: periodTotals.profit, closingBalance, total: periodTotals.total, entryCount: entries.length,
    categories: [...categoryTotals.values()].map(row => ({
      categoryId: row.categoryId, name: row.name, invest: money(row.invest), revenue: money(row.revenue),
      profit: money(row.revenue - row.invest), total: money(row.total), entryCount: row.entryCount,
    })),
    paymentModes: [...paymentTotals.values()].map(row => ({
      ...row, invest: money(row.invest), revenue: money(row.revenue), profit: money(row.revenue - row.invest),
      total: money(row.total),
    })),
  }));
});

router.get("/reports/export.csv", async (req, res): Promise<void> => {
  const userId = auth(req, res); if (!userId) return;
  const query = ExportPeriodReportCsvQueryParams.safeParse(req.query);
  if (!query.success) { res.status(400).json({ error: query.error.message }); return; }
  const stores = await db.select().from(storesTable).where(eq(storesTable.userId, userId));
  const scoped = query.data.storeId === undefined ? stores : stores.filter(s => s.id === query.data.storeId);
  if (query.data.storeId !== undefined && !scoped.length) { res.status(404).json({ error: "Store not found" }); return; }
  const ids = scoped.map(s => s.id);
  const rows = ids.length ? await db.select().from(entriesTable).where(and(
    inArray(entriesTable.storeId, ids), gte(entriesTable.date, query.data.startDate), lte(entriesTable.date, query.data.endDate),
  )) : [];
  const previous = ids.length ? await db.select().from(entriesTable).where(and(
    inArray(entriesTable.storeId, ids), lt(entriesTable.date, query.data.startDate),
  )) : [];
  const cats = ids.length ? await db.select().from(categoriesTable).where(inArray(categoriesTable.storeId, ids)) : [];
  const labels = new Map(cats.map(c => [c.id, c.name]));
  const balancePeriod = calculateBalancePeriod(scoped.map(store => store.openingBalance), previous, rows);
  const { periodTotals, openingBalance, closingBalance } = balancePeriod;
  const categoriesMap = new Map<string, { name: string; invest: number; revenue: number; total: number; count: number }>();
  const payments = new Map<string, { invest: number; revenue: number; total: number; count: number }>();
  for (const entry of rows) {
    const i = Number(entry.invest), p = Number(entry.profit);
    const key = entry.categoryId == null ? "null" : String(entry.categoryId);
    const category = categoriesMap.get(key) ?? {
      name: entry.categoryId == null ? "Uncategorized" : labels.get(entry.categoryId) ?? "Uncategorized",
      invest: 0, revenue: 0, total: 0, count: 0,
    };
    category.invest += i; category.revenue += p; category.total += i + p; category.count++; categoriesMap.set(key, category);
    const payment = payments.get(entry.paymentMethod) ?? { invest: 0, revenue: 0, total: 0, count: 0 };
    payment.invest += i; payment.revenue += p; payment.total += i + p; payment.count++; payments.set(entry.paymentMethod, payment);
  }
  const lines = [
    ["Section", "Name", "Cost / expenses (money out)", "Income / money in (money received)", "Profit", "Opening balance", "Closing balance", "Legacy total", "Payment mode", "Entries"].map(csvCell).join(","),
    ["Summary", "Period", "", "", "", openingBalance, closingBalance, "", "", ""].map(csvCell).join(","),
  ];
  lines.push(["Totals", "All", periodTotals.invest, periodTotals.revenue, periodTotals.profit, openingBalance, closingBalance, periodTotals.total, "", rows.length].map(csvCell).join(","));
  for (const category of categoriesMap.values()) {
    lines.push(["Category", category.name, money(category.invest), money(category.revenue),
      money(category.revenue - category.invest), "", "", money(category.total), "", category.count].map(csvCell).join(","));
  }
  for (const [method, payment] of payments) {
    lines.push(["Payment mode", method, money(payment.invest), money(payment.revenue),
      money(payment.revenue - payment.invest), "", "", money(payment.total), method, payment.count].map(csvCell).join(","));
  }
  lines.push("");

  const hasGst = rows.some(entry => entry.business?.gstApplicable === true);
  const headings = [
    "Date", "Voucher Type", "Voucher No", "Party", "Description", "Category", "Payment method", "Currency",
    "Cost / expense (recorded)", "Income / sales (recorded)", "Profit", "Total", "Amount paid", "Amount due",
    ...(hasGst ? ["GST rate", "Taxable value", "CGST", "SGST", "IGST", "GST amount"] : []),
  ];
  lines.push(headings.map(csvCell).join(","));
  for (const entry of rows) {
    const business = entry.business ?? {};
    const expense = Number(entry.invest), income = Number(entry.profit);
    const values: unknown[] = [
      entry.date, business.type === "income" ? "Sales" : business.type === "expense" ? "Purchase" : income !== 0 ? "Sales" : "Purchase",
      entry.voucherNumber ?? "", business.party ?? "", entry.description,
      entry.categoryId == null ? "Uncategorized" : labels.get(entry.categoryId) ?? "Uncategorized",
      entry.paymentMethod, business.currency ?? "INR", expense, income, money(income - expense),
      business.totalAmount ?? Number(entry.total), business.amountPaid ?? Number(entry.total), business.amountDue ?? 0,
    ];
    if (hasGst) values.push(
      business.gstApplicable ? `${business.gstRate ?? ""}%` : "",
      business.gstApplicable ? business.taxableValue ?? "" : "",
      business.gstApplicable ? business.cgst ?? "" : "",
      business.gstApplicable ? business.sgst ?? "" : "",
      business.gstApplicable ? business.igst ?? "" : "",
      business.gstApplicable ? business.gstAmount ?? "" : "",
    );
    lines.push(values.map(csvCell).join(","));
  }
  res.type("text/csv; charset=utf-8");
  res.setHeader("Content-Disposition", `attachment; filename="cashbook-${query.data.startDate}-${query.data.endDate}.csv"`);
  res.send(`\uFEFF${lines.join("\r\n")}`);
});

router.get("/analytics/profit-trend", async (req, res): Promise<void> => {
  const userId = auth(req, res); if (!userId) return;
  const query = GetProfitTrendQueryParams.safeParse(req.query);
  if (!query.success) { res.status(400).json({ error: query.error.message }); return; }
  const now = new Date();
  const startDate = query.data.startDate ?? monthStart(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 11, 1)));
  const endDate = query.data.endDate ?? isoDay(now);
  const stores = await db.select().from(storesTable).where(eq(storesTable.userId, userId));
  const scoped = query.data.storeId === undefined ? stores : stores.filter(s => s.id === query.data.storeId);
  if (query.data.storeId !== undefined && !scoped.length) { res.status(404).json({ error: "Store not found" }); return; }
  const storeIds = scoped.map(s => s.id);
  const entries = storeIds.length ? await db.select().from(entriesTable).where(and(
    inArray(entriesTable.storeId, storeIds), gte(entriesTable.date, startDate), lte(entriesTable.date, endDate),
  )) : [];
  const pointTotals = new Map<string, number>();
  for (const entry of entries) {
    let key = entry.date;
    if (query.data.granularity === "month") key = `${entry.date.slice(0, 7)}-01`;
    if (query.data.granularity === "week") {
      const date = new Date(`${entry.date}T00:00:00.000Z`);
      date.setUTCDate(date.getUTCDate() - ((date.getUTCDay() + 6) % 7));
      key = isoDay(date);
    }
    pointTotals.set(key, (pointTotals.get(key) ?? 0) + Number(entry.profit) - Number(entry.invest));
  }
  const currentStart = monthStart(now);
  const lastStart = previousMonthStart(now);
  const lastEnd = previousMonthEnd(now);
  const monthEntries = storeIds.length ? await db.select().from(entriesTable).where(and(
    inArray(entriesTable.storeId, storeIds), gte(entriesTable.date, lastStart), lte(entriesTable.date, isoDay(now)),
  )) : [];
  const monthSummary = calculateProfitTrendSummary(monthEntries, currentStart, lastEnd);
  res.json(GetProfitTrendResponse.parse({
    granularity: query.data.granularity,
    points: [...pointTotals].sort(([a], [b]) => a.localeCompare(b)).map(([period, value]) => ({ period, profit: money(value) })),
    ...monthSummary,
  }));
});

export default router;
