import { useEffect, useRef, useState } from "react";
import { ChevronDown, FileText, Image as ImageIcon, LoaderCircle, Share2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useToast } from "@/hooks/use-toast";
import { trackEvent } from "@/lib/analytics";
import { captureElementCanvas } from "@/lib/html-pdf";
import { paginateRows } from "@/lib/document-output";
import { useI18n } from "@/i18n";

export type SummaryShareMetric = {
  label: string;
  value: string;
};

export type SummaryShareRow = {
  label: string;
  values: string[];
};

type SummaryShareMenuProps = {
  triggerLabel: string;
  summaryTitle: string;
  storeName: string;
  periodLabel: string;
  text: string;
  filename: string;
  eventName: "day_summary_shared" | "category_summary_shared" | "ledger_shared";
  metrics?: SummaryShareMetric[];
  columns?: string[];
  rowHeaderLabel?: string;
  rows?: SummaryShareRow[];
  triggerClassName?: string;
  disabled?: boolean;
  testId?: string;
};

type PreparedImage = {
  signature: string;
  blobs: Blob[];
  files: File[];
};

type NativeShare = (data: ShareData) => Promise<void>;

function getNativeShare(): NativeShare | undefined {
  return (navigator as unknown as { share?: NativeShare }).share;
}

function downloadImage(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.style.display = "none";
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

export function SummaryShareMenu({
  triggerLabel,
  summaryTitle,
  storeName,
  periodLabel,
  text,
  filename,
  eventName,
  metrics = [],
  columns = [],
  rowHeaderLabel,
  rows = [],
  triggerClassName = "",
  disabled = false,
  testId = "share-summary",
}: SummaryShareMenuProps) {
  const { t } = useI18n();
  const { toast } = useToast();
  const imageRefs = useRef<Array<HTMLDivElement | null>>([]);
  const preparedImageRef = useRef<PreparedImage | null>(null);
  const generationRef = useRef(0);
  const [preparing, setPreparing] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const rowPages = paginateRows(rows, 10);
  const signature = JSON.stringify([summaryTitle, storeName, periodLabel, metrics, columns, rowPages]);

  useEffect(() => {
    generationRef.current += 1;
    preparedImageRef.current = null;
    setPreparing(false);
  }, [signature]);

  const prepareImage = async (): Promise<PreparedImage | null> => {
    const cached = preparedImageRef.current;
    if (cached?.signature === signature) return cached;
    const elements = imageRefs.current.filter((element): element is HTMLDivElement => !!element);
    if (!elements.length || elements.length !== rowPages.length) {
      toast({ title: t("Could not create or share the image. Please try again."), variant: "destructive" });
      return null;
    }

    const generation = ++generationRef.current;
    setPreparing(true);
    try {
      if ("fonts" in document) await document.fonts.ready;
      const blobs: Blob[] = [];
      const files: File[] = [];
      for (const [index, element] of elements.entries()) {
        const canvas = await captureElementCanvas(element, 2.5);
        if (canvas.width < 1 || canvas.height < 1) throw new Error("Empty image");
        const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, "image/png"));
        if (!blob) throw new Error("Image conversion failed");
        blobs.push(blob);
        if (typeof File !== "undefined") {
          const pageFilename = rowPages.length === 1
            ? filename
            : filename.replace(/\.png$/i, `-${index + 1}.png`);
          files.push(new File([blob], pageFilename, { type: "image/png" }));
        }
      }
      const result = { signature, blobs, files };
      if (generation === generationRef.current) preparedImageRef.current = result;
      return result;
    } catch {
      toast({ title: t("Could not create or share the image. Please try again."), variant: "destructive" });
      return null;
    } finally {
      if (generation === generationRef.current) setPreparing(false);
    }
  };

  const shareText = async () => {
    const nativeShare = getNativeShare();
    const brandedText = `${text.trim()}\n\n${t("Shared from Cash Chatter")}`;
    try {
      if (nativeShare) {
        try {
          await nativeShare.call(navigator, { title: summaryTitle, text: brandedText });
          trackEvent(eventName, { method: "native_text_share" });
          return;
        } catch (error) {
          if (error instanceof Error && error.name === "AbortError") return;
        }
      }
      await navigator.clipboard.writeText(brandedText);
      trackEvent(eventName, { method: "clipboard" });
      toast({ title: t("Copied to clipboard"), description: t("Paste anywhere to share.") });
    } catch {
      toast({ title: t("Share failed"), description: t("Could not share or copy."), variant: "destructive" });
    }
  };

  const shareImage = async () => {
    const image = preparedImageRef.current?.signature === signature
      ? preparedImageRef.current
      : await prepareImage();
    if (!image) return;

    let canShareFiles = false;
    const nativeShare = getNativeShare();
    if (image.files.length && nativeShare) {
      try {
        canShareFiles = typeof navigator.canShare !== "function" || navigator.canShare({ files: image.files });
      } catch {
        canShareFiles = false;
      }
    }

    if (image.files.length && canShareFiles && nativeShare) {
      try {
        await nativeShare.call(navigator, { title: summaryTitle, files: image.files });
        trackEvent(eventName, { method: "native_image_share" });
        return;
      } catch (error) {
        if (error instanceof Error && error.name === "AbortError") return;
      }
    }

    try {
      for (const [index, blob] of image.blobs.entries()) {
        const pageFilename = image.blobs.length === 1
          ? filename
          : filename.replace(/\.png$/i, `-${index + 1}.png`);
        downloadImage(blob, pageFilename);
      }
      trackEvent(eventName, { method: "image_download" });
      toast({ title: t(image.blobs.length === 1 ? "Image downloaded. Attach it to your message." : "Images downloaded. Attach them to your message.") });
    } catch {
      toast({ title: t("Could not create or share the image. Please try again."), variant: "destructive" });
    }
  };

  const hasRows = columns.length > 0;
  const leftColumnLabel = rowHeaderLabel ?? t("Category");

  return (
    <>
      <DropdownMenu
        open={menuOpen}
        onOpenChange={open => {
          setMenuOpen(open);
        }}
      >
        <DropdownMenuTrigger asChild>
          <Button
            type="button"
            variant="outline"
            className={`min-h-11 gap-2 ${triggerClassName}`}
            aria-label={triggerLabel}
            data-testid={testId}
            disabled={disabled || preparing}
          >
            {preparing ? <LoaderCircle size={16} className="animate-spin" aria-hidden="true" /> : <Share2 size={16} aria-hidden="true" />}
            <span>{preparing ? t("Preparing image…") : triggerLabel}</span>
            {!preparing && <ChevronDown size={14} aria-hidden="true" />}
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onClick={() => void shareText()} className="gap-2" data-testid={`${testId}-text`}>
            <FileText size={15} aria-hidden="true" />
            {t("Share as text")}
          </DropdownMenuItem>
          <DropdownMenuItem onClick={() => void shareImage()} disabled={preparing} className="gap-2" data-testid={`${testId}-image`}>
            {preparing ? <LoaderCircle size={15} className="animate-spin" aria-hidden="true" /> : <ImageIcon size={15} aria-hidden="true" />}
            {preparing ? t("Preparing image…") : t("Share as image")}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      <div aria-hidden="true" className="pointer-events-none fixed -left-[10000px] top-0">
        {rowPages.map((pageRows, pageIndex) => (
          <div
            key={`${signature}-${pageIndex}`}
            ref={element => { imageRefs.current[pageIndex] = element; }}
            style={{
            boxSizing: "border-box",
            width: 560,
            padding: 28,
            backgroundColor: "#ffffff",
            color: "#1d2a3d",
            fontFamily: "var(--app-font-sans, system-ui, sans-serif)",
          }}>
            <header style={{ borderBottom: "2px solid #d9e0e8", paddingBottom: 18 }}>
              <div data-testid="share-image-brand" style={{ display: "flex", alignItems: "center", gap: 12 }}>
                <span
                  aria-hidden="true"
                  style={{
                    boxSizing: "border-box",
                    width: 46,
                    height: 46,
                    flex: "0 0 46px",
                    display: "grid",
                    placeItems: "center",
                    border: "2px solid #1c2840",
                    color: "#1c2840",
                    transform: "rotate(3deg)",
                    fontFamily: "Newsreader, Georgia, serif",
                    fontSize: 34,
                    fontStyle: "italic",
                    lineHeight: 1,
                  }}
                >
                  C
                </span>
                <span style={{ display: "flex", flexDirection: "column", gap: 2 }}>
                  <strong style={{ color: "#17273a", fontFamily: "Newsreader, Georgia, serif", fontSize: 19, lineHeight: 1.15 }}>
                    Cash Chatter
                  </strong>
                  <span style={{ color: "#58677b", fontSize: 10, fontWeight: 700, letterSpacing: "0.12em", textTransform: "uppercase" }}>
                    {t("Your business, clearly")}
                  </span>
                </span>
              </div>
              <h1 style={{ margin: "12px 0 7px", fontSize: 23, lineHeight: 1.25, fontWeight: 700, overflowWrap: "anywhere" }}>
                {summaryTitle}{rowPages.length > 1 ? ` · ${pageIndex + 1}/${rowPages.length}` : ""}
              </h1>
              <p style={{ margin: 0, fontSize: 19, lineHeight: 1.35, fontWeight: 600, overflowWrap: "anywhere" }}>
                {storeName}
              </p>
              <p style={{ margin: "6px 0 0", color: "#58677b", fontSize: 15, lineHeight: 1.4, overflowWrap: "anywhere" }}>
                {periodLabel}
              </p>
            </header>

          {pageIndex === 0 && metrics.length > 0 && (
            <section style={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: 10, marginTop: 18 }}>
              {metrics.map(metric => (
                <div
                  key={metric.label}
                  style={{
                    boxSizing: "border-box",
                    minWidth: 0,
                    border: "1px solid #d9e0e8",
                    borderRadius: 8,
                    padding: "12px 13px",
                  }}
                >
                  <p style={{ margin: 0, color: "#58677b", fontSize: 13, lineHeight: 1.3, overflowWrap: "anywhere" }}>
                    {metric.label}
                  </p>
                  <p style={{ margin: "6px 0 0", fontSize: 18, lineHeight: 1.35, fontWeight: 700, fontVariantNumeric: "tabular-nums", overflowWrap: "anywhere" }}>
                    {metric.value}
                  </p>
                </div>
              ))}
            </section>
          )}

          {hasRows && (
            <section style={{ marginTop: metrics.length ? 20 : 18 }}>
              <div style={{ display: "grid", gridTemplateColumns: `minmax(0, 1.1fr) repeat(${columns.length}, minmax(0, 1fr))`, gap: 8, borderBottom: "1px solid #d9e0e8", padding: "0 0 8px" }}>
                <span style={{ color: "#58677b", fontSize: 12, fontWeight: 700 }}>{leftColumnLabel}</span>
                {columns.map(column => (
                  <span key={column} style={{ color: "#58677b", fontSize: 12, fontWeight: 700, overflowWrap: "anywhere" }}>
                    {column}
                  </span>
                ))}
              </div>
              <div>
                {pageRows.map((row, index) => (
                  <div
                    key={`${row.label}-${index}`}
                    style={{
                      display: "grid",
                      gridTemplateColumns: `minmax(0, 1.1fr) repeat(${columns.length}, minmax(0, 1fr))`,
                      gap: 8,
                      borderBottom: "1px solid #e7ebf0",
                      padding: "11px 0",
                    }}
                  >
                    <span style={{ fontSize: 14, lineHeight: 1.35, fontWeight: 600, overflowWrap: "anywhere" }}>{row.label}</span>
                    {columns.map((column, index) => (
                      <span key={`${column}-${index}`} style={{ fontSize: 14, lineHeight: 1.35, fontVariantNumeric: "tabular-nums", overflowWrap: "anywhere" }}>
                        {row.values[index] ?? "—"}
                      </span>
                    ))}
                  </div>
                ))}
              </div>
            </section>
          )}

          <footer style={{ marginTop: 18, borderTop: "2px solid #d9e0e8", paddingTop: 12, color: "#58677b", fontSize: 12 }}>
            {t("Shared from Cash Chatter")}
          </footer>
          </div>
        ))}
      </div>
    </>
  );
}
