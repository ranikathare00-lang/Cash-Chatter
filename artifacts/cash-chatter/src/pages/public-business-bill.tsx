import { useEffect, useState } from "react";
import { useParams } from "wouter";
import QRCode from "qrcode";
import { getGetPublicBusinessBillQueryKey, useGetPublicBusinessBill } from "@workspace/api-client-react";
import { useI18n } from "@/i18n";

export default function PublicBusinessBill() {
  const { shareId } = useParams<{ shareId: string }>();
  const { t, lang, date: formatDate } = useI18n();
  const bill = useGetPublicBusinessBill(shareId ?? "", {
    query: { enabled: !!shareId, retry: false, queryKey: getGetPublicBusinessBillQueryKey(shareId ?? "") },
  });
  const [qrDataUrl, setQrDataUrl] = useState("");
  const data = bill.data;
  const money = (value: number) => new Intl.NumberFormat(lang === "en" ? "en-IN" : `${lang}-IN-u-nu-latn`, {
    style: "currency", currency: data?.currency ?? "INR", minimumFractionDigits: 2, maximumFractionDigits: 2,
  }).format(value);

  useEffect(() => {
    document.title = data ? `${data.number} · ${data.storeName} | Cash Chatter` : t("Shared bill | Cash Chatter");
  }, [data, t]);
  useEffect(() => {
    let current = true;
    setQrDataUrl("");
    if (!data?.qrValue || data.qrKind === "image") return;
    void QRCode.toDataURL(data.qrValue, { errorCorrectionLevel: "M", margin: 2, width: 260 })
      .then(url => { if (current) setQrDataUrl(url); })
      .catch(() => { if (current) setQrDataUrl(""); });
    return () => { current = false; };
  }, [data?.qrKind, data?.qrValue]);

  if (bill.isLoading) return <main className="mx-auto grid min-h-[100dvh] max-w-3xl place-items-center p-6 text-sm text-muted-foreground">{t("Loading shared bill…")}</main>;
  if (!data || bill.isError) return <main className="mx-auto grid min-h-[100dvh] max-w-3xl place-items-center p-6">
    <section className="w-full border border-border bg-card p-6 text-center sm:p-10">
      <img src="/brand-mark.svg" alt="" className="mx-auto size-12"/>
      <h1 className="mt-4 font-serif text-2xl font-semibold">{t("This bill link is unavailable")}</h1>
      <p className="mt-2 text-sm text-muted-foreground">{t("The owner may have stopped sharing this bill.")}</p>
      <p className="mt-8 text-xs text-muted-foreground">{t("Cash Chatter")}</p>
    </section>
  </main>;

  const items = data.items.length ? data.items : [{ description: data.description, quantity: 1, unitPrice: data.subtotal, lineTotal: data.subtotal }];
  const qrSource = data.qrKind === "image" ? data.qrImageUrl : qrDataUrl;

  return <main className="min-h-[100dvh] bg-background px-3 py-6 pb-[max(1.5rem,env(safe-area-inset-bottom))] sm:px-6 sm:py-10">
    <article className="mx-auto max-w-2xl border border-border bg-card shadow-sm">
      <header className="border-t-4 border-primary p-5 sm:p-8">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-center gap-3">
            <img src="/brand-mark.svg" alt="" className="size-11 object-contain"/>
            <span className="font-serif text-lg font-semibold">{t("Cash Chatter")}</span>
          </div>
          <div className="flex min-w-0 items-start gap-3">
            {data.storeLogoUrl && <img src={data.storeLogoUrl} alt={t("{name} logo", { name: data.storeName })} className="size-14 object-contain"/>}
            <div className="min-w-0 text-right">
              <h1 className="break-words text-xl font-bold sm:text-2xl">{data.storeName}</h1>
              {data.storeAddress && <p className="mt-1 whitespace-pre-line text-sm">{data.storeAddress}</p>}
              {data.storeContact && <p className="text-sm">{data.storeContact}</p>}
            </div>
          </div>
        </div>
        <div className="mt-6 flex flex-wrap items-end justify-between gap-3 border-y border-border py-4">
          <div><p className="font-semibold">{data.customerName}</p><p className="text-sm text-muted-foreground">{formatDate(data.date)}</p></div>
          <strong>{t("Bill")} · {data.number}</strong>
        </div>
      </header>

      <div className="overflow-x-auto px-5 sm:px-8">
        <table className="w-full min-w-[420px] border-collapse text-sm">
          <thead><tr className="border-b border-border text-left text-muted-foreground">
            <th className="py-3 pr-3 font-medium">{t("Item name")}</th>
            <th className="px-2 py-3 text-right font-medium">{t("Quantity")}</th>
            <th className="px-2 py-3 text-right font-medium">{t("Rate")}</th>
            <th className="py-3 pl-2 text-right font-medium">{t("Total")}</th>
          </tr></thead>
          <tbody>{items.map((item, index) => <tr key={`${item.description}-${index}`} className="border-b border-border/70">
            <td className="py-3 pr-3">{item.description}</td>
            <td className="px-2 py-3 text-right tabular-nums">{item.quantity}</td>
            <td className="px-2 py-3 text-right tabular-nums">{money(item.unitPrice ?? 0)}</td>
            <td className="py-3 pl-2 text-right tabular-nums">{money(item.lineTotal ?? 0)}</td>
          </tr>)}</tbody>
        </table>
      </div>

      <section className="ml-auto max-w-sm space-y-2 px-5 py-5 text-sm sm:px-8">
        <BillLine label={t("Subtotal")} amount={money(data.subtotal ?? 0)}/>
        {data.gstApplicable && <BillLine label={t("GST ({rate}%)", { rate: data.gstRate ?? 0 })} amount={money(data.gstAmount ?? 0)}/>}
        <BillLine label={t("Total")} amount={money(data.totalAmount)} strong/>
        <BillLine label={t("Amount paid")} amount={money(data.amountPaid)}/>
        <BillLine label={t("Amount due")} amount={money(data.amountDue)} strong/>
      </section>

      <footer className="space-y-4 border-t border-border px-5 py-5 sm:px-8">
        <p className="text-sm">{data.paymentMethod}{data.thankYou ? ` · ${data.thankYou}` : ""}</p>
        {data.includePaymentQr && <div className="border-t border-border pt-4 text-center">
          <p className="mb-3 text-sm font-semibold">{data.qrLabel || t("Payment QR")}</p>
          {qrSource && <img src={qrSource} alt={t("Payment QR")} className="mx-auto size-52 object-contain"/>}
          {data.qrDestination && <p className="mt-2 break-all text-sm">{t("UPI ID")}: {data.qrDestination}</p>}
          {data.paymentLink && <a href={data.paymentLink} target="_blank" rel="noreferrer" className="mt-2 inline-block min-h-11 break-all px-2 py-3 text-sm text-primary underline">{t("Open payment link")}</a>}
          <p className="mt-2 text-xs text-muted-foreground">{t("Payment goes directly to the shop owner.")}</p>
        </div>}
        <p className="border-t border-border pt-3 text-right text-xs text-muted-foreground">{t("Generated by Cash Chatter")}</p>
      </footer>
    </article>
  </main>;
}

function BillLine({ label, amount, strong = false }: { label: string; amount: string; strong?: boolean }) {
  return <div className={`flex justify-between gap-4 ${strong ? "font-semibold" : ""}`}>
    <span>{label}</span><span className="tabular-nums">{amount}</span>
  </div>;
}
