import { useEffect, useState } from "react";
import { Link, useLocation } from "wouter";
import { ArrowLeft, Copy, Mail } from "lucide-react";
import { useGetMe, getGetMeQueryKey } from "@workspace/api-client-react";
import { Button } from "@/components/ui/button";
import { FeedbackForm, SUPPORT_EMAIL } from "@/components/support/FeedbackForm";
import { useI18n } from "@/i18n";


export default function Help() {
  const { t } = useI18n();
  const [, navigate] = useLocation();
  const { rich } = useI18n();
  const [copied, setCopied] = useState("");
  const link = (href: string, label: string) => <Link href={href} className="underline text-profit">{t(label)}</Link>;
  const faqs = [
    { id: "entry", q: t("How do I add an entry?"), a: rich("Open the {cash book}, choose the store and day, then select Add Entry and fill in the details.", { cashbook: link("/cashbook", "Cash Book") }) },
    { id: "invoice", q: t("How do I generate an invoice?"), a: rich("In the {cash book}, open the entry's menu and choose Generate Bill. The {invoices} screen opens with the entry prefilled; add the customer name and issue it. You can then export a PDF or print.", { cashbook: link("/cashbook", "Cash Book"), invoices: link("/invoices", "Invoices") }) },
    { id: "reports", q: t("How do I export reports?"), a: rich("Open {reports}, choose a store and a week, month or financial year, then use PDF or CSV once the preview has loaded.", { reports: link("/reports", "Reports") }) },
    { id: "contact", q: t("How do I contact support?"), a: t("Email {email} or use the feedback form on this page.", { email: SUPPORT_EMAIL }) },
  ];
  const me = useGetMe({ query: { retry: false, queryKey: getGetMeQueryKey() } });
  useEffect(() => { if (me.isError) navigate("/login"); }, [me.isError, navigate]);
  const copy = async () => {
    try { await navigator.clipboard.writeText(SUPPORT_EMAIL); setCopied(t("Email copied.")); } catch { setCopied(t("Could not copy. Select the address manually.")); }
  };
  if (me.isLoading) return <div className="min-h-[100dvh] max-w-5xl mx-auto p-6 space-y-5"><div className="h-10 w-48 bg-secondary animate-pulse"/><div className="h-48 bg-secondary animate-pulse"/></div>;
  if (!me.data) return null;
  return <main className="min-h-[100dvh] bg-background px-4 py-8 sm:px-8 sm:py-12"><div className="mx-auto max-w-5xl">
    <button data-testid="button-back-cashbook" onClick={() => navigate("/cashbook")} className="inline-flex gap-2 items-center font-sans text-xs text-muted-foreground hover:text-foreground mb-9"><ArrowLeft size={15}/> {t("Cash Book").toUpperCase()}</button>
    <header className="border-b border-border pb-7 mb-7"><p className="font-sans text-[11px] uppercase tracking-[.22em] text-profit mb-3">{t("Support / feedback")}</p><h1 className="text-4xl sm:text-5xl font-semibold tracking-tight">{t("Help")}<span className="text-profit">.</span></h1>
      <p className="mt-3" data-testid="text-support-contact">{t("Question or feedback? Reach us at")} <a data-testid="link-support-email" className="underline text-profit" href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a></p>
      <div className="mt-3 flex items-center gap-3"><Button data-testid="button-copy-email" variant="outline" size="sm" onClick={copy} className="gap-2"><Copy size={14}/>{t("Copy email")}</Button>{copied && <span role="status" className="text-xs text-muted-foreground">{copied}</span>}</div></header>
    <div className="grid lg:grid-cols-2 gap-5 items-start">
      <section className="bg-card border border-border p-5 sm:p-7"><h2 className="text-xl font-semibold mb-4">{t("Quick answers")}</h2>
        <div className="divide-y divide-border">{faqs.map(f => <details key={f.id} data-testid={`faq-${f.id}`} className="py-3 group"><summary className="cursor-pointer font-medium">{f.q}</summary><p className="text-sm text-muted-foreground mt-2 leading-relaxed">{f.a}</p></details>)}</div></section>
      <section className="bg-card border border-border p-5 sm:p-7"><div className="flex gap-3 items-center mb-2"><Mail size={19} className="text-profit"/><h2 className="text-xl font-semibold">{t("Send feedback")}</h2></div><p className="text-sm text-muted-foreground mb-5">{t("Tell us how it's going.")}</p><FeedbackForm/></section>
    </div></div></main>;
}
