export type ProfitChangeTone = "positive" | "negative" | "neutral";

export type ProfitTrendSummary = {
  currentMonthProfit: number;
  previousMonthProfit: number;
  changePercent: number | null;
  currentMonthEntryCount: number;
  previousMonthEntryCount: number;
};

export type ProfitChangeDisplay = {
  value: string;
  detail: string;
  tone: ProfitChangeTone;
};

function formatSignedRupees(value: number): string {
  const rounded = Math.round((value + Number.EPSILON) * 100) / 100;
  if (rounded === 0) return "₹0";
  const amount = Math.abs(rounded).toLocaleString("en-IN", { maximumFractionDigits: 2 });
  return rounded > 0 ? `+₹${amount}` : `−₹${amount}`;
}

function toneFor(value: number): ProfitChangeTone {
  return value > 0 ? "positive" : value < 0 ? "negative" : "neutral";
}

export function describeProfitChange(data?: ProfitTrendSummary | null): ProfitChangeDisplay {
  if (!data) return { value: "—", detail: "Monthly comparison is loading", tone: "neutral" };

  const current = data.currentMonthProfit;
  const previous = data.previousMonthProfit;
  const currentEntries = data.currentMonthEntryCount;
  const previousEntries = data.previousMonthEntryCount;
  const difference = current - previous;

  if (currentEntries === 0 && previousEntries === 0) {
    return { value: "—", detail: "No entries this month or last month", tone: "neutral" };
  }

  if (previous === 0) {
    if (current > 0) {
      return {
        value: formatSignedRupees(difference),
        detail: previousEntries === 0 ? "New activity this month" : "Change from last month; last month’s profit was ₹0",
        tone: "positive",
      };
    }
    if (current < 0) {
      return {
        value: formatSignedRupees(difference),
        detail: previousEntries === 0 ? "Net outflow this month" : "Change from last month’s zero profit",
        tone: "negative",
      };
    }
    return {
      value: "₹0",
      detail: currentEntries === 0 ? "No entries this month; last month’s profit was ₹0" : "No profit in either month",
      tone: "neutral",
    };
  }

  if (data.changePercent == null) {
    return {
      value: formatSignedRupees(difference),
      detail: currentEntries === 0 ? "No entries this month · rupee change from last month" : "Rupee change from last month",
      tone: toneFor(difference),
    };
  }

  return {
    value: `${data.changePercent > 0 ? "+" : ""}${data.changePercent.toFixed(1)}%`,
    detail: currentEntries === 0 ? "No entries this month" : "vs. last month’s profit",
    tone: toneFor(data.changePercent),
  };
}
