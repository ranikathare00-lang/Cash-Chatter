export type Currency = "INR" | "USD";
export type Row = Record<string, any>;
export const validDate = (date: string) => /^\d{4}-\d{2}-\d{2}$/.test(date) &&
  Number.isFinite(Date.parse(`${date}T00:00:00Z`)) && new Date(`${date}T00:00:00Z`).toISOString().slice(0, 10) === date;

/** Parse decimal text without floating point multiplication; reject excess precision. */
export function minor(value: unknown, precision = 2): number {
  const text = String(value);
  const match = /^(-?)(\d+)(?:\.(\d+))?$/.exec(text);
  if (!match || (match[3]?.length ?? 0) > precision) throw new Error("Use a valid amount with at most two decimal places.");
  const amount = BigInt(match[2]) * 10n ** BigInt(precision) + BigInt((match[3] ?? "").padEnd(precision, "0"));
  const signed = match[1] ? -amount : amount;
  if (signed > BigInt(Number.MAX_SAFE_INTEGER) || signed < BigInt(Number.MIN_SAFE_INTEGER)) throw new Error("Amount is too large.");
  return Number(signed);
}
export const money = (value: number) => Number((value / 100).toFixed(2));
const divideRound = (a: bigint, b: bigint) => Number((a + b / 2n) / b);

export function gstBreakdown(amount: number, applicable: boolean, rate: number | null | undefined, basis = "inclusive", interstate = false) {
  const input = minor(amount);
  if (input < 0) throw new Error("Amount cannot be negative.");
  if (applicable && (rate == null || !Number.isFinite(rate) || rate < 0 || rate > 100)) throw new Error("Enter the GST rate printed on the bill.");
  if (!applicable) return { taxableValue: money(input), gstAmount: 0, totalAmount: money(input), cgst: 0, sgst: 0, igst: 0 };
  const r = BigInt(minor(rate!, 3));
  const taxable = basis === "exclusive" ? input : divideRound(BigInt(input) * 100000n, 100000n + r);
  const tax = basis === "exclusive" ? divideRound(BigInt(taxable) * r, 100000n) : input - taxable;
  const total = taxable + tax;
  // An odd paisa cannot be split into identical two-decimal numbers. Assign the remainder to SGST.
  const cgst = interstate ? 0 : Math.floor(tax / 2);
  return { taxableValue: money(taxable), gstAmount: money(tax), totalAmount: money(total),
    cgst: money(cgst), sgst: interstate ? 0 : money(tax - cgst), igst: interstate ? money(tax) : 0 };
}

export function asBusinessEntry(row: Row, asOf = "9999-12-31"): Row {
  const b = row.business;
  if (!b) {
    const income = Number(row.profit), expense = Number(row.invest);
    return {
      id: row.id, storeId: row.storeId, description: row.description, date: row.date, amount: income || expense,
      type: income !== 0 ? "income" : "expense", currency: "INR", paymentMethod: row.paymentMethod,
      party: row.partyOverride ?? "", categoryId: row.categoryId, imageUrl: row.imageUrl, gstApplicable: false, gstRate: null,
      amountType: "inclusive", taxableValue: income || expense, gstAmount: 0, totalAmount: income || expense,
      amountPaid: income || expense, amountDue: 0, cgst: 0, sgst: 0, igst: 0, payments: [], dueAdjustments: [],
      requestId: `legacy-${row.id}`, needsReview: false, legacy: true, legacyIncome: income, legacyExpense: expense,
      voucherNumber: row.voucherNumber ?? "", initialPaid: income || expense,
    };
  }
  const payments = (b.payments ?? []).filter((p: Row) => p.date <= asOf);
  const dueAdjustments = (b.dueAdjustments ?? []).filter((item: Row) => item.date <= asOf);
  const paid = minor(b.initialPaid) + payments.reduce((sum: number, p: Row) => sum + minor(p.amount), 0);
  return { ...b, id: row.id, storeId: row.storeId, description: row.description, date: row.date,
    party: row.partyOverride ?? b.party ?? "", categoryId: row.categoryId, imageUrl: row.imageUrl, voucherNumber: row.voucherNumber ?? "",
    payments, dueAdjustments, amountPaid: money(paid),
    amountDue: money(minor(b.totalAmount) - paid + dueAdjustments.reduce((sum: number, item: Row) => sum + minor(item.amount), 0)),
    legacy: false };
}

export function buildBusinessReport(store: Row, records: Row[], startDate: string, endDate: string, currency: Currency, categoryNames: Map<number, string> = new Map()) {
  const all = records.map(r => asBusinessEntry(r, endDate)).filter(e => e.currency === currency && e.date <= endDate);
  const entries = all.filter(e => e.date >= startDate);
  const opening = currency === "INR" ? minor(store.openingBalance) : 0;
  const events: Row[] = [];
  const journal: Row[] = [];
  const addLine = (e: Row, date: string, account: string, accountType: string, debit: number, credit: number, voucherType: string, suffix = "", amountDue: number | null = null, includeZero = false, entryEditable = false, partyEditable = false) => {
    if (!debit && !credit && !includeZero) return;
    journal.push({ date, entryId: e.id, voucherNumber: e.voucherNumber + suffix, voucherType, account, accountType,
      party: e.party ?? "", description: e.description, debit: money(debit), credit: money(credit),
      amountDue: amountDue == null ? null : money(amountDue), entryEditable, partyEditable, paymentMethod: e.paymentMethod,
      gstRate: e.gstRate, taxableValue: e.taxableValue, cgst: e.cgst, sgst: e.sgst, igst: e.igst });
  };
  const cashEvent = (e: Row, date: string, amount: number, method: string, income: boolean, settlement = false, includeZero = false, dueAmount = e.amountDue, extra: Row = {}) => {
    if (!amount && !includeZero) return;
    events.push({ entryId: e.id, date, description: e.description, party: e.party ?? "", category: categoryNames.get(e.categoryId) ?? "",
      paymentMethod: method, moneyIn: income ? money(amount) : 0, moneyOut: income ? 0 : money(amount),
      amountDue: money(dueAmount), imageUrl: e.imageUrl, settlement, voucherNumber: e.voucherNumber, ...extra });
  };
  for (const e of all) {
    if (e.legacy) {
      const incoming = minor(e.legacyIncome), outgoing = minor(e.legacyExpense);
      cashEvent(e, e.date, incoming, e.paymentMethod, true);
      cashEvent(e, e.date, outgoing, e.paymentMethod, false);
      const account = e.paymentMethod === "Cash" ? "Cash" : "Bank/UPI";
      addLine(e, e.date, account, "asset", incoming, outgoing, incoming ? "Sales" : "Purchase", "", null, false, true, true);
      addLine(e, e.date, "Income", "income", 0, incoming, "Sales");
      addLine(e, e.date, "Expense", "expense", outgoing, 0, "Purchase");
      continue;
    }
    const income = e.type === "income";
    const amount = minor(e.totalAmount), taxable = minor(e.taxableValue), gst = minor(e.gstAmount), paid = minor(e.initialPaid);
    const account = e.paymentMethod === "Cash" ? "Cash" : "Bank/UPI";
    const partyAccount = `${income ? "Customer" : "Supplier"}: ${e.party || "Unspecified"}`;
    const voucherType = income ? "Sales" : "Purchase";
    const initialDue = amount - paid;
    addLine(e, e.date, income ? "Income" : "Expense", income ? "income" : "expense", income ? 0 : taxable, income ? taxable : 0, voucherType, "", null, false, true, true);
    addLine(e, e.date, income ? "Output GST" : "Input GST", income ? "liability" : "asset", income ? 0 : gst, income ? gst : 0, voucherType);
    addLine(e, e.date, account, "asset", income ? paid : 0, income ? 0 : paid, voucherType);
    addLine(e, e.date, partyAccount, income ? "customer" : "supplier", income ? initialDue : 0, income ? 0 : initialDue, voucherType, "", initialDue);
    cashEvent(e, e.date, paid, e.paymentMethod, income, false, paid === 0, initialDue);
    let runningDue = initialDue;
    const dueEvents = [
      ...e.payments.map((payment: Row, index: number) => ({ kind: "payment" as const, date: payment.date, index, payment })),
      ...e.dueAdjustments.map((adjustment: Row, index: number) => ({ kind: "adjustment" as const, date: adjustment.date, index, adjustment })),
    ].sort((a, b) => a.date.localeCompare(b.date) || (a.kind === b.kind ? a.index - b.index : a.kind === "payment" ? -1 : 1));
    for (const event of dueEvents) {
      if (event.kind === "payment") {
        const p = event.payment;
        const value = minor(p.amount);
        runningDue -= value;
        const paymentAccount = p.paymentMethod === "Cash" ? "Cash" : "Bank/UPI";
        cashEvent(e, p.date, value, p.paymentMethod, income, true, false, runningDue);
        addLine(e, p.date, paymentAccount, "asset", income ? value : 0, income ? 0 : value, income ? "Receipt" : "Payment", `-P${event.index + 1}`);
        addLine(e, p.date, partyAccount, income ? "customer" : "supplier", income ? 0 : value, income ? value : 0, income ? "Receipt" : "Payment", `-P${event.index + 1}`, runningDue);
      } else {
        const adjustment = event.adjustment;
        const value = minor(adjustment.amount);
        runningDue += value;
        const adjustmentVoucher = `-A${event.index + 1}`;
        events.push({
          entryId: e.id, date: adjustment.date, description: adjustment.reason, party: e.party ?? "",
          category: categoryNames.get(e.categoryId) ?? "", paymentMethod: "—", moneyIn: 0, moneyOut: 0,
          amountDue: money(runningDue), imageUrl: e.imageUrl, settlement: false, dueAdjustment: true,
          voucherNumber: e.voucherNumber + adjustmentVoucher,
        });
        const absoluteValue = Math.abs(value);
        if (income) {
          addLine(e, adjustment.date, partyAccount, "customer", value >= 0 ? absoluteValue : 0, value < 0 ? absoluteValue : 0, "Due adjustment", adjustmentVoucher, runningDue);
          addLine(e, adjustment.date, "Balance adjustments", "equity", value < 0 ? absoluteValue : 0, value >= 0 ? absoluteValue : 0, "Due adjustment", adjustmentVoucher);
        } else {
          addLine(e, adjustment.date, partyAccount, "supplier", value < 0 ? absoluteValue : 0, value >= 0 ? absoluteValue : 0, "Due adjustment", adjustmentVoucher, runningDue);
          addLine(e, adjustment.date, "Balance adjustments", "equity", value >= 0 ? absoluteValue : 0, value < 0 ? absoluteValue : 0, "Due adjustment", adjustmentVoucher);
        }
      }
    }
  }
  events.sort((a, b) => a.date.localeCompare(b.date) || a.entryId - b.entryId);
  let balance = opening, openingBalance = opening;
  const transactions = [];
  for (const e of events) {
    balance += minor(e.moneyIn) - minor(e.moneyOut);
    if (e.date < startDate) openingBalance = balance;
    else transactions.push({ ...e, balance: money(balance), balanceSide: balance >= 0 ? "DR" : "CR" });
  }
  const sum = (items: Row[], get: (row: Row) => number) => money(items.reduce((n, e) => n + minor(get(e)), 0));
  const income = sum(entries, e => e.legacy ? e.legacyIncome : e.type === "income" ? e.taxableValue : 0);
  const expense = sum(entries, e => e.legacy ? e.legacyExpense : e.type === "expense" ? e.taxableValue : 0);
  const outputGst = sum(entries, e => !e.legacy && e.type === "income" ? e.gstAmount : 0);
  const inputGst = sum(entries, e => !e.legacy && e.type === "expense" ? e.gstAmount : 0);
  const categories = new Map<number | null, Row>(), parties = new Map<string, Row>(), monthly = new Map<string, Row>(), rates = new Map<string, Row>();
  for (const e of all) {
    const partyKey = `${e.type}:${e.party || "Unspecified"}`;
    const party = parties.get(partyKey) ?? { party: e.party || "Unspecified", type: e.type === "income" ? "Customer" : "Supplier", billed: 0, paid: 0, amountDue: 0, receivable: 0, payable: 0, overdue: 0, balanceSide: e.type === "income" ? "DR" : "CR" };
    const partyField = e.type === "income" ? "receivable" : "payable";
    party.billed = money(minor(party.billed) + minor(e.totalAmount));
    party.paid = money(minor(party.paid) + minor(e.amountPaid));
    party[partyField] = money(minor(party[partyField]) + minor(e.amountDue));
    party.amountDue = money(minor(party.amountDue) + minor(e.amountDue));
    if (e.dueDate && e.dueDate < endDate) party.overdue = money(minor(party.overdue) + minor(e.amountDue));
    parties.set(partyKey, party);
    if (e.date < startDate) continue;
    const inc = minor(e.legacy ? e.legacyIncome : e.type === "income" ? e.taxableValue : 0);
    const exp = minor(e.legacy ? e.legacyExpense : e.type === "expense" ? e.taxableValue : 0);
    const category = categories.get(e.categoryId) ?? {
      categoryId: e.categoryId ?? null, category: categoryNames.get(e.categoryId) ?? "Uncategorized", expense: 0,
    };
    category.expense = money(minor(category.expense) + exp);
    categories.set(e.categoryId ?? null, category);
    const month = e.date.slice(0, 7), m = monthly.get(month) ?? { month, income: 0, expense: 0, profit: 0, outputGst: 0, inputGst: 0 };
    m.income = money(minor(m.income) + inc); m.expense = money(minor(m.expense) + exp); m.profit = money(minor(m.income) - minor(m.expense));
    m.outputGst = money(minor(m.outputGst) + (e.type === "income" ? minor(e.gstAmount) : 0));
    m.inputGst = money(minor(m.inputGst) + (e.type === "expense" ? minor(e.gstAmount) : 0));
    monthly.set(month, m);
    if (e.gstApplicable) {
      const itemBreakdown = Array.isArray(e.items) && e.items.length > 0 && e.items.some((item: Row) => Number(item.gstRate ?? 0) > 0);
      if (itemBreakdown) {
        for (const item of e.items as Row[]) {
          const rate = String(item.gstRate ?? 0);
          const r = rates.get(rate) ?? { rate: Number(item.gstRate ?? 0), taxableValue: 0, outputGst: 0, inputGst: 0, cgst: 0, sgst: 0, igst: 0 };
          for (const f of ["taxableValue", "cgst", "sgst", "igst"]) r[f] = money(minor(r[f]) + minor(item[f] ?? 0));
          const gstField = e.type === "income" ? "outputGst" : "inputGst";
          r[gstField] = money(minor(r[gstField]) + minor(item.gstAmount ?? 0));
          rates.set(rate, r);
        }
      } else {
        const rate = String(e.gstRate), r = rates.get(rate) ?? { rate: e.gstRate, taxableValue: 0, outputGst: 0, inputGst: 0, cgst: 0, sgst: 0, igst: 0 };
        for (const f of ["taxableValue", "cgst", "sgst", "igst"]) r[f] = money(minor(r[f]) + minor(e[f]));
        const f = e.type === "income" ? "outputGst" : "inputGst"; r[f] = money(minor(r[f]) + minor(e.gstAmount));
        rates.set(rate, r);
      }
    }
  }
  const cashBalance = opening + events.filter(e => e.paymentMethod === "Cash").reduce((n, e) => n + minor(e.moneyIn) - minor(e.moneyOut), 0);
  const bankBalance = events.filter(e => e.paymentMethod !== "Cash").reduce((n, e) => n + minor(e.moneyIn) - minor(e.moneyOut), 0);
  const accountBalances = new Map<string, number>([["Cash", opening]]);
  const journalWithBalances = journal.sort((a, b) => a.date.localeCompare(b.date) || a.entryId - b.entryId).map((line): Row => {
    const supplier = line.accountType === "supplier", movement = minor(line.debit) - minor(line.credit);
    const current = (accountBalances.get(line.account) ?? 0) + movement;
    accountBalances.set(line.account, current);
    return { ...line, balance: money(Math.abs(current)), signedBalance: money(supplier ? -current : current), balanceSide: current >= 0 ? "DR" : "CR" };
  }).filter(line => line.date >= startDate);
  return {
    storeId: store.id, shopName: store.name, currency, startDate, endDate, generatedAt: new Date().toISOString(),
    summary: { income, expense, profit: money(minor(income) - minor(expense)), openingBalance: money(openingBalance),
      closingBalance: money(balance), balanceSide: balance >= 0 ? "DR" : "CR",
      moneyIn: sum(transactions, e => e.moneyIn), moneyOut: sum(transactions, e => e.moneyOut),
      cashBalance: money(cashBalance), bankBalance: money(bankBalance),
      receivable: sum([...parties.values()], e => e.receivable), payable: sum([...parties.values()], e => e.payable),
      outputGst, inputGst, estimatedGstPayable: money(minor(outputGst) - minor(inputGst)), hasGst: entries.some(e => e.gstApplicable) },
    entries, transactions, journal: journalWithBalances, categories: [...categories.values()],
    parties: [...parties.values()], monthly: [...monthly.values()], gstRates: [...rates.values()],
  };
}
