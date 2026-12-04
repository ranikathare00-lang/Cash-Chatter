export type CashEntry = {
  id: number;
  storeId: number;
  date: string;
  description: string;
  voucherNumber: string;
  paymentMethod: string;
  categoryName: string | null;
  invest: number;
  profit: number;
};

export type LedgerLine = {
  date: string;
  particulars: string;
  voucherNumber: string;
  account: string;
  debit: number;
  credit: number;
  balance: number;
};

export function financialYearRange(startYear: number): { startDate: string; endDate: string; label: string } {
  return {
    startDate: `${startYear}-04-01`,
    endDate: `${startYear + 1}-03-31`,
    label: `FY ${startYear}-${String(startYear + 1).slice(-2)}`,
  };
}

export function financialYearStartYear(date: string): number {
  const [year, month] = date.split("-").map(Number);
  return month >= 4 ? year : year - 1;
}

export function voucherNumber(year: number, sequence: number): string {
  return `VCH-${year}-${String(sequence).padStart(4, "0")}`;
}

export function maxVoucherSequence(year: number, voucherNumbers: Array<string | null | undefined>): number {
  return voucherNumbers.reduce((maximum, value) => {
    const match = value?.match(new RegExp(`^VCH-${year}-(\\d+)$`));
    return Math.max(maximum, match ? Number(match[1]) : 0);
  }, 0);
}

export function makeImportedAuditBaseline(entry: {
  description: string;
  invest: number | string;
  profit: number | string;
  total: number | string;
  paymentMethod: string;
  date: string;
  categoryId: number | null;
  taxPaid: number | string | null;
  imageUrl: string | null;
  voucherNumber: string;
}) {
  return {
    baseline: true,
    auditNote: "Imported baseline captured during voucher backfill",
    description: entry.description,
    invest: Number(entry.invest),
    profit: Number(entry.profit),
    total: Number(entry.total),
    paymentMethod: entry.paymentMethod,
    date: entry.date,
    categoryId: entry.categoryId,
    taxPaid: entry.taxPaid == null ? null : Number(entry.taxPaid),
    imageUrl: entry.imageUrl,
    voucherNumber: entry.voucherNumber,
  };
}

export function moneyCents(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round((value + Number.EPSILON) * 100);
}

export function centsMoney(value: number): number {
  return value / 100;
}

export function calculateCashFlowTotals(
  entries: ReadonlyArray<{ invest: number | string; profit: number | string; total?: number | string }>,
) {
  let investCents = 0;
  let revenueCents = 0;
  let legacyTotalCents = 0;
  for (const entry of entries) {
    const invest = moneyCents(Number(entry.invest));
    const revenue = moneyCents(Number(entry.profit));
    investCents += invest;
    revenueCents += revenue;
    legacyTotalCents += entry.total === undefined ? invest + revenue : moneyCents(Number(entry.total));
  }
  return {
    invest: centsMoney(investCents),
    revenue: centsMoney(revenueCents),
    // Entry `profit` is money received; this aggregate is net profit.
    profit: centsMoney(revenueCents - investCents),
    total: centsMoney(legacyTotalCents),
  };
}

export function calculateClosingBalance(openingBalance: number, revenue: number, invest: number): number {
  return centsMoney(moneyCents(openingBalance) + moneyCents(revenue) - moneyCents(invest));
}

export function calculateBalancePeriod(
  openingBalances: number | string | ReadonlyArray<number | string>,
  previousEntries: ReadonlyArray<{ invest: number | string; profit: number | string; total?: number | string }>,
  periodEntries: ReadonlyArray<{ invest: number | string; profit: number | string; total?: number | string }>,
) {
  const balances = typeof openingBalances === "number" || typeof openingBalances === "string"
    ? [openingBalances]
    : openingBalances;
  const baseOpeningCents = balances.reduce<number>((sum, value) => sum + moneyCents(Number(value)), 0);
  const previousTotals = calculateCashFlowTotals(previousEntries);
  const periodTotals = calculateCashFlowTotals(periodEntries);
  const openingBalance = centsMoney(
    baseOpeningCents + moneyCents(previousTotals.revenue) - moneyCents(previousTotals.invest),
  );

  return {
    previousTotals,
    periodTotals,
    openingBalance,
    closingBalance: calculateClosingBalance(openingBalance, periodTotals.revenue, periodTotals.invest),
  };
}

export function calculateProfitChangePercent(currentMonthProfit: number, previousMonthProfit: number): number | null {
  if (!Number.isFinite(currentMonthProfit) || !Number.isFinite(previousMonthProfit) || previousMonthProfit < 50) {
    return null;
  }
  const percent = ((currentMonthProfit - previousMonthProfit) / previousMonthProfit) * 100;
  return Number.isFinite(percent) ? Math.round((percent + Number.EPSILON) * 100) / 100 : null;
}

export function calculateProfitTrendSummary(
  entries: ReadonlyArray<{ date: string; invest: number | string; profit: number | string }>,
  currentMonthStart: string,
  previousMonthEnd: string,
) {
  let currentCents = 0;
  let previousCents = 0;
  let currentMonthEntryCount = 0;
  let previousMonthEntryCount = 0;

  for (const entry of entries) {
    const netCents = moneyCents(Number(entry.profit)) - moneyCents(Number(entry.invest));
    if (entry.date >= currentMonthStart) {
      currentCents += netCents;
      currentMonthEntryCount++;
    } else if (entry.date <= previousMonthEnd) {
      previousCents += netCents;
      previousMonthEntryCount++;
    }
  }

  const currentMonthProfit = centsMoney(currentCents);
  const previousMonthProfit = centsMoney(previousCents);
  return {
    currentMonthProfit,
    previousMonthProfit,
    changePercent: calculateProfitChangePercent(currentMonthProfit, previousMonthProfit),
    currentMonthEntryCount,
    previousMonthEntryCount,
  };
}

export function calculateGst(amount: number, ratePercent: number): number {
  return centsMoney(moneyCents(amount * ratePercent / 100));
}

export function indiaLocalDateRangeUtc(startDate: string, endDate: string): { start: Date; endExclusive: Date } {
  const offsetMilliseconds = 5.5 * 60 * 60 * 1000;
  const midnightUtc = (date: string) => {
    const [year, month, day] = date.split("-").map(Number);
    return Date.UTC(year, month - 1, day);
  };
  return {
    start: new Date(midnightUtc(startDate) - offsetMilliseconds),
    endExclusive: new Date(midnightUtc(endDate) + 24 * 60 * 60 * 1000 - offsetMilliseconds),
  };
}

export function buildLedgerLines(entries: CashEntry[], openingBalance: number): LedgerLine[] {
  let balance = moneyCents(openingBalance);
  const lines: LedgerLine[] = [];
  const ordered = [...entries].sort((a, b) =>
    a.date.localeCompare(b.date) || a.storeId - b.storeId || a.id - b.id);

  for (const entry of ordered) {
    const account = entry.paymentMethod === "Cash" ? "Cash" : entry.paymentMethod === "UPI" ? "UPI" : "Bank";
    const expense = entry.categoryName ? `Expense - ${entry.categoryName}` : "Expense - Other";
    if (entry.invest !== 0) {
      const investAbs = Math.abs(entry.invest);
      balance -= moneyCents(entry.invest);
      const expenseIsDebit = entry.invest > 0;
      lines.push({
        date: entry.date, particulars: entry.description, voucherNumber: entry.voucherNumber,
        account: expense, debit: expenseIsDebit ? investAbs : 0, credit: expenseIsDebit ? 0 : investAbs,
        balance: centsMoney(balance),
      }, {
        date: entry.date, particulars: entry.description, voucherNumber: entry.voucherNumber,
        account, debit: expenseIsDebit ? 0 : investAbs, credit: expenseIsDebit ? investAbs : 0,
        balance: centsMoney(balance),
      });
    }
    if (entry.profit !== 0) {
      const profitAbs = Math.abs(entry.profit);
      balance += moneyCents(entry.profit);
      const incomeIsCredit = entry.profit > 0;
      lines.push({
        date: entry.date, particulars: entry.description, voucherNumber: entry.voucherNumber,
        account, debit: incomeIsCredit ? profitAbs : 0, credit: incomeIsCredit ? 0 : profitAbs,
        balance: centsMoney(balance),
      }, {
        date: entry.date, particulars: entry.description, voucherNumber: entry.voucherNumber,
        account: "Profit / Sales", debit: incomeIsCredit ? 0 : profitAbs, credit: incomeIsCredit ? profitAbs : 0,
        balance: centsMoney(balance),
      });
    }
  }
  return lines;
}
