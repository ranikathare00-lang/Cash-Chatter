import { useEffect, useRef, useState } from "react";
import { Link, useLocation } from "wouter";
import { format, startOfMonth, endOfMonth } from "date-fns";
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis, PieChart, Pie, Cell } from "recharts";
import { ArrowRight, Search, Store, TrendingUp } from "lucide-react";
import { ReceiptScanMascot } from "@/components/receipt-scan-mascot";
import { describeProfitChange } from "@/lib/profit-change";
import {
  useGetMe, useGetPeriodReport, useGetProfitTrend, useGetStoreComparison, getGetMeQueryKey,
  getGetBusinessReportQueryKey, getGetBusinessPreferencesQueryKey, useGetBusinessPreferences, useGetBusinessReport,
} from "@workspace/api-client-react";
import { msg, useI18n } from "@/i18n";
import { useActiveStore } from "@/lib/active-store";

const colors = ["#27764d", "#c38340", "#344f77", "#a35b52", "#7e7291", "#659597"];
const panel = "border border-border bg-card p-5 sm:p-6";
const today = new Date();
const range = { startDate: format(startOfMonth(today), "yyyy-MM-dd"), endDate: format(endOfMonth(today), "yyyy-MM-dd") };

export default function Dashboard() {
  const { t, tn, money, monthYear } = useI18n();
  const [, navigate] = useLocation();
  const { activeStore } = useActiveStore();
  const [granularity, setGranularity] = useState<"day" | "week" | "month">("day");
  const [mascotShy, setMascotShy] = useState(false);
  const mascotShyTimerRef = useRef<number | null>(null);
  const me = useGetMe({ query: { retry: false, queryKey: getGetMeQueryKey() } });
  const businessPreferences = useGetBusinessPreferences({ query: { enabled: !!me.data, queryKey: getGetBusinessPreferencesQueryKey() } });
  const businessReportParams = {
    storeId: activeStore?.id ?? 0,
    startDate: range.startDate,
    endDate: range.endDate,
    currency: businessPreferences.data?.currency ?? "INR",
  };
  const businessBalanceReport = useGetBusinessReport(businessReportParams, {
    query: {
      enabled: !!me.data && !!activeStore && !!businessPreferences.data,
      queryKey: getGetBusinessReportQueryKey(businessReportParams),
    },
  });
  const receivable = (businessBalanceReport.data as unknown as { summary?: { receivable?: number } } | undefined)?.summary?.receivable;
  const comparison = useGetStoreComparison(range, { query: { enabled: !!me.data, queryKey: ["/dashboard/comparison", range] } });
  const report = useGetPeriodReport(range, { query: { enabled: !!me.data, queryKey: ["/dashboard/report", range] } });
  const trend = useGetProfitTrend({ granularity }, { query: { enabled: !!me.data, queryKey: ["/dashboard/trend", granularity] } });
  useEffect(() => { if (me.isError) navigate("/login"); }, [me.isError, navigate]);
  const loading = me.isLoading || comparison.isLoading || report.isLoading || trend.isLoading;
  const failed = comparison.isError || report.isError || trend.isError;
  const categoryData = (report.data?.categories ?? []).filter(item => item.revenue > 0);
  const paymentData = (report.data?.paymentModes ?? []).filter(item => item.revenue > 0);
  const changeDisplay = describeProfitChange(trend.data);
  const changeToneClass = changeDisplay.tone === "negative"
    ? "text-destructive"
    : changeDisplay.tone === "neutral" ? "text-muted-foreground" : "text-profit";

  useEffect(() => () => {
    if (mascotShyTimerRef.current !== null) window.clearTimeout(mascotShyTimerRef.current);
  }, []);

  const makeMascotShy = () => {
    setMascotShy(true);
    if (mascotShyTimerRef.current !== null) window.clearTimeout(mascotShyTimerRef.current);
    mascotShyTimerRef.current = window.setTimeout(() => {
      setMascotShy(false);
      mascotShyTimerRef.current = null;
    }, 1000);
  };

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-4 border-b border-border pb-6">
        <div>
          <Link href="/stores" data-testid="link-dashboard-active-business" className="mb-3 inline-flex max-w-full items-center gap-2 rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">
            <Store size={17} className="shrink-0 text-primary" aria-hidden="true" />
            <span className="text-xs font-semibold uppercase tracking-[0.12em] text-muted-foreground">{t("Active business")}</span>
            <span className="max-w-[60vw] truncate text-lg font-bold text-foreground sm:max-w-[420px] sm:text-xl">{activeStore?.name ?? t("Choose a business")}</span>
          </Link>
          <p className="mb-2 text-[11px] font-bold uppercase tracking-[0.16em] text-muted-foreground">{t("Your business at a glance")} · {monthYear(today)}</p>
          <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">{t("Overview")}</h1>
          <p className="mt-2 text-muted-foreground">{t("A clear read on every store, every day.")}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link href="/cashbook" data-testid="link-dashboard-cashbook" className="inline-flex min-h-12 items-center gap-2 border border-border bg-card px-4 py-3 text-sm font-semibold hover:bg-secondary">{t("Open Cash Book")} <ArrowRight size={16} /></Link>
        </div>
      </header>
      <section data-testid="section-dashboard-receipt-buddy" className="flex flex-col-reverse items-center justify-between gap-5 overflow-hidden border border-[#E9C54B] bg-[#FFF2B3] px-5 py-5 text-[#39290B] sm:flex-row sm:px-8 sm:py-7">
        <div className="max-w-xl">
          <p className="text-[11px] font-bold uppercase tracking-[0.16em] text-[#876000]">{t("Quick receipt entry")}</p>
          <h2 className="mt-2 text-2xl font-bold tracking-tight sm:text-3xl">{t("Meet your receipt buddy")}</h2>
          <p className="mt-2 max-w-lg text-sm leading-relaxed text-[#5E4B1D]">{t("Snap a bill, review the details it finds, and save the entry when it looks right.")}</p>
          <div className="mt-5 flex flex-wrap items-center gap-3">
            <Link href="/cashbook" data-testid="link-dashboard-scan-receipt" className="inline-flex items-center gap-2 bg-[#39290B] px-4 py-3 text-sm font-semibold text-white transition-colors hover:bg-[#59400D]">
              {t("Open receipt scanner")} <ArrowRight size={16} />
            </Link>
            <span className="text-xs text-[#6E5A28]">{t("Your scanned draft stays editable.")}</span>
          </div>
        </div>
        <div className="relative flex shrink-0 items-center justify-center">
          <div aria-hidden="true" className="absolute size-[142px] rounded-full bg-[#FFE47A] sm:size-[164px]" />
          <button
            type="button"
            onClick={makeMascotShy}
            aria-label={t("Tap the receipt buddy to watch it fold shyly")}
            title={t("Tap to see the shy fold")}
            className="relative z-10 rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#8B6200] focus-visible:ring-offset-4 focus-visible:ring-offset-[#FFF2B3]"
          >
            <ReceiptScanMascot size="hero" shy={mascotShy} />
          </button>
        </div>
      </section>
      <Link href="/entries" data-testid="link-dashboard-search" className="flex items-center gap-3 border border-border bg-card px-4 py-3.5 text-sm hover:bg-secondary"><Search size={18} /><span className="flex-1 text-muted-foreground">{t("Search entries by description, date, amount, category, payment method or store")}</span><span className="font-semibold">{t("Search")}</span></Link>
      {loading ? <div className="space-y-4" aria-label={t("Loading dashboard")}><div className="h-36 animate-pulse bg-secondary" /><div className="h-72 animate-pulse bg-secondary" /></div> : failed ? (
        <div className={panel} role="alert"><h2 className="font-semibold">{t("The overview could not load.")}</h2><p className="mt-1 text-sm text-muted-foreground">{t("Your entries are safe. Please try again.")}</p><button data-testid="button-retry-dashboard" className="mt-4 bg-primary px-4 py-2 text-primary-foreground" onClick={() => { comparison.refetch(); report.refetch(); trend.refetch(); }}>{t("Retry")}</button></div>
      ) : (
        <>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <div className="bg-primary p-6 text-primary-foreground sm:col-span-1"><p className="text-xs font-semibold uppercase tracking-widest opacity-70">{t("Profit · this month")}</p><p data-testid="text-dashboard-profit" className="numeric mt-6 text-3xl font-semibold tracking-tight">{money(report.data?.profit ?? 0)}</p><p className="mt-3 text-xs opacity-70">{tn(report.data?.entryCount ?? 0, "{count} entry recorded", "{count} entries recorded")}</p></div>
            <div className={`${panel} flex flex-col justify-between`}><p className="text-xs font-semibold uppercase tracking-widest text-muted-foreground">{t("Cost · this month")}</p><p className="numeric mt-6 text-2xl font-semibold text-invest">{money(report.data?.invest ?? 0)}</p><p className="mt-3 text-xs text-muted-foreground">{t("Across all stores")}</p></div>
            <div className={`${panel} flex flex-col justify-between`}><p className="text-xs font-semibold uppercase tracking-widest text-muted-foreground">{t("Closing balance")}</p><p className="numeric mt-6 text-2xl font-semibold text-net">{money(report.data?.closingBalance ?? 0)}</p></div>
            <div className={`${panel} flex flex-col justify-between`} data-testid="card-dashboard-customer-receivable"><p className="text-xs font-semibold uppercase tracking-widest text-muted-foreground">{t("Customer receivable")}</p><p className="numeric mt-6 text-2xl font-semibold text-amber-800">{businessBalanceReport.isLoading || businessPreferences.isLoading ? t("Loading...") : businessBalanceReport.isError || businessPreferences.isError ? "—" : money(receivable ?? 0)}</p><p className="mt-3 text-xs text-muted-foreground">{activeStore?.name ?? t("Choose a business")}</p></div>
          </div>
          <div className="grid gap-4 xl:grid-cols-[1.65fr_1fr]">
            <section className={panel}>
              <div className="mb-6 flex flex-wrap items-start justify-between gap-3"><div><p className="text-xs font-bold uppercase tracking-widest text-muted-foreground">{t("Performance")}</p><h2 className="mt-1 text-xl font-bold">{t("Profit over time")}</h2></div><div className="flex border border-border p-1" aria-label={t("Trend interval")}>{(["day","week","month"] as const).map(g => <button data-testid={`button-dashboard-${g}`} key={g} onClick={() => setGranularity(g)} className={`px-3 py-1.5 text-xs font-semibold capitalize ${granularity === g ? "bg-primary text-primary-foreground" : "hover:bg-secondary"}`}>{g === "day" ? t("Daily") : g === "week" ? t("Weekly") : t("Monthly")}</button>)}</div></div>
              {trend.data?.points.length ? <div className="h-[260px] w-full"><ResponsiveContainer width="100%" height="100%"><AreaChart data={trend.data.points}><defs><linearGradient id="profitShade" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#27764d" stopOpacity={0.18}/><stop offset="100%" stopColor="#27764d" stopOpacity={0}/></linearGradient></defs><CartesianGrid vertical={false} stroke="#e6e0d4"/><XAxis dataKey="period" tickLine={false} axisLine={false} fontSize={10} minTickGap={24}/><YAxis tickLine={false} axisLine={false} fontSize={10} width={55} tickFormatter={v => `₹${Math.round(v / 1000)}k`}/><Tooltip formatter={value => money(Number(value))} contentStyle={{ background: "#faf8f1", border: "1px solid #ddd6c9" }}/><Area type="monotone" dataKey="profit" name={t("Profit")} stroke="#27764d" strokeWidth={2.5} fill="url(#profitShade)" /></AreaChart></ResponsiveContainer></div> : <div className="flex h-[260px] items-center justify-center text-sm text-muted-foreground">{t("No profit activity for this interval yet.")}</div>}
            </section>
            <section className={`${panel} flex flex-col justify-between`}><div><p className="text-xs font-bold uppercase tracking-widest text-muted-foreground">{t("Month on month")}</p><h2 className="mt-1 text-xl font-bold">{t("Profit comparison")}</h2></div><div className="my-7"><TrendingUp size={22} className="text-profit"/><p className={`numeric mt-3 text-4xl font-semibold ${changeToneClass}`}>{changeDisplay.value}</p><p className="mt-2 text-sm text-muted-foreground">{t(changeDisplay.detail)}</p></div><div className="grid grid-cols-2 border-t border-border pt-4 text-sm"><div><p className="text-muted-foreground">{t("This month")}</p><p className="numeric mt-1 font-semibold">{money(trend.data?.currentMonthProfit ?? 0)}</p></div><div><p className="text-muted-foreground">{t("Last month")}</p><p className="numeric mt-1 font-semibold">{money(trend.data?.previousMonthProfit ?? 0)}</p></div></div></section>
          </div>
          <div className="grid gap-4 lg:grid-cols-2">
            {([{ title: msg("Categories"), data: categoryData, label: (item: typeof categoryData[number]) => item.name }, { title: msg("Payment methods"), data: paymentData, label: (item: typeof paymentData[number]) => t(item.paymentMethod) }] as const).map(({ title, data, label }) => (
              <section className={panel} key={title}><p className="text-xs font-bold uppercase tracking-widest text-muted-foreground">{t("Income / money in · this month")}</p><h2 className="mt-1 text-xl font-bold">{t(title)}</h2>{data.length ? <div className="flex flex-col items-center gap-4 sm:flex-row"><div className="h-48 w-full sm:w-1/2"><ResponsiveContainer width="100%" height="100%"><PieChart><Pie data={data} dataKey="income" innerRadius={52} outerRadius={77} paddingAngle={2}>{data.map((_, i) => <Cell key={i} fill={colors[i % colors.length]}/>)}</Pie><Tooltip formatter={value => money(Number(value))}/></PieChart></ResponsiveContainer></div><div className="w-full flex-1 space-y-2">{data.map((item, i) => <div key={i} className="flex items-center justify-between gap-3 border-b border-border/60 py-1 text-sm"><span className="flex items-center gap-2"><span className="size-2.5" style={{ background: colors[i % colors.length] }}/>{label(item as never)}</span><span className="numeric font-medium">{money(item.revenue)}</span></div>)}</div></div> : <p className="py-16 text-center text-sm text-muted-foreground">{title === "Categories" ? t("No categories to show this month.") : t("No payment methods to show this month.")}</p>}</section>
            ))}
          </div>
          <section className={panel}><div className="mb-5 flex items-center justify-between"><div><p className="text-xs font-bold uppercase tracking-widest text-muted-foreground">{t("Across your locations")}</p><h2 className="mt-1 text-xl font-bold">{t("Store comparison")}</h2></div><Link href="/stores" data-testid="link-dashboard-stores" className="text-sm font-semibold underline underline-offset-4">{t("All stores")}</Link></div>{comparison.data?.length ? <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">{comparison.data.map(store => <div key={store.storeId} className="border border-border bg-background p-5"><h3 className="truncate font-semibold">{store.storeName}</h3><p className="mt-1 text-xs text-muted-foreground">{tn(store.entryCount, "{count} entry this month", "{count} entries this month")}</p><p className="numeric mt-5 text-2xl font-semibold text-profit">{money(store.profit)}</p><p className="mt-1 text-xs text-muted-foreground">{t("Profit · income less Cost")}</p><div className="mt-5 flex justify-between gap-3 border-t border-border pt-3 text-xs"><span>{t("Cost")} <b className="numeric ml-1 text-invest">{money(store.invest)}</b></span><span>{t("Closing balance")} <b className="numeric ml-1 text-net">{money(store.net)}</b></span></div></div>)}</div> : <p className="py-8 text-center text-sm text-muted-foreground">{t("No stores yet. Add a store to see its performance here.")}</p>}</section>
        </>
      )}
    </div>
  );
}