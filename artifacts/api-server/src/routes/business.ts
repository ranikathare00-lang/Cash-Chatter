import { Router } from "express";
import { randomBytes } from "node:crypto";
import { Readable } from "node:stream";
import { and, eq, asc, sql, lte } from "drizzle-orm";
import { db, usersTable, storesTable, entriesTable, categoriesTable, entryAuditTable, businessRecordsTable } from "@workspace/db";
import {
  SaveBusinessEntryBody, RecordBusinessPaymentBody, GetBusinessReportQueryParams,
  ListBusinessEntriesQueryParams, UpdateBusinessPreferencesBody, SavePaymentQrOptionBody,
  IssueBusinessBillBody, RememberBarcodeBody, UpdateBusinessEntryPartyParams,
  UpdateBusinessEntryPartyBody, UpdateBusinessEntryPartyResponse,
  CreateBusinessDueAdjustmentParams, CreateBusinessDueAdjustmentBody, CreateBusinessDueAdjustmentResponse,
  UpdateStorePartyNameBody, UpdateStorePartyNameResponse,
  CreateBusinessBillShareBody, CreateBusinessBillShareResponse, GetPublicBusinessBillResponse,
} from "@workspace/api-zod";
import { asBusinessEntry, buildBusinessReport, gstBreakdown, minor, money, validDate, type Row } from "../lib/businessAccounting";
import { ObjectStorageService } from "../lib/objectStorage";
import { lockStoreAndAssignVouchers, nextStoreVoucher } from "../lib/vouchers";
import { normalizeDocumentItems } from "../lib/documentItems";
import { normalizeBusinessEntryItems } from "../lib/businessEntryItems";
import { getTrustedApiOrigins } from "../lib/apiSecurity";

const router = Router();
const storage = new ObjectStorageService();
const defaults = { currency: "INR", gstEnabled: false, gstPromptSeen: false, addPaymentQr: false };
const userId = (req: any) => req.session?.userId as number;
function check(condition: unknown, message: string): asserts condition { if (!condition) throw new Error(message); }
const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
async function ownedStore(uid: number, id: number) {
  const [store] = await db.select().from(storesTable).where(and(eq(storesTable.id, id), eq(storesTable.userId, uid))).limit(1);
  return store;
}
async function ownedEntry(uid: number, id: number) {
  const [record] = await db.select({ entry: entriesTable }).from(entriesTable).innerJoin(storesTable, eq(storesTable.id, entriesTable.storeId))
    .where(and(eq(entriesTable.id, id), eq(storesTable.userId, uid))).limit(1);
  return record?.entry;
}
async function applyLegacyPartyCorrections(uid: number, storeId: number, records: Row[]) {
  if (!records.length) return records;
  const corrections = await db.select().from(businessRecordsTable).where(and(
    eq(businessRecordsTable.userId, uid), eq(businessRecordsTable.storeId, storeId),
    eq(businessRecordsTable.kind, "party-name"),
  ));
  const partyByEntryId = new Map(corrections.map(row => [row.key, String(row.payload.party ?? "")]));
  return records.map(row => {
    const party = !row.business ? partyByEntryId.get(String(row.id)) : undefined;
    return party === undefined ? row : { ...row, partyOverride: party };
  });
}
function ensureNonNegativeDueTimeline(totalAmount: unknown, initialPaid: unknown, payments: Row[], adjustments: Row[]) {
  let due = minor(totalAmount) - minor(initialPaid);
  const events = [
    ...payments.map((payment: Row, index: number) => ({ date: payment.date, kind: "payment" as const, index, value: minor(payment.amount) })),
    ...adjustments.map((adjustment: Row, index: number) => ({ date: adjustment.date, kind: "adjustment" as const, index, value: minor(adjustment.amount) })),
  ].sort((a, b) => a.date.localeCompare(b.date) || (a.kind === b.kind ? a.index - b.index : a.kind === "payment" ? -1 : 1));
  for (const event of events) {
    due += event.kind === "payment" ? -event.value : event.value;
    check(due >= 0, "This adjustment would make the outstanding amount negative after a later payment.");
  }
}
async function privateImage(path: string, uid: number) {
  const normalized = storage.normalizeObjectEntityPath(path);
  check(normalized.startsWith(`/objects/uploads/${uid}/`), "This private image does not belong to your account.");
  check(await storage.validateUserImagePath(normalized, uid), "Upload a valid supported image.");
  return normalized;
}
const billShareOrigin = () => getTrustedApiOrigins(process.env)[0] ?? null;
const billMoney = (amount: number, currency: "INR" | "USD") => new Intl.NumberFormat("en-IN", {
  style: "currency", currency, minimumFractionDigits: 2, maximumFractionDigits: 2,
}).format(amount);
const billDateText = (date: string) => {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  return match ? `${match[3]}/${match[2]}/${match[1]}` : date;
};
function billCustomerMessage(snapshot: Row, shareUrl: string, amountDue: number) {
  const currency = snapshot.currency === "USD" ? "USD" : "INR";
  const balance = amountDue > 0 ? billMoney(amountDue, currency) : "N/A";
  return `From ${snapshot.shopName}\n\nSubject: Sale Bill Confirmation\n\nDear ${snapshot.customerName || "Customer"}\n\nWe are pleased to inform you that your Sale Bill with reference No. ${snapshot.number} Dated ${billDateText(snapshot.date)} Amount ${billMoney(Number(snapshot.totalAmount ?? 0), currency)} has been successfully processed.\n\nYou can preview the details at ${shareUrl}\n\nYour Ledger Balance is ${balance}\n\nRegards,\n${snapshot.shopName}\nPowered by Cash Chatter`;
}
async function findBillShare(shareId: string) {
  if (!/^[A-Za-z0-9_-]{40,50}$/.test(shareId)) return undefined;
  const [share] = await db.select().from(businessRecordsTable).where(and(
    eq(businessRecordsTable.kind, "bill-share"),
    sql`${businessRecordsTable.payload}->>'shareId' = ${shareId}`,
  )).limit(1);
  return share;
}
async function streamBillImage(req: any, res: any, shareId: string, kind: "qr" | "logo") {
  const share = await findBillShare(shareId);
  if (!share) { res.status(404).end(); return; }
  const [bill] = await db.select().from(businessRecordsTable).where(and(
    eq(businessRecordsTable.id, Number(share.payload.billRecordId)),
    eq(businessRecordsTable.userId, share.userId),
    eq(businessRecordsTable.kind, "bill"),
  )).limit(1);
  const snapshot = bill?.payload.snapshot as Row | undefined;
  if (!snapshot || (kind === "qr" && (!share.payload.includePaymentQr || snapshot.qrKind !== "image"))) {
    res.status(404).end(); return;
  }
  const rawPath = kind === "qr" ? snapshot.qrValue : snapshot.shopLogoPath;
  if (typeof rawPath !== "string" || !rawPath.startsWith("/objects/")) { res.status(404).end(); return; }
  const path = storage.normalizeObjectEntityPath(rawPath);
  if (!await storage.validateUserImagePath(path, share.userId)) { res.status(404).end(); return; }
  const contentType = await storage.getValidatedImageContentType(path);
  if (!contentType) { res.status(404).end(); return; }
  const file = await storage.getObjectEntityFile(path);
  const response = await storage.downloadObject(file, 60);
  res.status(response.status);
  response.headers.forEach((value, key) => res.setHeader(key, value));
  res.setHeader("Content-Type", contentType);
  res.setHeader("Cache-Control", "private, no-store");
  if (response.body) Readable.fromWeb(response.body as ReadableStream<Uint8Array>).pipe(res);
  else res.end();
}
router.use("/business", (req, res, next) => {
  if (!userId(req)) { res.status(401).json({ error: "Not authenticated" }); return; }
  next();
});
router.get("/business/preferences", async (req, res) => {
  const [account] = await db.select({ preferences: usersTable.preferences }).from(usersTable).where(eq(usersTable.id, userId(req)));
  res.json({ ...defaults, ...account?.preferences });
});
router.patch("/business/preferences", async (req, res) => {
  const body = UpdateBusinessPreferencesBody.parse(req.body);
  const [account] = await db.update(usersTable).set({
    preferences: sql`${usersTable.preferences} || ${JSON.stringify(body)}::jsonb`,
  }).where(eq(usersTable.id, userId(req))).returning({ preferences: usersTable.preferences });
  const preferences = { ...defaults, ...account?.preferences };
  res.json(preferences);
});
router.get("/business/entries", async (req, res) => {
  const q = ListBusinessEntriesQueryParams.parse(req.query);
  if (!await ownedStore(userId(req), q.storeId)) { res.status(404).json({ error: "Shop not found" }); return; }
  for (const date of [q.startDate, q.endDate]) if (date) check(validDate(date), "Choose a valid date.");
  const records = await db.select().from(entriesTable).where(eq(entriesTable.storeId, q.storeId)).orderBy(asc(entriesTable.date), asc(entriesTable.id));
  const corrected = await applyLegacyPartyCorrections(userId(req), q.storeId, records);
  res.json(corrected.map(row => asBusinessEntry(row)).filter(e => (!q.startDate || e.date >= q.startDate) &&
    (!q.endDate || e.date <= q.endDate) && (!q.currency || e.currency === q.currency)));
});
router.post("/business/entries", async (req, res) => {
  const body = SaveBusinessEntryBody.parse(req.body);
  const uid = userId(req);
  if (!await ownedStore(uid, body.storeId)) { res.status(404).json({ error: "Shop not found" }); return; }
  check(body.description.trim(), "Enter a description.");
  check(validDate(body.date), "Choose a valid receipt date.");
  if (body.dueDate) check(validDate(body.dueDate) && body.dueDate >= body.date, "Choose a valid due date on or after the entry date.");
  const yearAgo = new Date(); yearAgo.setFullYear(yearAgo.getFullYear() - 1);
  if (body.scanned && (body.date > today() || body.date < yearAgo.toISOString().slice(0, 10))) check(body.dateConfirmed, "Confirm the unusual receipt date.");
  if (body.scanKind === "upi") check(body.amountConfirmed, "Confirm the UPI amount. Scanning never makes a payment.");
  if (body.partyGstin) check(/^[0-9]{2}[A-Z0-9]{13}$/.test(body.partyGstin), "Enter a valid 15-character GSTIN.");
  let tax: Row;
  let normalizedItems: Row[] | undefined;
  if (body.items?.length) {
    const result = normalizeBusinessEntryItems(body.items, body.amountType ?? "inclusive", body.interstate ?? false);
    check(minor(result.totalAmount) === minor(body.amount), "The entry amount must match the item total.");
    normalizedItems = result.items;
    const { items: _items, ...itemTax } = result;
    tax = itemTax;
  } else {
    tax = gstBreakdown(body.amount, body.gstApplicable ?? false, body.gstRate, body.amountType, body.interstate);
  }
  const gstApplicable = normalizedItems ? tax.gstApplicable : (body.gstApplicable ?? false);
  const paid = body.amountPaid ?? (body.paymentMethod === "Credit" ? 0 : tax.totalAmount);
  check(minor(paid) >= 0 && minor(paid) <= minor(tax.totalAmount), "Amount paid must be between zero and total.");
  check(body.paymentMethod !== "Credit" || paid === 0, "Choose Cash, UPI, Card or Bank for a payment.");
  if (paid < tax.totalAmount) check(body.party?.trim(), "Enter a customer or supplier name for the amount due.");
  if (body.categoryId != null) {
    const [category] = await db.select({ id: categoriesTable.id }).from(categoriesTable)
      .where(and(eq(categoriesTable.id, body.categoryId), eq(categoriesTable.storeId, body.storeId))).limit(1);
    check(category, "Category does not belong to this shop.");
  }
  let imageUrl = body.imageUrl ?? null;
  if (imageUrl) imageUrl = await privateImage(imageUrl, uid);
  const result = await db.transaction(async tx => {
    check(await lockStoreAndAssignVouchers(tx, body.storeId, uid), "Shop not found.");
    const [retry] = await tx.select().from(businessRecordsTable).where(and(eq(businessRecordsTable.userId, uid),
      eq(businessRecordsTable.kind, "entry-request"), eq(businessRecordsTable.key, body.requestId))).limit(1);
    if (retry && !body.entryId) {
      const [row] = await tx.select().from(entriesTable).where(and(eq(entriesTable.id, Number(retry.payload.entryId)), eq(entriesTable.storeId, body.storeId)));
      check(row, "The original entry is no longer available.");
      return row;
    }
    const existing = body.entryId ? (await tx.select().from(entriesTable).where(and(eq(entriesTable.id, body.entryId), eq(entriesTable.storeId, body.storeId))).for("update"))[0] : undefined;
    if (body.entryId) check(existing, "Entry not found.");
    if (existing) check(existing.business, "Use the original cash book editor for historical mixed entries.");
    const old: Row = existing?.business ?? {};
    if (old.billIssued || old.payments?.length) {
      const oldItems = (old.items ?? []).map((item: Row) => ({
        description: item.description, quantity: item.quantity, unitPrice: item.unitPrice, gstRate: item.gstRate ?? 0,
      }));
      const newItems = (body.items ?? []).map(item => ({
        description: item.description, quantity: item.quantity, unitPrice: item.unitPrice, gstRate: item.gstRate ?? 0,
      }));
      check(old.type === body.type && old.currency === body.currency && minor(old.totalAmount) === minor(tax.totalAmount) &&
        minor(old.initialPaid) + (old.payments ?? []).reduce((n: number, p: Row) => n + minor(p.amount), 0) === minor(paid) &&
        existing?.date === body.date && existing?.description === body.description.trim() &&
        old.paymentMethod === body.paymentMethod && old.party === (body.party?.trim() || undefined) &&
        (old.partyPhone ?? "") === (body.partyPhone?.trim() ?? "") &&
        JSON.stringify(oldItems) === JSON.stringify(newItems) &&
        old.gstApplicable === gstApplicable && old.gstRate === (gstApplicable ? (tax.gstRate ?? body.gstRate) : null) &&
        old.amountType === (body.amountType ?? "inclusive") && old.interstate === (body.interstate ?? false) &&
        old.dueDate === (body.dueDate ?? undefined) &&
        old.taxableValue === tax.taxableValue && old.gstAmount === tax.gstAmount,
      "Entries with bills or later payments cannot have financial values changed. Record a correction separately.");
    }
    const business = {
      ...body, ...tax, gstApplicable, gstRate: gstApplicable ? (tax.gstRate ?? body.gstRate ?? null) : null,
      items: normalizedItems ?? [], partyPhone: body.partyPhone?.trim() ?? "",
      initialPaid: (old.payments?.length || old.billIssued) ? old.initialPaid : paid, payments: old.payments ?? [],
      party: body.party?.trim() ?? "",
      dueAdjustments: old.dueAdjustments ?? [],
      billIssued: old.billIssued ?? false, scannedAt: old.scannedAt ?? (body.scanned ? new Date().toISOString() : null),
      scanNote: body.scanned ? `${body.scanNote ?? ""}${old.scannedAt ? "" : `\nScanned and entered on ${new Date().toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })}.`}`.trim() : body.scanNote ?? "",
    };
    const values = { description: body.description.trim(), invest: String(body.type === "expense" ? tax.taxableValue : 0),
      profit: String(body.type === "income" ? tax.taxableValue : 0), total: String(tax.totalAmount), paymentMethod: body.paymentMethod,
      date: body.date, categoryId: body.categoryId ?? null, imageUrl, taxPaid: gstApplicable && body.type === "expense" ? String(tax.gstAmount) : null, business };
    const [row] = existing
      ? await tx.update(entriesTable).set(values).where(and(eq(entriesTable.id, existing.id), eq(entriesTable.storeId, body.storeId))).returning()
      : await tx.insert(entriesTable).values({ ...values, storeId: body.storeId, voucherNumber: await nextStoreVoucher(tx, body.storeId, body.date, uid) }).returning();
    await tx.insert(entryAuditTable).values({ entryId: row.id, storeId: row.storeId, actorUserId: uid,
      action: existing ? "updated" : "created", voucherNumber: row.voucherNumber, entryDescription: row.description,
      oldValues: existing ? { business: existing.business } : null, newValues: { business: row.business } });
    if (existing && !existing.business) {
      await tx.delete(businessRecordsTable).where(and(
        eq(businessRecordsTable.userId, uid), eq(businessRecordsTable.storeId, body.storeId),
        eq(businessRecordsTable.kind, "party-name"), eq(businessRecordsTable.key, String(existing.id)),
      ));
    }
    if (!existing) await tx.insert(businessRecordsTable).values({ userId: uid, storeId: body.storeId, kind: "entry-request", key: body.requestId, payload: { entryId: row.id } });
    return row;
  });
  res.json(asBusinessEntry(result));
});
router.post("/business/entries/:entryId/payments", async (req, res) => {
  const id = Number(req.params.entryId), uid = userId(req), body = RecordBusinessPaymentBody.parse(req.body);
  const entry = await ownedEntry(uid, id);
  if (!entry) { res.status(404).json({ error: "Entry not found" }); return; }
  check(validDate(body.date) && body.date >= entry.date && body.date <= today(), "Payment date must be on or after the entry and not in the future.");
  const result = await db.transaction(async tx => {
    check(await lockStoreAndAssignVouchers(tx, entry.storeId, uid), "Shop not found.");
    const [fresh] = await tx.select().from(entriesTable).where(and(eq(entriesTable.id, id), eq(entriesTable.storeId, entry.storeId))).for("update");
    check(fresh?.business, "Historical entries are already paid; no settlement is required.");
    const b: Row = fresh.business;
    const duplicate = (b.payments ?? []).find((p: Row) => p.requestId === body.requestId);
    if (duplicate) return fresh;
    check(minor(body.amount) > 0 && minor(body.amount) <= minor(asBusinessEntry(fresh).amountDue), "Payment exceeds the outstanding amount.");
    const business = { ...b, payments: [...(b.payments ?? []), body] };
    const [row] = await tx.update(entriesTable).set({ business }).where(and(eq(entriesTable.id, id), eq(entriesTable.storeId, fresh.storeId))).returning();
    await tx.insert(entryAuditTable).values({ entryId: id, storeId: fresh.storeId, actorUserId: uid, action: "updated",
      voucherNumber: fresh.voucherNumber, entryDescription: fresh.description, oldValues: { business: fresh.business }, newValues: { business } });
    return row;
  });
  res.json(asBusinessEntry(result));
});
router.patch("/business/entries/:entryId/party", async (req, res): Promise<void> => {
  const params = UpdateBusinessEntryPartyParams.safeParse(req.params);
  const body = UpdateBusinessEntryPartyBody.safeParse(req.body);
  if (!params.success || !body.success) { res.status(400).json({ error: "Enter a valid party name." }); return; }
  const uid = userId(req), entry = await ownedEntry(uid, params.data.entryId);
  if (!entry) { res.status(404).json({ error: "Entry not found" }); return; }
  const party = body.data.party.trim();
  if (!party) { res.status(400).json({ error: "Enter a party name." }); return; }
  const result = await db.transaction(async tx => {
    const store = await lockStoreAndAssignVouchers(tx, entry.storeId, uid);
    if (!store) return null;
    const [fresh] = await tx.select().from(entriesTable)
      .where(and(eq(entriesTable.id, entry.id), eq(entriesTable.storeId, store.id))).for("update").limit(1);
    if (!fresh) return null;
    let oldParty = asBusinessEntry(fresh).party;
    if (!fresh.business) {
      const [correction] = await tx.select().from(businessRecordsTable).where(and(
        eq(businessRecordsTable.userId, uid), eq(businessRecordsTable.storeId, store.id),
        eq(businessRecordsTable.kind, "party-name"), eq(businessRecordsTable.key, String(fresh.id)),
      )).for("update").limit(1);
      oldParty = String(correction?.payload.party ?? "");
    }
    let updated: Row = fresh;
    if (fresh.business) {
      const business = { ...fresh.business, party };
      [updated] = await tx.update(entriesTable).set({ business })
        .where(and(eq(entriesTable.id, fresh.id), eq(entriesTable.storeId, store.id))).returning();
    } else {
      await tx.insert(businessRecordsTable).values({
        userId: uid, storeId: store.id, kind: "party-name", key: String(fresh.id), payload: { party },
      }).onConflictDoUpdate({
        target: [businessRecordsTable.userId, businessRecordsTable.kind, businessRecordsTable.key],
        set: { storeId: store.id, payload: { party } },
      });
      updated = { ...fresh, partyOverride: party };
    }
    await tx.insert(entryAuditTable).values({
      entryId: fresh.id, storeId: fresh.storeId, actorUserId: uid, action: "updated",
      voucherNumber: fresh.voucherNumber, entryDescription: fresh.description,
      oldValues: { party: oldParty }, newValues: { party },
    });
    return updated;
  });
  if (!result) { res.status(404).json({ error: "Entry not found" }); return; }
  res.json(UpdateBusinessEntryPartyResponse.parse(asBusinessEntry(result)));
});
router.post("/business/entries/:entryId/due-adjustments", async (req, res): Promise<void> => {
  const params = CreateBusinessDueAdjustmentParams.safeParse(req.params);
  const body = CreateBusinessDueAdjustmentBody.safeParse(req.body);
  if (!params.success || !body.success) { res.status(400).json({ error: "Check the adjustment amount, date and reason." }); return; }
  const uid = userId(req), entry = await ownedEntry(uid, params.data.entryId);
  if (!entry) { res.status(404).json({ error: "Entry not found" }); return; }
  const amountCents = minor(body.data.amount);
  check(amountCents !== 0, "Enter a non-zero adjustment amount.");
  check(validDate(body.data.date) && body.data.date >= entry.date && body.data.date <= today(), "Choose a valid adjustment date on or after the entry date.");
  const adjustment = {
    amount: money(amountCents), date: body.data.date, reason: body.data.reason.trim(), requestId: body.data.requestId,
  };
  check(adjustment.reason.length >= 3, "Enter a short reason for this adjustment.");
  const result = await db.transaction(async tx => {
    const store = await lockStoreAndAssignVouchers(tx, entry.storeId, uid);
    if (!store) return null;
    const [fresh] = await tx.select().from(entriesTable)
      .where(and(eq(entriesTable.id, entry.id), eq(entriesTable.storeId, store.id))).for("update").limit(1);
    if (!fresh) return null;
    check(fresh.business, "Due adjustments are available for new business entries only.");
    const oldBusiness = fresh.business;
    const oldAdjustments = (oldBusiness.dueAdjustments ?? []) as Row[];
    if (oldAdjustments.some(item => item.requestId === adjustment.requestId)) return fresh;
    const payments = (oldBusiness.payments ?? []) as Row[];
    const dueAtAdjustment = asBusinessEntry(fresh, adjustment.date).amountDue;
    check(minor(dueAtAdjustment) + amountCents >= 0, "The adjustment cannot reduce the amount due below zero.");
    const dueAdjustments = [...oldAdjustments, adjustment];
    ensureNonNegativeDueTimeline(oldBusiness.totalAmount, oldBusiness.initialPaid, payments, dueAdjustments);
    const business = { ...oldBusiness, dueAdjustments };
    const [updated] = await tx.update(entriesTable).set({ business })
      .where(and(eq(entriesTable.id, fresh.id), eq(entriesTable.storeId, store.id))).returning();
    await tx.insert(entryAuditTable).values({
      entryId: fresh.id, storeId: fresh.storeId, actorUserId: uid, action: "updated",
      voucherNumber: fresh.voucherNumber, entryDescription: fresh.description,
      oldValues: { amountDue: asBusinessEntry(fresh).amountDue },
      newValues: { amountDue: asBusinessEntry(updated).amountDue, adjustment },
    });
    return updated;
  });
  if (!result) { res.status(404).json({ error: "Entry not found" }); return; }
  res.json(CreateBusinessDueAdjustmentResponse.parse(asBusinessEntry(result)));
});
router.patch("/business/parties", async (req, res): Promise<void> => {
  const body = UpdateStorePartyNameBody.safeParse(req.body);
  if (!body.success) { res.status(400).json({ error: "Enter a valid customer or supplier name." }); return; }
  const uid = userId(req), storeId = body.data.storeId, oldName = body.data.oldName.trim(), newName = body.data.newName.trim();
  if (!oldName || !newName) { res.status(400).json({ error: "Enter a customer or supplier name." }); return; }
  if (!await ownedStore(uid, storeId)) { res.status(404).json({ error: "Shop not found" }); return; }
  const records = await db.select().from(entriesTable).where(eq(entriesTable.storeId, storeId));
  const corrected = await applyLegacyPartyCorrections(uid, storeId, records);
  const targetType = body.data.type === "customer" ? "income" : "expense";
  if (newName !== oldName && corrected.some(row => {
    const entry = asBusinessEntry(row);
    return entry.type === targetType && entry.party === newName;
  })) {
    res.status(409).json({ error: "A party with this name already exists." });
    return;
  }
  const matching = corrected.filter(row => {
    const entry = asBusinessEntry(row);
    return entry.type === targetType && entry.party === oldName;
  });
  if (!matching.length) { res.status(404).json({ error: "Party not found" }); return; }
  const updatedEntries = await db.transaction(async tx => {
    const store = await lockStoreAndAssignVouchers(tx, storeId, uid);
    if (!store) return 0;
    let updatedCount = 0;
    for (const target of matching) {
      const [fresh] = await tx.select().from(entriesTable)
        .where(and(eq(entriesTable.id, target.id), eq(entriesTable.storeId, storeId))).for("update").limit(1);
      if (!fresh) continue;
      let freshParty = asBusinessEntry(fresh).party;
      if (!fresh.business) {
        const [correction] = await tx.select().from(businessRecordsTable).where(and(
          eq(businessRecordsTable.userId, uid), eq(businessRecordsTable.storeId, storeId),
          eq(businessRecordsTable.kind, "party-name"), eq(businessRecordsTable.key, String(fresh.id)),
        )).for("update").limit(1);
        freshParty = String(correction?.payload.party ?? "");
      }
      const freshEntry = asBusinessEntry(fresh);
      if (freshEntry.type !== targetType || freshParty !== oldName) continue;
      if (fresh.business) {
        const business = { ...fresh.business, party: newName };
        await tx.update(entriesTable).set({ business })
          .where(and(eq(entriesTable.id, fresh.id), eq(entriesTable.storeId, storeId)));
      } else {
        await tx.insert(businessRecordsTable).values({
          userId: uid, storeId, kind: "party-name", key: String(fresh.id), payload: { party: newName },
        }).onConflictDoUpdate({
          target: [businessRecordsTable.userId, businessRecordsTable.kind, businessRecordsTable.key],
          set: { storeId, payload: { party: newName } },
        });
      }
      await tx.insert(entryAuditTable).values({
        entryId: fresh.id, storeId, actorUserId: uid, action: "updated",
        voucherNumber: fresh.voucherNumber, entryDescription: fresh.description,
        oldValues: { party: oldName }, newValues: { party: newName },
      });
      updatedCount += 1;
    }
    return updatedCount;
  });
  res.json(UpdateStorePartyNameResponse.parse({ updatedEntries }));
});
router.get("/business/reports", async (req, res) => {
  const q = GetBusinessReportQueryParams.parse(req.query);
  check(validDate(q.startDate) && validDate(q.endDate) && q.startDate <= q.endDate, "Choose a valid report period.");
  const store = await ownedStore(userId(req), q.storeId);
  if (!store) { res.status(404).json({ error: "Shop not found" }); return; }
  const records = await db.select().from(entriesTable).where(and(eq(entriesTable.storeId, q.storeId), lte(entriesTable.date, q.endDate)));
  const corrected = await applyLegacyPartyCorrections(userId(req), q.storeId, records);
  const categories = await db.select().from(categoriesTable).where(eq(categoriesTable.storeId, q.storeId));
  res.json(buildBusinessReport(store, corrected, q.startDate, q.endDate, q.currency, new Map(categories.map(c => [c.id, c.name]))));
});
router.get("/business/qr-options", async (req, res) => {
  const rows = await db.select().from(businessRecordsTable).where(and(eq(businessRecordsTable.userId, userId(req)), eq(businessRecordsTable.kind, "qr")));
  res.json(rows.map(r => ({ ...r.payload, id: r.id })));
});
router.post("/business/qr-options", async (req, res) => {
  const body = SavePaymentQrOptionBody.parse(req.body), uid = userId(req);
  if (body.kind === "upi") check(/^[a-zA-Z0-9._-]+@[a-zA-Z0-9.-]+$/.test(body.value), "Enter a valid UPI ID.");
  if (body.kind === "link") {
    const url = new URL(body.value); check(url.protocol === "https:" && !url.username && !url.password, "Use an HTTPS payment link without embedded credentials.");
  }
  if (body.kind === "image") body.value = await privateImage(body.value, uid);
  const [saved] = await db.insert(businessRecordsTable).values({ userId: uid, kind: "qr", key: crypto.randomUUID(), payload: body }).returning();
  res.json({ ...body, id: saved.id });
});
router.delete("/business/qr-options/:id", async (req, res) => {
  const [row] = await db.delete(businessRecordsTable).where(and(eq(businessRecordsTable.id, Number(req.params.id)),
    eq(businessRecordsTable.userId, userId(req)), eq(businessRecordsTable.kind, "qr"))).returning();
  if (!row) { res.status(404).json({ error: "Payment option not found" }); return; }
  res.json({ message: "Payment option removed" });
});
router.get("/business/barcodes/:barcode", async (req, res) => {
  check(/^[0-9]{6,18}$/.test(req.params.barcode), "Unsupported product barcode.");
  const [row] = await db.select().from(businessRecordsTable).where(and(eq(businessRecordsTable.userId, userId(req)),
    eq(businessRecordsTable.kind, "barcode"), eq(businessRecordsTable.key, req.params.barcode)));
  if (row) { res.json(row.payload); return; }
  // Open Food Facts is a public, best-effort name lookup. Prices are never guessed;
  // customers can save their own price in private account memory after review.
  try {
    const response = await fetch(`https://world.openfoodfacts.org/api/v2/product/${req.params.barcode}.json?fields=product_name,product_name_en,brands`, {
      signal: AbortSignal.timeout(2500),
      headers: { "User-Agent": "CashChatter/1.0 (barcode product-name lookup)" },
    });
    if (!response.ok) { res.json({}); return; }
    const result = await response.json() as { status?: number; product?: { product_name?: string; product_name_en?: string; brands?: string } };
    const product = result.product;
    const name = product?.product_name?.trim() || product?.product_name_en?.trim();
    res.json(result.status === 1 && name ? { name, brand: product?.brands ?? "" } : {});
  } catch {
    res.json({});
  }
});
router.put("/business/barcodes/:barcode", async (req, res) => {
  check(/^[0-9]{6,18}$/.test(req.params.barcode), "Unsupported product barcode.");
  const body = RememberBarcodeBody.parse(req.body), uid = userId(req);
  check(body.name?.trim() && body.price != null && body.currency, "Enter the product name, price and currency.");
  minor(body.price);
  await db.insert(businessRecordsTable).values({ userId: uid, kind: "barcode", key: req.params.barcode, payload: body })
    .onConflictDoUpdate({ target: [businessRecordsTable.userId, businessRecordsTable.kind, businessRecordsTable.key], set: { payload: body } });
  res.json(body);
});
router.get("/business/bills", async (req, res) => {
  const sid = Number(req.query.storeId), uid = userId(req);
  if (!await ownedStore(uid, sid)) { res.status(404).json({ error: "Shop not found" }); return; }
  const bills = await db.select().from(businessRecordsTable).where(and(eq(businessRecordsTable.userId, uid), eq(businessRecordsTable.storeId, sid), eq(businessRecordsTable.kind, "bill")));
  const shares = await db.select().from(businessRecordsTable).where(and(
    eq(businessRecordsTable.userId, uid), eq(businessRecordsTable.storeId, sid), eq(businessRecordsTable.kind, "bill-share"),
  ));
  const entries = await db.select().from(entriesTable).where(eq(entriesTable.storeId, sid));
  const origin = billShareOrigin();
  const shareByBillId = new Map(shares.map(share => [Number(share.payload.billRecordId), share]));
  res.json(bills.map(b => {
    const entry = entries.find(e => e.id === b.payload.entryId);
    const current = entry ? asBusinessEntry(entry) : b.payload.snapshot as Row;
    const share = shareByBillId.get(b.id);
    const publicShare = share && origin ? {
      url: new URL(`/bill/${String(share.payload.shareId)}`, origin).toString(),
      includePaymentQr: Boolean(share.payload.includePaymentQr),
    } : null;
    return { ...b.payload, id: b.id, amountPaidNow: current.amountPaid, amountDueNow: current.amountDue, publicShare };
  }));
});
router.post("/business/bills", async (req, res) => {
  const body = IssueBusinessBillBody.parse(req.body), uid = userId(req), entry = await ownedEntry(userId(req), body.entryId);
  if (!entry) { res.status(404).json({ error: "Entry not found" }); return; }
  const result = await db.transaction(async tx => {
    const store = await lockStoreAndAssignVouchers(tx, entry.storeId, uid);
    check(store, "Shop not found.");
    const [retry] = await tx.select().from(businessRecordsTable).where(and(eq(businessRecordsTable.userId, uid),
      eq(businessRecordsTable.kind, "bill"), eq(businessRecordsTable.key, `entry-${entry.id}`)));
    if (retry) return { ...retry.payload, id: retry.id };
    const [fresh] = await tx.select().from(entriesTable).where(and(eq(entriesTable.id, entry.id), eq(entriesTable.storeId, entry.storeId))).for("update");
    check(fresh, "Entry not found.");
    let data = asBusinessEntry(fresh);
    check(!data.legacy && data.type === "income", "Use the original invoice option for historical records; new bills require an Income entry.");
    const lineItems = normalizeDocumentItems(body.items, data.taxableValue);
    let qr: Row | null = null;
    if (body.addPaymentQr) {
      const [saved] = await tx.select().from(businessRecordsTable).where(and(eq(businessRecordsTable.userId, uid),
        eq(businessRecordsTable.id, body.qrOptionId ?? 0), eq(businessRecordsTable.kind, "qr"))).limit(1);
      check(saved, "Choose one of your saved payment QR options.");
      qr = saved.payload;
      check(qr.kind !== "upi" || data.currency === "INR", "UPI payment QR can only be used on rupee bills.");
    }
    const tip = minor(body.tip ?? 0);
    const b: Row = { ...fresh.business, billIssued: true };
    if (tip) {
      b.taxableValue = money(minor(b.taxableValue) + tip);
      b.totalAmount = money(minor(b.totalAmount) + tip);
      b.tip = money(tip);
    }
    const [updated] = await tx.update(entriesTable).set({ business: b, profit: String(b.taxableValue), total: String(b.totalAmount) })
      .where(and(eq(entriesTable.id, fresh.id), eq(entriesTable.storeId, store.id))).returning();
    data = asBusinessEntry(updated);
    const [counter] = await tx.update(storesTable).set({ invoiceCounter: sql`${storesTable.invoiceCounter} + 1` })
      .where(and(eq(storesTable.id, store.id), eq(storesTable.userId, uid))).returning();
    const number = `BILL-${String(counter.invoiceCounter).padStart(5, "0")}`;
    let qrValue: string | null = qr ? String(qr.value) : null;
    if (qr?.kind === "upi") qrValue = `upi://pay?${new URLSearchParams({ pa: String(qr.value), pn: store.name, am: data.amountDue.toFixed(2), cu: "INR", tn: number })}`;
    const snapshot = { ...data, shopName: store.name, shopAddress: store.address, shopContact: store.contact,
      shopLogoPath: store.logoPath, items: lineItems.items,
      number, customerName: body.customerName.trim(), issuedAt: new Date().toISOString(), subtotal: lineItems.subtotal,
      tip: money(tip), qrLabel: qr?.label ?? null, qrKind: qr?.kind ?? null, qrValue,
      qrDestination: qr?.kind === "upi" ? String(qr.value) : null,
      paymentLink: qr?.kind === "link" ? qrValue : null,
      thankYou: body.thankYou?.trim() || "Thank you for your business.", paymentNotice: "Payment goes directly to the shop owner." };
    const payload = { entryId: data.id, storeId: store.id, number, snapshot, amountPaidNow: data.amountPaid, amountDueNow: data.amountDue };
    const [record] = await tx.insert(businessRecordsTable).values({ userId: uid, storeId: store.id, kind: "bill", key: `entry-${entry.id}`, payload }).returning();
    return { ...payload, id: record.id };
  });
  res.json(result);
});
router.post("/business/bills/:billId/share", async (req, res) => {
  const body = CreateBusinessBillShareBody.parse(req.body);
  const uid = userId(req), billId = Number(req.params.billId);
  check(Number.isSafeInteger(billId) && billId > 0, "Choose a valid saved bill.");
  const [bill] = await db.select().from(businessRecordsTable).where(and(
    eq(businessRecordsTable.id, billId), eq(businessRecordsTable.userId, uid), eq(businessRecordsTable.kind, "bill"),
  )).limit(1);
  if (!bill) { res.status(404).json({ error: "Bill not found." }); return; }
  const origin = billShareOrigin();
  check(origin, "A trusted app domain is not configured for public bill links.");
  const result = await db.transaction(async tx => {
    const [existing] = await tx.select().from(businessRecordsTable).where(and(
      eq(businessRecordsTable.userId, uid), eq(businessRecordsTable.kind, "bill-share"),
      eq(businessRecordsTable.key, `bill-${bill.id}`),
    )).limit(1);
    const snapshot = bill.payload.snapshot as Row;
    const shareId = typeof existing?.payload.shareId === "string"
      ? existing.payload.shareId
      : randomBytes(32).toString("base64url");
    const includePaymentQr = Boolean(body.includePaymentQr && snapshot.qrKind && snapshot.qrValue);
    const payload = { billRecordId: bill.id, shareId, includePaymentQr, updatedAt: new Date().toISOString() };
    if (existing) {
      await tx.update(businessRecordsTable).set({ payload }).where(eq(businessRecordsTable.id, existing.id));
    } else {
      await tx.insert(businessRecordsTable).values({
        userId: uid, storeId: bill.storeId, kind: "bill-share", key: `bill-${bill.id}`, payload,
      });
    }
    const url = new URL(`/bill/${shareId}`, origin).toString();
    const [entry] = await tx.select().from(entriesTable).where(eq(entriesTable.id, Number(bill.payload.entryId))).limit(1);
    const current = entry ? asBusinessEntry(entry) : snapshot;
    return { url, includePaymentQr, messageText: billCustomerMessage(snapshot, url, Number(current.amountDue ?? snapshot.amountDue ?? 0)) };
  });
  res.json(CreateBusinessBillShareResponse.parse(result));
});
router.delete("/business/bills/:billId/share", async (req, res) => {
  const uid = userId(req), billId = Number(req.params.billId);
  if (!Number.isSafeInteger(billId) || billId <= 0) { res.status(404).json({ error: "Bill not found." }); return; }
  const [deleted] = await db.delete(businessRecordsTable).where(and(
    eq(businessRecordsTable.userId, uid), eq(businessRecordsTable.kind, "bill-share"),
    eq(businessRecordsTable.key, `bill-${billId}`),
  )).returning({ id: businessRecordsTable.id });
  res.json({ message: deleted ? "Public bill link revoked." : "No active public bill link." });
});
router.get("/public/bills/:shareId", async (req, res) => {
  const share = await findBillShare(String(req.params.shareId));
  if (!share) { res.status(404).json({ error: "This bill link is unavailable." }); return; }
  const [bill] = await db.select().from(businessRecordsTable).where(and(
    eq(businessRecordsTable.id, Number(share.payload.billRecordId)),
    eq(businessRecordsTable.userId, share.userId), eq(businessRecordsTable.kind, "bill"),
  )).limit(1);
  if (!bill) { res.status(404).json({ error: "This bill link is unavailable." }); return; }
  const snapshot = bill.payload.snapshot as Row;
  const [entry] = await db.select().from(entriesTable).where(and(
    eq(entriesTable.id, Number(bill.payload.entryId)), eq(entriesTable.storeId, Number(bill.storeId)),
  )).limit(1);
  const current = entry ? asBusinessEntry(entry) : snapshot;
  const origin = billShareOrigin();
  check(origin, "A trusted app domain is not configured for public bill links.");
  const shareUrl = new URL(`/bill/${String(share.payload.shareId)}`, origin).toString();
  const includePaymentQr = Boolean(share.payload.includePaymentQr && snapshot.qrKind && snapshot.qrValue);
  const amountDue = Number(current.amountDue ?? snapshot.amountDue ?? 0);
  const currency = snapshot.currency === "USD" ? "USD" : "INR";
  let qrValue: string | null = null;
  let qrDestination: string | null = null;
  let paymentLink: string | null = null;
  let qrImageUrl: string | null = null;
  if (includePaymentQr && snapshot.qrKind === "upi" && snapshot.qrDestination) {
    qrDestination = String(snapshot.qrDestination);
    qrValue = `upi://pay?${new URLSearchParams({
      pa: qrDestination, pn: String(snapshot.shopName), ...(amountDue > 0 ? { am: amountDue.toFixed(2) } : {}),
      cu: "INR", tn: String(snapshot.number),
    })}`;
  } else if (includePaymentQr && snapshot.qrKind === "link") {
    paymentLink = String(snapshot.paymentLink ?? snapshot.qrValue);
    qrValue = paymentLink;
  } else if (includePaymentQr && snapshot.qrKind === "image") {
    qrImageUrl = new URL(`/api/public/bills/${String(share.payload.shareId)}/qr`, origin).toString();
  }
  const response = {
    storeName: String(snapshot.shopName), storeAddress: snapshot.shopAddress ?? null, storeContact: snapshot.shopContact ?? null,
    storeLogoPath: null, storeLogoUrl: snapshot.shopLogoPath
      ? new URL(`/api/public/bills/${String(share.payload.shareId)}/logo`, origin).toString()
      : null,
    customerName: String(snapshot.customerName || "Customer"), number: String(snapshot.number), date: String(snapshot.date),
    currency, description: String(snapshot.description ?? ""), items: Array.isArray(snapshot.items) ? snapshot.items : [],
    subtotal: Number(snapshot.subtotal ?? snapshot.taxableValue ?? 0), gstApplicable: Boolean(snapshot.gstApplicable),
    gstRate: snapshot.gstRate ?? null, gstAmount: Number(snapshot.gstAmount ?? 0),
    totalAmount: Number(snapshot.totalAmount ?? 0), amountPaid: Number(current.amountPaid ?? snapshot.amountPaid ?? 0),
    amountDue, paymentMethod: String(snapshot.paymentMethod ?? ""), thankYou: String(snapshot.thankYou ?? ""),
    includePaymentQr, qrKind: includePaymentQr ? snapshot.qrKind : null, qrLabel: includePaymentQr ? snapshot.qrLabel ?? null : null,
    qrValue, qrDestination, qrImageUrl, paymentLink,
    messageText: billCustomerMessage(snapshot, shareUrl, amountDue),
  };
  res.setHeader("Cache-Control", "private, no-store");
  res.json(GetPublicBusinessBillResponse.parse(response));
});
router.get("/public/bills/:shareId/qr", async (req, res) => streamBillImage(req, res, String(req.params.shareId), "qr"));
router.get("/public/bills/:shareId/logo", async (req, res) => streamBillImage(req, res, String(req.params.shareId), "logo"));
router.use("/business", (error: any, _req: any, res: any, _next: any) => {
  // Only validation/business messages are surfaced; database/provider details are never returned.
  if (error?.name === "ZodError") { res.status(400).json({ error: "Check the required fields, date and amounts." }); return; }
  const isDatabaseError = error?.code || error?.cause || /query|database|connection|bucket|token|credential|sql/i.test(error?.message ?? "");
  res.status(isDatabaseError ? 503 : 400).json({ error: isDatabaseError ? "This operation is temporarily unavailable. Please try again." : error?.message ?? "Unable to complete this operation." });
});
export default router;
