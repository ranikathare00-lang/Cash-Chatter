import { Router } from "express";
import { and, eq, gte, lte, inArray, isNull, asc, desc, lt } from "drizzle-orm";
import { db, entriesTable, storesTable, categoriesTable, entryAuditTable } from "@workspace/db";
import { ObjectStorageService } from "../lib/objectStorage";
import {
  CreateEntryBody, UpdateEntryBody, UpdateEntryParams, DeleteEntryParams,
  ListEntriesQueryParams, GetDailySummaryQueryParams, ListEntriesResponse,
  ListEntriesResponseItem, UpdateEntryResponse, DeleteEntryResponse, GetDailySummaryResponse,
  GetEntryAuditParams, GetEntryAuditResponse, ListDeletedEntryAuditQueryParams, ListDeletedEntryAuditResponse,
} from "@workspace/api-zod";
import { assignMissingVouchers, lockStoreAndAssignVouchers, nextStoreVoucher } from "../lib/vouchers";
import { matchesEntrySearch } from "../lib/entrySearch";
import { deleteEntryWithAudit } from "../lib/entryDeletion";
import { calculateBalancePeriod, centsMoney, moneyCents } from "../lib/accounting";

const router = Router();
const objectStorageService = new ObjectStorageService();
const money = (value: number) => Math.round((value + Number.EPSILON) * 100) / 100;
const isPrivateObjectUrl = (value: string) =>
  value.startsWith("/objects/") || value.startsWith("/api/storage/objects/");

async function prepareEntryImage(
  rawImageUrl: string | null | undefined,
  userId: number,
  existingImageUrl?: string | null,
): Promise<{ ok: boolean; imageUrl: string | null | undefined }> {
  if (rawImageUrl == null || !isPrivateObjectUrl(rawImageUrl)) {
    return { ok: true, imageUrl: rawImageUrl };
  }

  const normalizedPath = objectStorageService.normalizeObjectEntityPath(rawImageUrl);
  if (normalizedPath.startsWith(`/objects/uploads/${userId}/`)) {
    const ok = await objectStorageService.validateUserImagePath(normalizedPath, userId);
    return { ok, imageUrl: normalizedPath };
  }

  // Unscoped legacy object paths can only remain attached to the same already-owned
  // entry. They still undergo actual image signature and metadata validation.
  if (
    existingImageUrl != null &&
    objectStorageService.normalizeObjectEntityPath(existingImageUrl) === normalizedPath
  ) {
    const ok = (await objectStorageService.getValidatedImageContentType(normalizedPath, true)) !== null;
    return { ok, imageUrl: normalizedPath };
  }

  return { ok: false, imageUrl: normalizedPath };
}
function requireAuth(req: any, res: any): number | null {
  if (!req.session?.userId) { res.status(401).json({ error: "Not authenticated" }); return null; }
  return req.session.userId as number;
}
const todayDate = () => new Date().toISOString().slice(0, 10);
const isIsoDate = (value: string) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
};
const asEntry = (e: typeof entriesTable.$inferSelect, storeName?: string) => ({
  ...e, invest: Number(e.invest), profit: Number(e.profit), total: Number(e.total),
  taxPaid: e.taxPaid == null ? null : Number(e.taxPaid),
  imageUrl: e.imageUrl ?? null, categoryId: e.categoryId ?? null, voucherNumber: e.voucherNumber ?? null,
  ...(storeName === undefined ? {} : { storeName }), createdAt: e.createdAt.toISOString(), updatedAt: e.updatedAt.toISOString(),
});
function auditValues(entry: typeof entriesTable.$inferSelect) {
  return {
    description: entry.description, invest: Number(entry.invest), profit: Number(entry.profit),
    total: Number(entry.total), paymentMethod: entry.paymentMethod, date: entry.date,
    categoryId: entry.categoryId, taxPaid: entry.taxPaid == null ? null : Number(entry.taxPaid),
    imageUrl: entry.imageUrl, voucherNumber: entry.voucherNumber,
  };
}
async function backfillOwnedStoreVouchers(storeIds: number[]) {
  if (!storeIds.length) return;
  await db.transaction(async tx => {
    for (const storeId of storeIds) {
      const [store] = await tx.select({ id: storesTable.id, userId: storesTable.userId }).from(storesTable)
        .where(eq(storesTable.id, storeId)).for("update").limit(1);
      if (store) await assignMissingVouchers(tx, storeId, store.userId);
    }
  });
}

async function ownedStoreIds(userId: number): Promise<number[]> {
  const stores = await db.select({ id: storesTable.id }).from(storesTable).where(eq(storesTable.userId, userId));
  return stores.map(store => store.id);
}
async function categoryIsOwned(categoryId: number, storeId: number): Promise<boolean> {
  const [category] = await db.select({ id: categoriesTable.id }).from(categoriesTable)
    .where(and(eq(categoriesTable.id, categoryId), eq(categoriesTable.storeId, storeId))).limit(1);
  return !!category;
}

router.get("/entries/summary", async (req, res): Promise<void> => {
  const userId = requireAuth(req, res); if (!userId) return;
  const parsed = GetDailySummaryQueryParams.safeParse({ storeId: Number(req.query.storeId), date: req.query.date });
  if (!parsed.success) { res.status(400).json({ error: parsed.error.message }); return; }
  const { storeId, date = todayDate() } = parsed.data;
  const [store] = await db.select().from(storesTable)
    .where(and(eq(storesTable.id, storeId), eq(storesTable.userId, userId))).limit(1);
  if (!store) { res.status(404).json({ error: "Store not found" }); return; }
  const entries = await db.select().from(entriesTable).where(and(eq(entriesTable.storeId, storeId), eq(entriesTable.date, date)));
  const previousEntries = await db.select({ invest: entriesTable.invest, profit: entriesTable.profit })
    .from(entriesTable).where(and(eq(entriesTable.storeId, storeId), lt(entriesTable.date, date)));
  const balancePeriod = calculateBalancePeriod(Number(store.openingBalance), previousEntries, entries);
  const { periodTotals: daily, openingBalance, closingBalance } = balancePeriod;
  let byCashCents = 0, byUpiCents = 0, byBankCents = 0;
  for (const e of entries) {
    const impact = moneyCents(Number(e.profit)) - moneyCents(Number(e.invest));
    if (e.paymentMethod === "Cash") byCashCents += impact;
    else if (e.paymentMethod === "UPI") byUpiCents += impact;
    else if (e.paymentMethod === "Bank") byBankCents += impact;
  }
  res.json(GetDailySummaryResponse.parse({
    date,
    totalInvest: daily.invest,
    totalRevenue: daily.revenue,
    totalProfit: daily.profit,
    totalNet: daily.profit,
    openingBalance,
    closingBalance,
    byCash: centsMoney(byCashCents),
    byUpi: centsMoney(byUpiCents),
    byBank: centsMoney(byBankCents),
    entryCount: entries.length,
  }));
});

router.get("/entries", async (req, res): Promise<void> => {
  const userId = requireAuth(req, res); if (!userId) return;
  const parsed = ListEntriesQueryParams.safeParse({
    ...req.query,
    ...(req.query.uncategorized === undefined
      ? {}
      : { uncategorized: req.query.uncategorized === "true" }),
  });
  if (!parsed.success) { res.status(400).json({ error: parsed.error.message }); return; }
  const { storeId, date, startDate, endDate, categoryId, paymentMethod, search, uncategorized } = parsed.data;
  // A voucher/description search should cover all dates unless the caller
  // explicitly supplied a date range; the daily cashbook still defaults to today.
  const requestedDate = date ?? (storeId !== undefined && !startDate && !endDate && !search ? todayDate() : undefined);
  const stores = await db.select().from(storesTable).where(eq(storesTable.userId, userId));
  const allowedStores = storeId === undefined ? stores : stores.filter(s => s.id === storeId);
  if (storeId !== undefined && !allowedStores.length) { res.status(404).json({ error: "Store not found" }); return; }
  const storeIds = allowedStores.map(s => s.id);
  if (!storeIds.length) { res.json([]); return; }
  await backfillOwnedStoreVouchers(storeIds);
  let rows = await db.select().from(entriesTable).where(and(
    inArray(entriesTable.storeId, storeIds),
    ...(requestedDate ? [eq(entriesTable.date, requestedDate)] : []),
    ...(startDate ? [gte(entriesTable.date, startDate)] : []),
    ...(endDate ? [lte(entriesTable.date, endDate)] : []),
    ...(categoryId !== undefined ? [eq(entriesTable.categoryId, categoryId)] : []),
    ...(uncategorized ? [isNull(entriesTable.categoryId)] : []),
    ...(paymentMethod ? [eq(entriesTable.paymentMethod, paymentMethod)] : []),
  ));
  const categoryRows = await db.select().from(categoriesTable).where(inArray(categoriesTable.storeId, storeIds));
  const categoryNames = new Map(categoryRows.map(category => [category.id, category.name]));
  if (categoryId !== undefined) {
    if (!categoryRows.some(category => category.id === categoryId)) { res.status(404).json({ error: "Category not found" }); return; }
    rows = rows.filter(row => row.categoryId === categoryId);
  }
  if (search) {
    rows = rows.filter(e => {
      const storeName = stores.find(store => store.id === e.storeId)?.name ?? "";
      const categoryName = e.categoryId == null ? "Uncategorized" : categoryNames.get(e.categoryId) ?? "";
      return matchesEntrySearch(e, storeName, categoryName, search)
        || [e.paymentMethod, e.voucherNumber ?? ""].some(value =>
          value.toLocaleLowerCase().includes(search.toLocaleLowerCase()));
    });
  }
  const storeNames = new Map(stores.map(s => [s.id, s.name]));
  const mapped = rows.map(e => asEntry(e, storeNames.get(e.storeId)));
  const sortBy = parsed.data.sortBy ?? "date";
  const direction = parsed.data.sortOrder === "asc" ? 1 : -1;
  mapped.sort((a, b) => {
    const left = sortBy === "store" ? a.storeName : sortBy === "category"
      ? (a.categoryId == null ? "Uncategorized" : categoryNames.get(a.categoryId) ?? "") : a[sortBy as "date"];
    const right = sortBy === "store" ? b.storeName : sortBy === "category"
      ? (b.categoryId == null ? "Uncategorized" : categoryNames.get(b.categoryId) ?? "") : b[sortBy as "date"];
    if (typeof left === "number" && typeof right === "number") return (left - right) * direction;
    return String(left).localeCompare(String(right), undefined, { numeric: true }) * direction;
  });
  res.json(ListEntriesResponse.parse(mapped));
});

router.post("/entries", async (req, res): Promise<void> => {
  const userId = requireAuth(req, res); if (!userId) return;
  const parsed = CreateEntryBody.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: parsed.error.message }); return; }
  const { storeId, description, invest, profit, paymentMethod, imageUrl, categoryId, taxPaid } = parsed.data;
  const date = parsed.data.date ?? todayDate();
  if (!isIsoDate(date)) { res.status(400).json({ error: "Date must be a valid ISO date" }); return; }
  const [store] = await db.select({ id: storesTable.id }).from(storesTable)
    .where(and(eq(storesTable.id, storeId), eq(storesTable.userId, userId))).limit(1);
  if (!store) { res.status(404).json({ error: "Store not found" }); return; }
  if (categoryId != null && !(await categoryIsOwned(categoryId, storeId))) {
    res.status(400).json({ error: "Category does not belong to this store" }); return;
  }
  if (taxPaid != null && taxPaid > invest) {
    res.status(400).json({ error: "GST paid cannot exceed Invest" }); return;
  }
  const image = await prepareEntryImage(imageUrl, userId);
  if (!image.ok) { res.status(400).json({ error: "Receipt upload is not owned or is not a valid image" }); return; }
  const entry = await db.transaction(async tx => {
    const lockedStore = await lockStoreAndAssignVouchers(tx, storeId, userId);
    if (!lockedStore) return null;
    const number = await nextStoreVoucher(tx, storeId, date, userId);
    const [created] = await tx.insert(entriesTable).values({
      storeId, description, invest: String(invest), profit: String(profit),
      total: String(money(invest + profit)), paymentMethod, date, imageUrl: image.imageUrl ?? null,
      categoryId: categoryId ?? null, taxPaid: taxPaid == null ? null : String(taxPaid), voucherNumber: number,
    }).returning();
    await tx.insert(entryAuditTable).values({
      entryId: created.id, storeId, actorUserId: userId, action: "created", voucherNumber: number,
      entryDescription: created.description, oldValues: null, newValues: auditValues(created),
    });
    return created;
  });
  if (!entry) { res.status(404).json({ error: "Store not found" }); return; }
  res.status(201).json(ListEntriesResponseItem.parse(asEntry(entry)));
});

router.patch("/entries/:entryId", async (req, res): Promise<void> => {
  const userId = requireAuth(req, res); if (!userId) return;
  const params = UpdateEntryParams.safeParse(req.params);
  const body = UpdateEntryBody.safeParse(req.body);
  if (!params.success || !body.success) { res.status(400).json({ error: "Invalid entry update" }); return; }
  const [existing] = await db.select().from(entriesTable).where(eq(entriesTable.id, params.data.entryId)).limit(1);
  if (!existing) { res.status(404).json({ error: "Entry not found" }); return; }
  const [store] = await db.select({ id: storesTable.id }).from(storesTable)
    .where(and(eq(storesTable.id, existing.storeId), eq(storesTable.userId, userId))).limit(1);
  if (!store) { res.status(404).json({ error: "Entry not found" }); return; }
  if (existing.business) {
    res.status(409).json({ error: "Use the current transaction editor to preserve GST, payments and currency." }); return;
  }
  if (body.data.categoryId != null && !(await categoryIsOwned(body.data.categoryId, existing.storeId))) {
    res.status(400).json({ error: "Category does not belong to this store" }); return;
  }
  const updatedInvest = body.data.invest ?? Number(existing.invest);
  const updatedTaxPaid = body.data.taxPaid === undefined ? existing.taxPaid : body.data.taxPaid;
  if (updatedTaxPaid != null && Number(updatedTaxPaid) > updatedInvest) {
    res.status(400).json({ error: "GST paid cannot exceed Invest" }); return;
  }
  const image = body.data.imageUrl === undefined
    ? { ok: true, imageUrl: undefined }
    : await prepareEntryImage(body.data.imageUrl, userId, existing.imageUrl);
  if (!image.ok) { res.status(400).json({ error: "Receipt upload is not owned or is not a valid image" }); return; }
  const invest = body.data.invest ?? Number(existing.invest);
  const profit = body.data.profit ?? Number(existing.profit);
  const { taxPaid: _taxPaid, ...entryFields } = body.data;
  const update = {
    ...entryFields,
    invest: String(invest), profit: String(profit), total: String(money(invest + profit)),
    ...(body.data.categoryId === undefined ? {} : { categoryId: body.data.categoryId }),
    ...(body.data.date === undefined ? {} : { date: body.data.date }),
    ...(body.data.imageUrl === undefined ? {} : { imageUrl: image.imageUrl }),
  };
  const updated = await db.transaction(async tx => {
    const lockedStore = await lockStoreAndAssignVouchers(tx, existing.storeId, userId);
    if (!lockedStore) return null;
    const [fresh] = await tx.select().from(entriesTable)
      .where(and(eq(entriesTable.id, existing.id), eq(entriesTable.storeId, existing.storeId))).limit(1);
    if (!fresh) return null;
    const [row] = await tx.update(entriesTable).set({
      ...update,
      ...(body.data.taxPaid === undefined ? {} : { taxPaid: body.data.taxPaid == null ? null : String(body.data.taxPaid) }),
    }).where(eq(entriesTable.id, fresh.id)).returning();
    await tx.insert(entryAuditTable).values({
      entryId: fresh.id, storeId: fresh.storeId, actorUserId: userId, action: "updated",
      voucherNumber: fresh.voucherNumber, entryDescription: row.description,
      oldValues: auditValues(fresh), newValues: auditValues(row),
    });
    return row;
  });
  if (!updated) { res.status(404).json({ error: "Entry not found" }); return; }
  res.json(UpdateEntryResponse.parse(asEntry(updated)));
});

router.delete("/entries/:entryId", async (req, res): Promise<void> => {
  const userId = requireAuth(req, res); if (!userId) return;
  const params = DeleteEntryParams.safeParse(req.params);
  if (!params.success) { res.status(400).json({ error: "Invalid entry ID" }); return; }
  const [entry] = await db.select().from(entriesTable).where(eq(entriesTable.id, params.data.entryId)).limit(1);
  if (!entry) { res.status(404).json({ error: "Entry not found" }); return; }
  const [store] = await db.select({ id: storesTable.id }).from(storesTable)
    .where(and(eq(storesTable.id, entry.storeId), eq(storesTable.userId, userId))).limit(1);
  if (!store) { res.status(404).json({ error: "Entry not found" }); return; }
  if (entry.business && ((entry.business.payments as unknown[] | undefined)?.length || entry.business.billIssued)) {
    res.status(409).json({ error: "Entries with bills or later payments must be corrected, not deleted." }); return;
  }
  const deleted = await db.transaction(async tx => deleteEntryWithAudit({
    lockOwnedStore: async () => !!(await lockStoreAndAssignVouchers(tx, entry.storeId, userId)),
    loadFreshEntry: async () => {
      const [fresh] = await tx.select().from(entriesTable)
        .where(and(eq(entriesTable.id, entry.id), eq(entriesTable.storeId, entry.storeId))).limit(1);
      return fresh ?? null;
    },
    deleteEntry: async fresh => {
      const [deletedEntry] = await tx.delete(entriesTable)
        .where(and(eq(entriesTable.id, fresh.id), eq(entriesTable.storeId, fresh.storeId))).returning({ id: entriesTable.id });
      return !!deletedEntry;
    },
    writeAudit: async fresh => {
      await tx.insert(entryAuditTable).values({
        entryId: fresh.id, storeId: fresh.storeId, actorUserId: userId, action: "deleted",
        voucherNumber: fresh.voucherNumber, entryDescription: fresh.description,
        oldValues: auditValues(fresh), newValues: null,
      });
    },
  }));
  if (!deleted) {
    res.status(404).json({ error: "Entry not found" });
    return;
  }
  res.json(DeleteEntryResponse.parse({ message: "Entry deleted" }));
});

function auditJson(event: typeof entryAuditTable.$inferSelect) {
  return { ...event, createdAt: event.createdAt.toISOString() };
}

router.get("/entries/:entryId/audit", async (req, res): Promise<void> => {
  const userId = requireAuth(req, res); if (!userId) return;
  const params = GetEntryAuditParams.safeParse(req.params);
  if (!params.success) { res.status(400).json({ error: "Invalid entry ID" }); return; }
  const events = await db.select({ event: entryAuditTable }).from(entryAuditTable)
    .innerJoin(storesTable, eq(entryAuditTable.storeId, storesTable.id))
    .where(and(eq(entryAuditTable.entryId, params.data.entryId), eq(storesTable.userId, userId)))
    .orderBy(asc(entryAuditTable.createdAt), asc(entryAuditTable.id));
  if (!events.length) {
    const [entry] = await db.select({ id: entriesTable.id }).from(entriesTable)
      .innerJoin(storesTable, eq(entriesTable.storeId, storesTable.id))
      .where(and(eq(entriesTable.id, params.data.entryId), eq(storesTable.userId, userId))).limit(1);
    if (!entry) { res.status(404).json({ error: "Entry not found" }); return; }
  }
  res.json(GetEntryAuditResponse.parse(events.map(row => auditJson(row.event))));
});

router.get("/audit/deleted", async (req, res): Promise<void> => {
  const userId = requireAuth(req, res); if (!userId) return;
  const parsed = ListDeletedEntryAuditQueryParams.safeParse(req.query);
  if (!parsed.success) { res.status(400).json({ error: parsed.error.message }); return; }
  if (parsed.data.storeId !== undefined) {
    const [owned] = await db.select({ id: storesTable.id }).from(storesTable)
      .where(and(eq(storesTable.id, parsed.data.storeId), eq(storesTable.userId, userId))).limit(1);
    if (!owned) { res.status(404).json({ error: "Store not found" }); return; }
  }
  const ownedStores = await db.select({ id: storesTable.id }).from(storesTable).where(eq(storesTable.userId, userId));
  const storeIds = parsed.data.storeId === undefined ? ownedStores.map(store => store.id) : [parsed.data.storeId];
  if (!storeIds.length) { res.json([]); return; }
  const events = await db.select({ event: entryAuditTable }).from(entryAuditTable)
    .innerJoin(storesTable, eq(entryAuditTable.storeId, storesTable.id))
    .where(and(inArray(entryAuditTable.storeId, storeIds), eq(storesTable.userId, userId),
      eq(entryAuditTable.action, "deleted")))
    .orderBy(desc(entryAuditTable.createdAt)).limit(parsed.data.limit);
  res.json(ListDeletedEntryAuditResponse.parse(events.map(row => auditJson(row.event))));
});

export default router;