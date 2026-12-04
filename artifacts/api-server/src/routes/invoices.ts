import { Router } from "express";
import { and, eq, desc, inArray, sql } from "drizzle-orm";
import { db, entriesTable, storesTable, invoicesTable, businessRecordsTable } from "@workspace/db";
import {
  CreateInvoiceParams, CreateInvoiceBody,
  ListInvoicesQueryParams, ListInvoicesResponse, ListInvoicesResponseItem,
} from "@workspace/api-zod";
import { lockStoreAndAssignVouchers } from "../lib/vouchers";
import { asBusinessEntry, minor } from "../lib/businessAccounting";
import { calculateInvoiceDocumentAmounts, DocumentItemsError, normalizeDocumentItems } from "../lib/documentItems";

const router = Router();
const money = (value: number) => Math.round((value + Number.EPSILON) * 100) / 100;
function auth(req: any, res: any): number | null {
  if (!req.session?.userId) { res.status(401).json({ error: "Not authenticated" }); return null; }
  return req.session.userId as number;
}
function invoiceJson(row: typeof invoicesTable.$inferSelect) {
  const snapshot = row.documentSnapshot;
  return {
    ...row, amount: Number(row.amount),
    taxRate: row.taxRate == null ? null : Number(row.taxRate),
    voucherNumber: row.voucherNumber ?? null,
    items: snapshot?.items ?? null,
    paymentQr: snapshot?.paymentQr ?? null,
    taxAmount: snapshot?.taxAmount ?? null,
    totalAmount: snapshot?.totalAmount ?? null,
    amountPaid: snapshot?.amountPaid ?? null,
    amountDue: snapshot?.amountDue ?? null,
    createdAt: row.createdAt.toISOString(),
  };
}
function isUniqueViolation(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error &&
    (error as { code?: unknown }).code === "23505";
}

router.post("/entries/:entryId/invoices", async (req, res): Promise<void> => {
  const userId = auth(req, res); if (!userId) return;
  const params = CreateInvoiceParams.safeParse(req.params);
  const body = CreateInvoiceBody.safeParse(req.body);
  if (!params.success || !body.success) { res.status(400).json({ error: "Invalid invoice request" }); return; }
  // Idempotent retry after the original entry was later deleted still returns its
  // persisted invoice snapshot to the owner.
  const [priorInvoice] = await db.select({ invoice: invoicesTable }).from(invoicesTable)
    .innerJoin(storesTable, eq(invoicesTable.storeId, storesTable.id))
    .where(and(eq(invoicesTable.entryId, params.data.entryId), eq(storesTable.userId, userId))).limit(1);
  if (priorInvoice) {
    await db.transaction(async tx => lockStoreAndAssignVouchers(tx, priorInvoice.invoice.storeId, userId));
    const [snapshot] = await db.select().from(invoicesTable).where(eq(invoicesTable.id, priorInvoice.invoice.id)).limit(1);
    res.status(200).json(ListInvoicesResponseItem.parse(invoiceJson(snapshot ?? priorInvoice.invoice)));
    return;
  }

  const [record] = await db.select({ entry: entriesTable, store: storesTable })
    .from(entriesTable).innerJoin(storesTable, eq(entriesTable.storeId, storesTable.id))
    .where(and(eq(entriesTable.id, params.data.entryId), eq(storesTable.userId, userId))).limit(1);
  if (!record) { res.status(404).json({ error: "Entry not found" }); return; }
  try {
    const result = await db.transaction(async tx => {
      // Serializes invoice creation per store. A retry that waited for an earlier
      // request sees and returns its invoice before consuming another number.
      const store = await lockStoreAndAssignVouchers(tx, record.store.id, userId);
      if (!store) return null;
      const [existing] = await tx.select().from(invoicesTable)
        .where(and(eq(invoicesTable.storeId, store.id), eq(invoicesTable.entryId, params.data.entryId))).limit(1);
      if (existing) return { invoice: existing, created: false };

      const [entry] = await tx.select().from(entriesTable)
        .where(and(eq(entriesTable.id, params.data.entryId), eq(entriesTable.storeId, store.id))).limit(1);
      if (!entry) return null;

      const customerName = body.data.customerName.trim();
      if (!customerName) throw new DocumentItemsError("Enter a customer name.");
      const baseAmount = money(Number(entry.invest) + Number(entry.profit));
      const documentItems = normalizeDocumentItems(body.data.items, baseAmount);
      const paidAmount = entry.business
        ? asBusinessEntry(entry).amountPaid
        : entry.paymentMethod === "Credit" ? 0 : minor(entry.total);
      const invoiceAmounts = calculateInvoiceDocumentAmounts(baseAmount, body.data.taxRate ?? null, Number(paidAmount));
      let paymentQr: { label: string; kind: "upi" | "image" | "link"; value: string } | null = null;
      if (body.data.qrOptionId != null) {
        const [savedQr] = await tx.select().from(businessRecordsTable).where(and(
          eq(businessRecordsTable.userId, userId),
          eq(businessRecordsTable.id, body.data.qrOptionId),
          eq(businessRecordsTable.kind, "qr"),
        )).limit(1);
        if (!savedQr) throw new DocumentItemsError("Choose one of your saved payment QR options.");
        const qr = savedQr.payload as { label?: unknown; kind?: unknown; value?: unknown };
        if (!["upi", "image", "link"].includes(String(qr.kind)) || typeof qr.value !== "string" ||
          typeof qr.label !== "string" || !qr.value.trim()) {
          throw new DocumentItemsError("The selected payment QR option is no longer valid.");
        }
        if (qr.kind === "upi" && String(entry.business?.currency ?? "INR") !== "INR") {
          throw new DocumentItemsError("UPI payment QR can only be used on rupee invoices.");
        }
        paymentQr = { label: qr.label, kind: qr.kind as "upi" | "image" | "link", value: qr.value };
      }

      const [counterStore] = await tx.update(storesTable)
        .set({ invoiceCounter: sql`${storesTable.invoiceCounter} + 1` })
        .where(eq(storesTable.id, store.id)).returning();
      const invoiceNumber = `INV-${String(counterStore.invoiceCounter).padStart(4, "0")}`;
      const [created] = await tx.insert(invoicesTable).values({
        storeId: counterStore.id,
        entryId: entry.id,
        invoiceNumber,
        customerName,
        customerPhone: body.data.customerPhone ?? null,
        taxRate: body.data.taxRate == null ? null : String(body.data.taxRate),
        amount: String(money(Number(entry.invest) + Number(entry.profit))),
        entryDescription: entry.description,
        entryDate: entry.date,
        voucherNumber: entry.voucherNumber,
        paymentMethod: entry.paymentMethod,
        storeName: counterStore.name,
        storeAddress: counterStore.address,
        storeContact: counterStore.contact,
        storeLogoPath: counterStore.logoPath,
        documentSnapshot: {
          items: documentItems.items,
          paymentQr,
          ...invoiceAmounts,
        },
      }).returning();
      return { invoice: created, created: true };
    });
    if (!result) { res.status(404).json({ error: "Entry not found" }); return; }
    res.status(result.created ? 201 : 200).json(ListInvoicesResponseItem.parse(invoiceJson(result.invoice)));
  } catch (error) {
    if (error instanceof DocumentItemsError) { res.status(400).json({ error: error.message }); return; }
    if (!isUniqueViolation(error)) throw error;
    const [invoice] = await db.select({ invoice: invoicesTable }).from(invoicesTable)
      .innerJoin(storesTable, eq(invoicesTable.storeId, storesTable.id))
      .where(and(eq(invoicesTable.storeId, record.store.id),
        eq(invoicesTable.entryId, params.data.entryId), eq(storesTable.userId, userId))).limit(1);
    if (invoice) {
      res.status(200).json(ListInvoicesResponseItem.parse(invoiceJson(invoice.invoice)));
      return;
    }
    res.status(409).json({ error: "Invoice number conflict; no duplicate invoice was created" });
  }
});

router.get("/invoices", async (req, res): Promise<void> => {
  const userId = auth(req, res); if (!userId) return;
  const query = ListInvoicesQueryParams.safeParse(req.query);
  if (!query.success) { res.status(400).json({ error: query.error.message }); return; }
  let rows;
  if (query.data.storeId !== undefined) {
    const [owned] = await db.select({ id: storesTable.id }).from(storesTable)
      .where(and(eq(storesTable.id, query.data.storeId), eq(storesTable.userId, userId))).limit(1);
    if (!owned) { res.status(404).json({ error: "Store not found" }); return; }
    rows = await db.select().from(invoicesTable).where(eq(invoicesTable.storeId, owned.id)).orderBy(desc(invoicesTable.createdAt));
  } else {
    const stores = await db.select({ id: storesTable.id }).from(storesTable).where(eq(storesTable.userId, userId));
    rows = stores.length
      ? await db.select().from(invoicesTable).where(inArray(invoicesTable.storeId, stores.map(s => s.id))).orderBy(desc(invoicesTable.createdAt))
      : [];
  }
  res.json(ListInvoicesResponse.parse(rows.map(invoiceJson)));
});

export default router;