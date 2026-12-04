export type DemoEntry = {
  id: number;
  description: string;
  type: "income" | "expense";
  amount: number;
  amountDue: number;
  party: string;
  paymentMethod: "Cash" | "UPI" | "Bank" | "Credit";
  date: string;
};

export type DemoTotals = {
  income: number;
  cost: number;
  profit: number;
  receivable: number;
  payable: number;
  closing: number;
};

export function createDemoEntries(date: string): DemoEntry[] {
  return [
    { id: 1, description: "Morning sales", type: "income", amount: 2450, amountDue: 0, party: "Walk-in customers", paymentMethod: "Cash", date },
    { id: 2, description: "UPI sales", type: "income", amount: 1680, amountDue: 0, party: "Walk-in customers", paymentMethod: "UPI", date },
    { id: 3, description: "Vegetable stock", type: "expense", amount: 920, amountDue: 0, party: "City Produce", paymentMethod: "UPI", date },
    { id: 4, description: "Customer credit sale", type: "income", amount: 750, amountDue: 750, party: "Regular Customer", paymentMethod: "Credit", date },
  ];
}

export function parseDemoEntries(serialized: string | null, date: string): DemoEntry[] {
  if (serialized) {
    try {
      const stored: unknown = JSON.parse(serialized);
      if (Array.isArray(stored) && stored.every(item =>
        item && typeof item === "object" &&
        Number.isSafeInteger(item.id) &&
        typeof item.description === "string" &&
        (item.type === "income" || item.type === "expense") &&
        typeof item.amount === "number" && Number.isFinite(item.amount) && item.amount > 0 &&
        typeof item.amountDue === "number" && Number.isFinite(item.amountDue) && item.amountDue >= 0 && item.amountDue <= item.amount &&
        typeof item.party === "string" &&
        ["Cash", "UPI", "Bank", "Credit"].includes(item.paymentMethod) &&
        typeof item.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(item.date)
      )) return stored as DemoEntry[];
    } catch { /* Restore a clean sample if the local demo data is malformed. */ }
  }
  return createDemoEntries(date);
}

export function calculateDemoTotals(entries: DemoEntry[], openingBalance = 5000): DemoTotals {
  const incomeEntries = entries.filter(entry => entry.type === "income");
  const expenseEntries = entries.filter(entry => entry.type === "expense");
  const income = incomeEntries.reduce((sum, entry) => sum + entry.amount, 0);
  const cost = expenseEntries.reduce((sum, entry) => sum + entry.amount, 0);
  const receivable = incomeEntries.reduce((sum, entry) => sum + entry.amountDue, 0);
  const payable = expenseEntries.reduce((sum, entry) => sum + entry.amountDue, 0);
  const moneyIn = incomeEntries.reduce((sum, entry) => sum + entry.amount - entry.amountDue, 0);
  const moneyOut = expenseEntries.reduce((sum, entry) => sum + entry.amount - entry.amountDue, 0);
  return { income, cost, profit: income - cost, receivable, payable, closing: openingBalance + moneyIn - moneyOut };
}
