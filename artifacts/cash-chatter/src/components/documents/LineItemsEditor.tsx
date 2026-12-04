import { Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useI18n } from "@/i18n";
import {
  documentLineTotal,
  documentSubtotalCents,
  type DocumentLineItemDraft,
} from "@/lib/document-items";

export type DocumentLineItemView = {
  description: string;
  quantity: number;
  unitPrice: number;
  lineTotal: number;
};

type LineItemsEditorProps = {
  items: DocumentLineItemDraft[];
  onChange: (items: DocumentLineItemDraft[]) => void;
  money: (amount: number) => string;
  disabled?: boolean;
};

export function LineItemsEditor({ items, onChange, money, disabled = false }: LineItemsEditorProps) {
  const { t } = useI18n();
  const update = (index: number, field: keyof DocumentLineItemDraft, value: string) => {
    onChange(items.map((item, itemIndex) => itemIndex === index ? { ...item, [field]: value } : item));
  };
  const subtotalCents = documentSubtotalCents(items);

  return <section className="space-y-3 border-t border-border pt-4">
    <div className="flex items-center justify-between gap-3">
      <h3 className="text-sm font-semibold">{t("Items")}</h3>
      <Button type="button" variant="outline" className="min-h-11 gap-2" disabled={disabled || items.length >= 100}
        onClick={() => onChange([...items, { description: "", quantity: "1", unitPrice: "" }])}>
        <Plus size={15}/>{t("Add another item")}
      </Button>
    </div>
    <div className="space-y-3">
      {items.map((item, index) => {
        const lineTotal = documentLineTotal(item);
        return <div key={index} className="grid grid-cols-2 gap-3 rounded-md border border-border p-3 sm:grid-cols-[minmax(0,1fr)_100px_140px_120px_auto] sm:items-end">
          <label className="col-span-2 grid min-w-0 gap-1 text-xs font-medium sm:col-span-1">{t("Item description")}
            <Input aria-label={t("Item description")} maxLength={300} required className="min-h-11 text-base"
              value={item.description} disabled={disabled} onChange={event => update(index, "description", event.target.value)}/>
          </label>
          <label className="grid gap-1 text-xs font-medium">{t("Quantity")}
            <Input aria-label={t("Quantity")} type="number" min="0.001" max="1000000" step="0.001" inputMode="decimal"
              required className="min-h-11 text-base" value={item.quantity} disabled={disabled}
              onChange={event => update(index, "quantity", event.target.value)}/>
          </label>
          <label className="grid gap-1 text-xs font-medium">{t("Unit price")}
            <Input aria-label={t("Unit price")} type="number" min="0" max="999999999" step="0.01" inputMode="decimal"
              required className="min-h-11 text-base" value={item.unitPrice} disabled={disabled}
              onChange={event => update(index, "unitPrice", event.target.value)}/>
          </label>
          <div className="grid gap-1 text-xs font-medium"><span>{t("Line total")}</span>
            <div className="flex min-h-11 items-center rounded-md bg-secondary px-3 text-sm font-semibold">{lineTotal == null ? "—" : money(lineTotal)}</div>
          </div>
          <Button type="button" variant="ghost" className="min-h-11 min-w-11 self-end text-muted-foreground hover:text-destructive"
            aria-label={t("Remove item")} title={t("Remove item")} disabled={disabled || items.length <= 1}
            onClick={() => onChange(items.filter((_, itemIndex) => itemIndex !== index))}>
            <Trash2 size={16}/>
          </Button>
        </div>;
      })}
    </div>
    <div className="flex justify-between border-t border-border pt-3 text-sm font-semibold">
      <span>{t("Item subtotal")}</span>
      <span>{subtotalCents == null ? "—" : money(subtotalCents / 100)}</span>
    </div>
  </section>;
}

export function DocumentLineItemsTable({
  items,
  money,
}: {
  items: DocumentLineItemView[];
  money: (amount: number) => string;
}) {
  const { t } = useI18n();
  return <div className="border-y border-[#d7dce0]">
    <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-4 bg-[#f5f7f8] px-3 py-2 text-[10px] font-semibold uppercase tracking-wider text-[#607080]">
      <span>{t("Description")}</span><span>{t("Line total")}</span>
    </div>
    {items.map((item, index) => <div key={`${index}-${item.description}`} className="grid grid-cols-[minmax(0,1fr)_auto] gap-4 border-t border-[#e4e8eb] px-3 py-3 text-sm">
      <div className="min-w-0">
        <p className="break-words font-medium">{item.description}</p>
        <p className="mt-1 text-xs text-[#66717d]">{t("Quantity")}: {item.quantity} × {t("Unit price")}: {money(item.unitPrice)}</p>
      </div>
      <strong className="shrink-0 self-center font-mono">{money(item.lineTotal)}</strong>
    </div>)}
  </div>;
}
