import { Router } from "express";
import { db, entriesTable, storesTable } from "@workspace/db";
import { eq, and, gte, lte, lt } from "drizzle-orm";
import { calculateBalancePeriod, moneyCents, centsMoney } from "../lib/accounting";

const router = Router();

function requireAuth(req: any, res: any): number | null {
  if (!req.session?.userId) {
    res.status(401).json({ error: "Not authenticated" });
    return null;
  }
  return req.session.userId as number;
}

async function userOwnsStore(userId: number, storeId: number): Promise<boolean> {
  const [store] = await db
    .select()
    .from(storesTable)
    .where(and(eq(storesTable.id, storeId), eq(storesTable.userId, userId)))
    .limit(1);
  return !!store;
}

function pad(n: number) {
  return String(n).padStart(2, "0");
}

function daysInMonth(year: number, month: number) {
  return new Date(year, month, 0).getDate();
}

const MONTH_NAMES = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];

router.get("/entries/monthly", async (req, res) => {
  const userId = requireAuth(req, res);
  if (!userId) return;

  const storeId = parseInt(String(req.query.storeId), 10);
  const year = parseInt(String(req.query.year), 10);
  const month = parseInt(String(req.query.month), 10);

  if (!storeId || !year || !month || month < 1 || month > 12) {
    res.status(400).json({ error: "Invalid query params" });
    return;
  }

  if (!(await userOwnsStore(userId, storeId))) {
    res.status(403).json({ error: "Access denied" });
    return;
  }

  const startDate = `${year}-${pad(month)}-01`;
  const endDate = `${year}-${pad(month)}-${pad(daysInMonth(year, month))}`;
  const [store] = await db.select({ openingBalance: storesTable.openingBalance }).from(storesTable)
    .where(and(eq(storesTable.id, storeId), eq(storesTable.userId, userId))).limit(1);

  const entries = await db
    .select()
    .from(entriesTable)
    .where(
      and(
        eq(entriesTable.storeId, storeId),
        gte(entriesTable.date, startDate),
        lte(entriesTable.date, endDate)
      )
    );
  const previousEntries = await db.select({ invest: entriesTable.invest, profit: entriesTable.profit })
    .from(entriesTable).where(and(eq(entriesTable.storeId, storeId), lt(entriesTable.date, startDate)));
  const balancePeriod = calculateBalancePeriod(Number(store!.openingBalance), previousEntries, entries);
  const openingBalance = balancePeriod.openingBalance;

  // Group by day
  const dayMap: Record<string, { invest: number; revenue: number; profit: number; total: number; byCash: number; byUpi: number; byBank: number; entryCount: number }> = {};
  for (const e of entries) {
    const d = dayMap[e.date] ?? { invest: 0, revenue: 0, profit: 0, total: 0, byCash: 0, byUpi: 0, byBank: 0, entryCount: 0 };
    const invest = Number(e.invest);
    const revenue = Number(e.profit);
    const profit = revenue - invest;
    const total = Number(e.total);
    d.invest += invest;
    d.revenue += revenue;
    d.profit += profit;
    d.total += total;
    if (e.paymentMethod === "Cash") d.byCash += profit;
    else if (e.paymentMethod === "UPI") d.byUpi += profit;
    else if (e.paymentMethod === "Bank") d.byBank += profit;
    d.entryCount += 1;
    dayMap[e.date] = d;
  }

  // Build full days array for the month
  const totalDays = daysInMonth(year, month);
  const days = [];
  for (let d = 1; d <= totalDays; d++) {
    const date = `${year}-${pad(month)}-${pad(d)}`;
    const stat = dayMap[date] ?? { invest: 0, revenue: 0, profit: 0, total: 0, byCash: 0, byUpi: 0, byBank: 0, entryCount: 0 };
    days.push({ date, ...stat });
  }

  // Totals
  let totalInvest = 0, totalRevenue = 0, totalProfit = 0, byCash = 0, byUpi = 0, byBank = 0, entryCount = 0;
  for (const day of days) {
    totalInvest += day.invest;
    totalRevenue += day.revenue;
    totalProfit += day.profit;
    byCash += day.byCash;
    byUpi += day.byUpi;
    byBank += day.byBank;
    entryCount += day.entryCount;
  }

  res.json({
    year,
    month,
    days,
    totals: {
      invest: totalInvest, revenue: totalRevenue, profit: totalProfit, net: totalProfit,
      openingBalance, closingBalance: balancePeriod.closingBalance,
      byCash, byUpi, byBank, entryCount,
    },
  });
});

router.get("/entries/yearly", async (req, res) => {
  const userId = requireAuth(req, res);
  if (!userId) return;

  const storeId = parseInt(String(req.query.storeId), 10);
  const year = parseInt(String(req.query.year), 10);

  if (!storeId || !year) {
    res.status(400).json({ error: "Invalid query params" });
    return;
  }

  if (!(await userOwnsStore(userId, storeId))) {
    res.status(403).json({ error: "Access denied" });
    return;
  }

  const startDate = `${year}-01-01`;
  const endDate = `${year}-12-31`;
  const [store] = await db.select({ openingBalance: storesTable.openingBalance }).from(storesTable)
    .where(and(eq(storesTable.id, storeId), eq(storesTable.userId, userId))).limit(1);

  const entries = await db
    .select()
    .from(entriesTable)
    .where(
      and(
        eq(entriesTable.storeId, storeId),
        gte(entriesTable.date, startDate),
        lte(entriesTable.date, endDate)
      )
    );
  const previousEntries = await db.select({ invest: entriesTable.invest, profit: entriesTable.profit })
    .from(entriesTable).where(and(eq(entriesTable.storeId, storeId), lt(entriesTable.date, startDate)));
  const balancePeriod = calculateBalancePeriod(Number(store!.openingBalance), previousEntries, entries);
  const openingBalance = balancePeriod.openingBalance;

  // Group by month
  const monthMap: Record<number, { invest: number; revenue: number; profit: number; total: number; byCash: number; byUpi: number; byBank: number; entryCount: number }> = {};
  for (const e of entries) {
    const m = parseInt(e.date.split("-")[1], 10);
    const mo = monthMap[m] ?? { invest: 0, revenue: 0, profit: 0, total: 0, byCash: 0, byUpi: 0, byBank: 0, entryCount: 0 };
    const invest = Number(e.invest);
    const revenue = Number(e.profit);
    const profit = revenue - invest;
    const total = Number(e.total);
    mo.invest += invest;
    mo.revenue += revenue;
    mo.profit += profit;
    mo.total += total;
    if (e.paymentMethod === "Cash") mo.byCash += profit;
    else if (e.paymentMethod === "UPI") mo.byUpi += profit;
    else if (e.paymentMethod === "Bank") mo.byBank += profit;
    mo.entryCount += 1;
    monthMap[m] = mo;
  }

  const months = [];
  for (let m = 1; m <= 12; m++) {
    const stat = monthMap[m] ?? { invest: 0, revenue: 0, profit: 0, total: 0, byCash: 0, byUpi: 0, byBank: 0, entryCount: 0 };
    months.push({ month: m, year, ...stat });
  }

  let totalInvest = 0, totalRevenue = 0, totalProfit = 0, byCash = 0, byUpi = 0, byBank = 0, entryCount = 0;
  for (const mo of months) {
    totalInvest += mo.invest;
    totalRevenue += mo.revenue;
    totalProfit += mo.profit;
    byCash += mo.byCash;
    byUpi += mo.byUpi;
    byBank += mo.byBank;
    entryCount += mo.entryCount;
  }

  res.json({
    year,
    months,
    totals: {
      invest: totalInvest, revenue: totalRevenue, profit: totalProfit, net: totalProfit,
      openingBalance, closingBalance: balancePeriod.closingBalance,
      byCash, byUpi, byBank, entryCount,
    },
  });
});

export default router;
