import { useEffect, useState } from "react";
import { useLocation } from "wouter";
import { format, startOfMonth, endOfMonth, parseISO } from "date-fns";
import { BarChart, Bar, LineChart, Line, PieChart, Pie, Cell, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer } from "recharts";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { describeProfitChange } from "@/lib/profit-change";
import {
  useGetMe, useListStores, useGetMonthlyAnalytics, useGetYearlyAnalytics,
  useGetProfitTrend, useGetStoreComparison, useGetPeriodReport, useListEntries,
  getGetMeQueryKey, getGetMonthlyAnalyticsQueryKey, getGetYearlyAnalyticsQueryKey,
  getGetProfitTrendQueryKey, getGetStoreComparisonQueryKey,
  getGetPeriodReportQueryKey, getListEntriesQueryKey,
} from "@workspace/api-client-react";
import { msg, useI18n } from "@/i18n";
import { getSelectedStoreId, setSelectedStoreId } from "@/lib/active-store";

const panel = "border border-border bg-card p-5 sm:p-6";
const GREEN = "#27764d", AMBER = "#bd7a36", NAVY = "#344f77";
const PIE = [GREEN, AMBER, NAVY];
const tooltipStyle = { background: "#faf8f1", border: "1px solid #ddd6c9", fontSize: 12 };

export default function Analytics() {
  const { t, tn, money, monthYear, monthShort } = useI18n();
  const [, navigate] = useLocation();
  const today = new Date();
  const [storeId, setStoreId] = useState<number | null>(() => getSelectedStoreId());
  const [view, setView] = useState<"monthly" | "yearly" | "financial-year">("monthly");
  const [year, setYear] = useState(today.getFullYear());
  const [month, setMonth] = useState(today.getMonth() + 1);
  const [financialYearStart, setFinancialYearStart] = useState(
    today.getMonth() >= 3 ? today.getFullYear() : today.getFullYear() - 1,
  );
  const [granularity, setGranularity] = useState<"day" | "week" | "month">("day");
  const me = useGetMe({ query: { retry: false, queryKey: getGetMeQueryKey() } });
  const stores = useListStores({ query: { enabled: !!me.data, queryKey: ["/analytics/stores"] } });
  useEffect(() => { if (me.isError) navigate("/login"); }, [me.isError, navigate]);
  useEffect(() => {
    if (!stores.data?.length) return;
    if (!stores.data.some(s => s.id === storeId)) { setStoreId(stores.data[0].id); setSelectedStoreId(stores.data[0].id); }
  }, [stores.data, storeId]);
  const monthlyParams = { storeId: storeId ?? 0, year, month };
  const yearlyParams = { storeId: storeId ?? 0, year };
  const monthly = useGetMonthlyAnalytics(monthlyParams, { query: { enabled: !!storeId && view === "monthly", queryKey: getGetMonthlyAnalyticsQueryKey(monthlyParams) } });
  const yearly = useGetYearlyAnalytics(yearlyParams, { query: { enabled: !!storeId && view === "yearly", queryKey: getGetYearlyAnalyticsQueryKey(yearlyParams) } });
  const selectedMonthStart = format(startOfMonth(new Date(year, month - 1, 1)), "yyyy-MM-dd");
  const selectedMonthEnd = format(endOfMonth(new Date(year, month - 1, 1)), "yyyy-MM-dd");
  const financialYearStartDate = `${financialYearStart}-04-01`;
  const financialYearEndDate = `${financialYearStart + 1}-03-31`;
  const financialYearParams = { storeId: storeId ?? undefined, startDate: financialYearStartDate, endDate: financialYearEndDate };
  const financialYearReport = useGetPeriodReport(financialYearParams, {
    query: { enabled: !!storeId && view === "financial-year", queryKey: getGetPeriodReportQueryKey(financialYearParams) },
  });
  const financialYearEntries = useListEntries(
    { ...financialYearParams, sortBy: "date", sortOrder: "asc" },
    { query: { enabled: !!storeId && view === "financial-year", queryKey: getListEntriesQueryKey({ ...financialYearParams, sortBy: "date", sortOrder: "asc" }) } },
  );
  const startDate = view === "monthly" ? selectedMonthStart : view === "yearly" ? `${year}-01-01` : financialYearStartDate;
  const endDate = view === "monthly" ? selectedMonthEnd : view === "yearly" ? `${year}-12-31` : financialYearEndDate;
  const trendParams = { granularity, storeId: storeId ?? undefined, startDate, endDate };
  const trend = useGetProfitTrend(trendParams, { query: { enabled: !!storeId, queryKey: getGetProfitTrendQueryKey(trendParams) } });
  const compareParams = { startDate: selectedMonthStart, endDate: selectedMonthEnd };
  const comparison = useGetStoreComparison(compareParams, { query: { enabled: !!me.data, queryKey: getGetStoreComparisonQueryKey(compareParams) } });
  const active = view === "monthly" ? monthly : yearly;
  const totals = view === "financial-year" && financialYearReport.data
    ? {
      invest: financialYearReport.data.invest, revenue: financialYearReport.data.revenue,
      profit: financialYearReport.data.profit, net: financialYearReport.data.profit,
      openingBalance: financialYearReport.data.openingBalance,
      closingBalance: financialYearReport.data.closingBalance,
      entryCount: financialYearReport.data.entryCount,
    }
    : active.data?.totals;
  const loading = me.isLoading || stores.isLoading || active.isLoading || trend.isLoading || comparison.isLoading ||
    (view === "financial-year" && (financialYearReport.isLoading || financialYearEntries.isLoading));
  const failed = stores.isError || active.isError || trend.isError || comparison.isError ||
    (view === "financial-year" && (financialYearReport.isError || financialYearEntries.isError));
  const payment = view === "monthly" && monthly.data
    ? [
      { name: "Cash", value: monthly.data.totals.byCash },
      { name: "UPI", value: monthly.data.totals.byUpi },
      { name: "Bank", value: monthly.data.totals.byBank },
    ].filter(item => item.value > 0)
    : view === "financial-year"
      ? (financialYearReport.data?.paymentModes ?? []).map(item => ({ name: item.paymentMethod, value: item.total }))
      : [];
  const months = view === "financial-year"
    ? Object.values((financialYearEntries.data ?? []).reduce<Record<string, { year: number; month: number; label: string; invest: number; profit: number; total: number; entryCount: number }>>((groups, entry) => {
      const key = entry.date.slice(0, 7);
      const monthStart = parseISO(`${key}-01`);
      const group = groups[key] ?? {
        year: monthStart.getFullYear(), month: monthStart.getMonth() + 1,
        label: monthShort(monthStart), invest: 0, profit: 0, total: 0, entryCount: 0,
      };
      group.invest += entry.invest;
      group.profit += entry.profit;
      group.total += entry.total;
      group.entryCount += 1;
      groups[key] = group;
      return groups;
    }, {}))
    : (yearly.data?.months ?? []).map(item => ({
      ...item, label: monthShort(new Date(item.year, item.month - 1, 1)),
    }));
  function move(offset: number) {
    if (view === "yearly") setYear(y => y + offset);
    else if (view === "financial-year") setFinancialYearStart(value => value + offset);
    else { const next = new Date(year, month - 1 + offset, 1); setYear(next.getFullYear()); setMonth(next.getMonth() + 1); }
  }
  return <div className="space-y-6">
    <header className="flex flex-wrap items-end justify-between gap-4 border-b border-border pb-6"><div><p className="mb-2 text-[11px] font-bold uppercase tracking-[0.16em] text-muted-foreground">{t("Patterns behind the numbers")}</p><h1 className="text-3xl font-bold tracking-tight sm:text-4xl">{t("Analytics")}</h1><p className="mt-2 text-sm text-muted-foreground">{t("Follow your profit and understand what changed.")}</p></div><label className="text-xs font-semibold text-muted-foreground">{t("Store").toUpperCase()}<select data-testid="select-analytics-store" value={storeId ?? ""} onChange={e => { const id = Number(e.target.value); setStoreId(id); setSelectedStoreId(id); }} className="mt-2 block min-w-44 border border-border bg-card px-3 py-2.5 text-sm text-foreground">{stores.data?.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label></header>
    <div className="flex flex-wrap items-center justify-between gap-3"><div className="flex border border-border bg-card p-1">{(["monthly","yearly","financial-year"] as const).map(option => <button data-testid={`button-analytics-${option}`} key={option} onClick={() => setView(option)} className={`px-4 py-2 text-sm font-semibold capitalize ${view === option ? "bg-primary text-primary-foreground" : "hover:bg-secondary"}`}>{option === "financial-year" ? t("Financial year") : option === "monthly" ? t("Monthly") : t("Yearly")}</button>)}</div><div className="flex items-center gap-3"><button data-testid="button-analytics-previous" aria-label={t("Previous period")} onClick={() => move(-1)} className="border border-border bg-card p-2 hover:bg-secondary"><ChevronLeft size={17}/></button><span className="min-w-[100px] text-center text-sm font-semibold">{view === "monthly" ? monthYear(new Date(year, month - 1, 1)) : view === "yearly" ? String(year) : t("FY {start}–{end}", { start: financialYearStart, end: String(financialYearStart + 1).slice(-2) })}</span><button data-testid="button-analytics-next" aria-label={t("Next period")} onClick={() => move(1)} className="border border-border bg-card p-2 hover:bg-secondary"><ChevronRight size={17}/></button></div></div>
    {loading ? <div aria-label={t("Loading analytics")} className="space-y-4"><div className="h-32 animate-pulse bg-secondary"/><div className="h-72 animate-pulse bg-secondary"/></div> : failed ? <div role="alert" className={panel}><h2 className="font-semibold">{t("Analytics could not load")}</h2><p className="mt-1 text-sm text-muted-foreground">{t("Please retry the request.")}</p><button data-testid="button-retry-analytics" onClick={() => { stores.refetch(); monthly.refetch(); yearly.refetch(); financialYearReport.refetch(); financialYearEntries.refetch(); trend.refetch(); comparison.refetch(); }} className="mt-4 bg-primary px-4 py-2 text-sm text-primary-foreground">{t("Retry")}</button></div> : !stores.data?.length ? <div className={`${panel} py-16 text-center`}><h2 className="font-semibold">{t("No stores yet")}</h2><p className="mt-2 text-sm text-muted-foreground">{t("Create a store to start tracking its performance.")}</p></div> : <>
     <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">{[{ label: msg("Cost / expenses"), value: totals?.invest ?? 0, color: "text-invest" }, { label: msg("Income / money in"), value: totals?.revenue ?? 0, color: "text-profit" }, { label: msg("Profit"), value: totals?.profit ?? 0, color: (totals?.profit ?? 0) < 0 ? "text-destructive" : "text-profit" }, { label: msg("Closing balance"), value: totals?.closingBalance ?? 0, color: "text-net" }].map(card => <div key={card.label} className={panel}><p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">{t(card.label)}</p><p className={`numeric mt-5 text-xl font-semibold sm:text-2xl ${card.color}`}>{money(card.value)}</p></div>)}<div className="bg-primary p-5 text-primary-foreground sm:p-6"><p className="text-xs font-semibold uppercase tracking-wider opacity-70">{t("Entries")}</p><p className="numeric mt-5 text-2xl font-semibold">{totals?.entryCount ?? 0}</p></div></div>
      <p className={`${panel} text-xs leading-relaxed text-muted-foreground`}>{t("Income / money in")} = {t("Money received")}; {t("Cost / expenses")} = {t("Money paid out")}; {t("Profit")} = {t("Income")} − {t("Cost")}.</p>
      <div className="grid gap-4 xl:grid-cols-[1.6fr_1fr]"><section className={panel}><div className="mb-6 flex flex-wrap items-start justify-between gap-3"><div><p className="text-xs font-bold uppercase tracking-widest text-muted-foreground">{t("Profit")}</p><h2 className="mt-1 text-xl font-bold">{t("Trend over time")}</h2></div><div className="flex border border-border p-1">{(["day","week","month"] as const).map(option => <button data-testid={`button-trend-${option}`} key={option} onClick={() => setGranularity(option)} className={`px-3 py-1.5 text-xs font-semibold capitalize ${granularity === option ? "bg-primary text-primary-foreground" : "hover:bg-secondary"}`}>{option === "day" ? t("Daily") : option === "week" ? t("Weekly") : t("Monthly")}</button>)}</div></div>{trend.data?.points.length ? <div className="h-64"><ResponsiveContainer width="100%" height="100%"><LineChart data={trend.data.points}><CartesianGrid vertical={false} stroke="#e6e0d4"/><XAxis dataKey="period" tickLine={false} axisLine={false} fontSize={10} minTickGap={24}/><YAxis tickLine={false} axisLine={false} fontSize={10} width={55} tickFormatter={v => `₹${Math.round(v / 1000)}k`}/><Tooltip formatter={v => money(Number(v))} contentStyle={tooltipStyle}/><Line dataKey="profit" name={t("Profit")} stroke={GREEN} strokeWidth={2.5} dot={false} type="monotone"/></LineChart></ResponsiveContainer></div> : <p className="flex h-64 items-center justify-center text-sm text-muted-foreground">{t("No profit activity in this period.")}</p>}</section><section className={`${panel} flex flex-col justify-between`}><div><p className="text-xs font-bold uppercase tracking-widest text-muted-foreground">{t("Month on month")}</p><h2 className="mt-1 text-xl font-bold">{t("Profit comparison")}</h2></div><div className="my-6"><p className={`numeric text-4xl font-semibold ${describeProfitChange(trend.data).tone === "negative" ? "text-destructive" : describeProfitChange(trend.data).tone === "neutral" ? "text-muted-foreground" : "text-profit"}`}>{describeProfitChange(trend.data).value}</p><p className="mt-2 text-sm text-muted-foreground">{t(describeProfitChange(trend.data).detail)}</p></div><div className="grid grid-cols-2 border-t border-border pt-4 text-sm"><div><p className="text-muted-foreground">{t("This month")}</p><p className="numeric mt-1 font-semibold">{money(trend.data?.currentMonthProfit ?? 0)}</p></div><div><p className="text-muted-foreground">{t("Last month")}</p><p className="numeric mt-1 font-semibold">{money(trend.data?.previousMonthProfit ?? 0)}</p></div></div></section></div>
      {view === "monthly" ? <div className="grid gap-4 lg:grid-cols-2"><section className={panel}><h2 className="mb-5 text-lg font-bold">{t("Daily cost & profit")}</h2>{monthly.data?.days.length ? <div className="h-60"><ResponsiveContainer width="100%" height="100%"><BarChart data={monthly.data.days}><XAxis dataKey="date" tickFormatter={v => v.slice(-2)} tickLine={false} axisLine={false} fontSize={10} minTickGap={12}/><YAxis tickLine={false} axisLine={false} fontSize={10} width={55} tickFormatter={v => `₹${Math.round(v / 1000)}k`}/><Tooltip formatter={v => money(Number(v))} contentStyle={tooltipStyle}/><Bar dataKey="cost" name={t("Cost / expenses")} fill={AMBER}/><Bar dataKey="profit" name={t("Profit")} fill={GREEN}/></BarChart></ResponsiveContainer></div> : <p className="py-24 text-center text-sm text-muted-foreground">{t("No daily data this month.")}</p>}</section><section className={panel}><h2 className="mb-5 text-lg font-bold">{t("Payment breakdown")}</h2>{payment.length ? <div className="flex flex-col items-center gap-4 sm:flex-row"><div className="h-56 w-full sm:w-1/2"><ResponsiveContainer width="100%" height="100%"><PieChart><Pie data={payment.map(p => ({ ...p, name: t(p.name) }))} dataKey="value" innerRadius={55} outerRadius={83} paddingAngle={2}>{payment.map((_, i) => <Cell key={i} fill={PIE[i % PIE.length]}/>)}</Pie><Tooltip formatter={v => money(Number(v))}/></PieChart></ResponsiveContainer></div><div className="w-full flex-1 space-y-3">{payment.map((p, i) => <div key={p.name} className="flex justify-between border-b border-border pb-2 text-sm"><span><span className="mr-2 inline-block size-2" style={{ background: PIE[i % PIE.length] }}/>{t(p.name)}</span><span className="numeric font-semibold">{money(p.value)}</span></div>)}</div></div> : <p className="py-24 text-center text-sm text-muted-foreground">{t("No payment data this month.")}</p>}</section></div> : <section className={panel}><h2 className="mb-5 text-lg font-bold">{view === "financial-year" ? t("Month by month · financial year") : t("Month by month")}</h2>{months.length ? <><div className="h-64"><ResponsiveContainer width="100%" height="100%"><BarChart data={months}><CartesianGrid vertical={false} stroke="#e6e0d4"/><XAxis dataKey="label" tickLine={false} axisLine={false} fontSize={10}/><YAxis tickLine={false} axisLine={false} fontSize={10} width={55} tickFormatter={v => `₹${Math.round(v / 1000)}k`}/><Tooltip formatter={v => money(Number(v))} contentStyle={tooltipStyle}/><Bar dataKey="cost" name={t("Cost / expenses")} fill={AMBER}/><Bar dataKey="profit" name={t("Profit")} fill={GREEN}/></BarChart></ResponsiveContainer></div><div className="mt-5 overflow-x-auto"><table className="w-full min-w-[500px] text-left text-sm"><thead><tr className="border-b border-border text-xs uppercase tracking-wider text-muted-foreground"><th className="py-3">{t("Month")}</th><th className="py-3 text-right">{t("Cost / expenses")}</th><th className="py-3 text-right">{t("Profit")}</th><th className="py-3 text-right">{t("Legacy total")}</th><th className="py-3 text-right">{t("Entries")}</th></tr></thead><tbody>{months.map(m => <tr key={`${m.year}-${m.month}`} className="cursor-pointer border-b border-border/70 hover:bg-secondary" onClick={() => { setYear(m.year); setMonth(m.month); setView("monthly"); }}><td className="py-3 font-semibold">{monthYear(new Date(m.year, m.month - 1, 1))}</td><td className="numeric py-3 text-right text-invest">{money(m.invest)}</td><td className="numeric py-3 text-right text-profit">{money(m.profit)}</td><td className="numeric py-3 text-right text-net">{money(m.total)}</td><td className="numeric py-3 text-right">{m.entryCount}</td></tr>)}</tbody></table></div></> : <p className="py-24 text-center text-sm text-muted-foreground">{t("No monthly data in this period.")}</p>}</section>}
      <section className={panel}><div className="mb-5"><p className="text-xs font-bold uppercase tracking-widest text-muted-foreground">{t("All locations")} · {monthYear(new Date(year, month - 1, 1))}</p><h2 className="mt-1 text-xl font-bold">{t("Store comparison")}</h2></div>{comparison.data?.length ? <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">{comparison.data.map(s => <div key={s.storeId} className="border border-border bg-background p-4"><p className="font-semibold">{s.storeName}</p><p className="mt-1 text-xs text-muted-foreground">{tn(s.entryCount, "{count} entry", "{count} entries")}</p><p className="numeric mt-4 text-xl font-semibold text-profit">{money(s.profit)}</p><p className="mt-1 text-xs text-muted-foreground">{t("Profit · income less Cost")}</p><div className="mt-4 grid grid-cols-2 gap-2 border-t border-border pt-3 text-xs"><span>{t("Cost / expenses")} <span className="numeric text-invest">{money(s.invest)}</span></span><span>{t("Income / money in")} <span className="numeric text-profit">{money(s.revenue)}</span></span><span>{t("Opening balance")} <span className="numeric">{money(s.openingBalance)}</span></span><span>{t("Closing balance")} <span className="numeric text-net">{money(s.net)}</span></span></div></div>)}</div> : <p className="py-10 text-center text-sm text-muted-foreground">{t("No store results in this month.")}</p>}</section>
    </>}
  </div>;
}