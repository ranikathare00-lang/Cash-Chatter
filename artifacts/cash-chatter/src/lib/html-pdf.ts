import html2canvas from "html2canvas";
import { jsPDF } from "jspdf";

const captureMarker = "data-cash-chatter-pdf-capture";
const modernColorFunction = /\b(?:oklab|oklch|lab|lch|color-mix|color)\(/i;
const colorBearingProperties = [
  "accent-color",
  "background-color",
  "background-image",
  "border-bottom-color",
  "border-left-color",
  "border-right-color",
  "border-top-color",
  "box-shadow",
  "caret-color",
  "column-rule-color",
  "color",
  "fill",
  "filter",
  "flood-color",
  "lighting-color",
  "outline-color",
  "stop-color",
  "stroke",
  "text-decoration-color",
  "text-emphasis-color",
  "text-shadow",
  "-webkit-text-fill-color",
  "-webkit-text-stroke-color",
  "backdrop-filter",
];

function findFunctionEnd(value: string, openParen: number): number {
  let depth = 0;
  for (let index = openParen; index < value.length; index++) {
    if (value[index] === "(") depth++;
    else if (value[index] === ")" && --depth === 0) return index;
  }
  return -1;
}

function normalizeCssColors(value: string, context: CanvasRenderingContext2D): string {
  let result = "";
  let cursor = 0;
  const functionPattern = /\b(?:oklab|oklch|lab|lch|color-mix|color)\(/ig;
  let match: RegExpExecArray | null;

  while ((match = functionPattern.exec(value))) {
    if (match.index < cursor) continue;
    const openParen = match.index + match[0].length - 1;
    const end = findFunctionEnd(value, openParen);
    if (end < 0) continue;

    result += value.slice(cursor, match.index);
    const token = value.slice(match.index, end + 1);
    // Canvas can render CSS Color 4, but keeps its original color-space syntax when read back.
    // Sampling one pixel converts it to sRGB syntax understood by html2canvas.
    context.fillStyle = "#010203";
    context.fillStyle = token;
    context.clearRect(0, 0, 1, 1);
    context.fillRect(0, 0, 1, 1);
    const [red, green, blue, alphaByte] = context.getImageData(0, 0, 1, 1).data;
    const alpha = Number((alphaByte / 255).toFixed(3));
    result += alpha === 1
      ? `rgb(${red}, ${green}, ${blue})`
      : `rgba(${red}, ${green}, ${blue}, ${alpha})`;
    cursor = end + 1;
    functionPattern.lastIndex = cursor;
  }

  return cursor ? result + value.slice(cursor) : value;
}

function normalizeCloneColors(clonedDocument: Document, clonedRoot: Element): void {
  const context = clonedDocument.createElement("canvas").getContext("2d");
  const view = clonedDocument.defaultView;
  if (!context || !view) return;

  const elements = [clonedRoot, ...Array.from(clonedRoot.querySelectorAll("*"))];
  for (const element of elements) {
    const computed = view.getComputedStyle(element);
    for (const property of colorBearingProperties) {
      const value = computed.getPropertyValue(property);
      if (!modernColorFunction.test(value)) continue;
      const normalized = normalizeCssColors(value, context)
        .replace(/\s+in\s+(?:oklab|oklch|srgb|srgb-linear|lab|lch|xyz(?:-d\d+)?|display-p3|a98-rgb|prophoto-rgb|rec2020)\b/gi, "");
      if (normalized !== value) (element as HTMLElement).style.setProperty(property, normalized, "important");
    }
  }
}

export async function captureElementCanvas(
  element: HTMLElement,
  scale = 1.5,
): Promise<HTMLCanvasElement> {
  await document.fonts?.ready;
  await Promise.all(Array.from(element.querySelectorAll("img")).map(async image => {
    if (!image.complete) {
      await new Promise<void>(resolve => {
        image.addEventListener("load", () => resolve(), { once: true });
        image.addEventListener("error", () => resolve(), { once: true });
      });
    }
    if (image.naturalWidth > 0) await image.decode().catch(() => undefined);
  }));
  const priorMarker = element.getAttribute(captureMarker);
  element.setAttribute(captureMarker, "true");
  try {
    return await html2canvas(element, {
      scale,
      useCORS: true,
      backgroundColor: "#ffffff",
      windowWidth: Math.max(element.scrollWidth, document.documentElement.clientWidth),
      windowHeight: Math.max(element.scrollHeight, document.documentElement.clientHeight),
      scrollX: 0,
      scrollY: 0,
      onclone: (clonedDocument) => {
        const clonedRoot = clonedDocument.querySelector(`[${captureMarker}="true"]`);
        if (clonedRoot) {
          normalizeCloneColors(clonedDocument, clonedRoot);
          if (clonedRoot.hasAttribute("data-pdf-export-root")) {
            Object.assign((clonedRoot as HTMLElement).style, {
              position: "static",
              left: "0",
              top: "0",
              zIndex: "auto",
            });
          }
          clonedRoot.querySelectorAll<HTMLElement>("[data-pdf-capture-hide='true']").forEach(node => {
            node.style.setProperty("display", "none", "important");
          });
        }
      },
    });
  } finally {
    if (priorMarker === null) element.removeAttribute(captureMarker);
    else element.setAttribute(captureMarker, priorMarker);
  }
}

/**
 * Export already-paginated DOM elements as one PDF page each. Browser canvas
 * rendering performs Unicode glyph fallback and complex-script shaping before
 * the page image is embedded, avoiding the Latin-only built-in PDF fonts.
 */
export async function exportElementPagesPdf(
  elements: HTMLElement[],
  filename: string,
  scale = 1.5,
): Promise<void> {
  if (elements.length === 0) throw new Error("There is no content to export.");

  const pdf = new jsPDF("p", "mm", "a4");
  const pageWidth = pdf.internal.pageSize.getWidth();
  const pageHeight = pdf.internal.pageSize.getHeight();
  const margin = 10;
  const footer = 12;
  const contentWidth = pageWidth - margin * 2;
  const maxContentHeight = pageHeight - margin * 2 - footer;

  for (let index = 0; index < elements.length; index++) {
    const canvas = await captureElementCanvas(elements[index], scale);
    if (canvas.width < 1 || canvas.height < 1) {
      throw new Error("The selected content is empty, so there is nothing to export.");
    }

    const contentHeight = canvas.height / (canvas.width / contentWidth);
    if (contentHeight > maxContentHeight + 1) {
      throw new Error("A PDF page is too tall to export without clipping.");
    }
    if (index > 0) pdf.addPage();
    pdf.addImage(
      canvas.toDataURL("image/jpeg", 0.94),
      "JPEG",
      margin,
      margin,
      contentWidth,
      contentHeight,
    );
    addPdfFooter(pdf, pageWidth, pageHeight, index + 1, elements.length);
  }

  pdf.save(filename);
}

export async function exportElementPdf(
  element: HTMLElement,
  filename: string,
  scale = 1.5,
): Promise<void> {
  const canvas = await captureElementCanvas(element, scale);
  if (canvas.width < 1 || canvas.height < 1) {
    throw new Error("The selected content is empty, so there is nothing to export.");
  }
  const pdf = new jsPDF("p", "mm", "a4");
  const pageWidth = pdf.internal.pageSize.getWidth();
  const pageHeight = pdf.internal.pageSize.getHeight();
  const margin = 10;
  const footer = 12;
  const contentWidth = pageWidth - margin * 2;
  const pixelsPerMm = canvas.width / contentWidth;
  const sliceHeight = Math.floor((pageHeight - margin * 2 - footer) * pixelsPerMm);
  const repeatedHeader = element.querySelector<HTMLElement>("[data-pdf-repeat-header='true']");
  const rootRect = element.getBoundingClientRect();
  const headerRect = repeatedHeader?.getBoundingClientRect();
  const headerTop = headerRect ? Math.max(0, Math.round((headerRect.top - rootRect.top) * pixelsPerMm)) : 0;
  const headerHeight = headerRect ? Math.max(0, Math.round(headerRect.height * pixelsPerMm)) : 0;
  const bodySliceHeight = repeatedHeader ? sliceHeight - headerHeight : sliceHeight;
  if (bodySliceHeight < 1) throw new Error("The repeated document header is too tall to print.");
  const pageCount = repeatedHeader
    ? Math.max(1, 1 + Math.ceil(Math.max(0, canvas.height - sliceHeight) / bodySliceHeight))
    : Math.max(1, Math.ceil(canvas.height / sliceHeight));
  const pageCanvas = document.createElement("canvas");
  pageCanvas.width = canvas.width;
  const context = pageCanvas.getContext("2d");
  if (!context) throw new Error("The browser could not prepare the PDF pages.");

  for (let pageIndex = 0; pageIndex < pageCount; pageIndex++) {
    if (pageIndex > 0) pdf.addPage();
    if (pageIndex === 0 || !repeatedHeader) {
      const sourceY = pageIndex === 0 ? 0 : sliceHeight + (pageIndex - 1) * bodySliceHeight;
      const currentHeight = Math.min(sliceHeight, canvas.height - sourceY);
      pageCanvas.height = currentHeight;
      context.clearRect(0, 0, pageCanvas.width, currentHeight);
      context.drawImage(canvas, 0, sourceY, canvas.width, currentHeight, 0, 0, canvas.width, currentHeight);
      pdf.addImage(pageCanvas.toDataURL("image/jpeg", 0.92), "JPEG", margin, margin, contentWidth, currentHeight / pixelsPerMm);
    } else {
      const sourceY = sliceHeight + (pageIndex - 1) * bodySliceHeight;
      const currentBodyHeight = Math.min(bodySliceHeight, canvas.height - sourceY);
      const currentHeight = Math.min(sliceHeight, headerHeight + currentBodyHeight);
      pageCanvas.height = currentHeight;
      context.clearRect(0, 0, pageCanvas.width, currentHeight);
      if (headerHeight > 0) {
        context.drawImage(canvas, 0, headerTop, canvas.width, headerHeight, 0, 0, canvas.width, headerHeight);
      }
      context.drawImage(canvas, 0, sourceY, canvas.width, currentBodyHeight, 0, headerHeight, canvas.width, currentBodyHeight);
      pdf.addImage(pageCanvas.toDataURL("image/jpeg", 0.92), "JPEG", margin, margin, contentWidth, currentHeight / pixelsPerMm);
    }
    addPdfFooter(pdf, pageWidth, pageHeight, pageIndex + 1, pageCount);
  }

  pdf.save(filename);
}

function addPdfFooter(
  pdf: jsPDF,
  pageWidth: number,
  pageHeight: number,
  pageNumber: number,
  pageCount: number,
  includeBrand = true,
): void {
  pdf.setTextColor(102, 113, 125);
  pdf.setFontSize(8);
  if (includeBrand) pdf.text("Generated by Cash Chatter", 10, pageHeight - 5);
  pdf.text(`Page ${pageNumber} of ${pageCount}`, pageWidth - 10, pageHeight - 5, { align: "right" });
}
