import { Router } from "express";
import { and, eq, isNull, isNotNull } from "drizzle-orm";
import {
  db, storesTable, categoriesTable, recurringExpensesTable,
} from "@workspace/db";
import {
  CreateStoreBody, UpdateStoreBody, UpdateStoreParams, ArchiveStoreParams,
  RestoreStoreParams, UpdateStoreSettingsParams, UpdateStoreSettingsBody,
  ListCategoriesParams, CreateCategoryParams, CreateCategoryBody, UpdateCategoryParams, UpdateCategoryBody,
  ListRecurringExpensesParams, CreateRecurringExpenseParams, CreateRecurringExpenseBody,
  DeleteRecurringExpenseParams, ListStoresResponse, ListArchivedStoresResponse,
  UpdateStoreResponse, ArchiveStoreResponse, RestoreStoreResponse,
  UpdateStoreSettingsResponse, ListCategoriesResponse, ListCategoriesResponseItem, UpdateCategoryResponse,
  ListRecurringExpensesResponse, ListRecurringExpensesResponseItem, DeleteRecurringExpenseResponse,
} from "@workspace/api-zod";
import { ObjectStorageService } from "../lib/objectStorage";

const router = Router();
const BUILT_IN_CATEGORIES = ["Rent", "Stock/Inventory", "Salary", "Utilities", "Other"];
const objectStorageService = new ObjectStorageService();

function auth(req: any, res: any): number | null {
  if (!req.session?.userId) {
    res.status(401).json({ error: "Not authenticated" });
    return null;
  }
  return req.session.userId as number;
}

function storeJson(store: typeof storesTable.$inferSelect) {
  return {
    ...store, openingBalance: Number(store.openingBalance),
    createdAt: store.createdAt.toISOString(), archived: store.archivedAt !== null,
  };
}

async function hasStore(userId: number, storeId: number): Promise<boolean> {
  const [store] = await db.select({ id: storesTable.id }).from(storesTable)
    .where(and(eq(storesTable.id, storeId), eq(storesTable.userId, userId))).limit(1);
  return !!store;
}

router.get("/stores", async (req, res): Promise<void> => {
  const userId = auth(req, res); if (!userId) return;
  const stores = await db.select().from(storesTable)
    .where(and(eq(storesTable.userId, userId), isNull(storesTable.archivedAt)));
  res.json(ListStoresResponse.parse(stores.map(storeJson)));
});

router.get("/stores/archived", async (req, res): Promise<void> => {
  const userId = auth(req, res); if (!userId) return;
  const stores = await db.select().from(storesTable)
    .where(and(eq(storesTable.userId, userId), isNotNull(storesTable.archivedAt)));
  res.json(ListArchivedStoresResponse.parse(stores.map(storeJson)));
});

router.post("/stores", async (req, res): Promise<void> => {
  const userId = auth(req, res); if (!userId) return;
  const parsed = CreateStoreBody.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: parsed.error.message }); return; }
  const store = await db.transaction(async tx => {
    const [created] = await tx.insert(storesTable).values({ userId, name: parsed.data.name }).returning();
    await tx.insert(categoriesTable).values(BUILT_IN_CATEGORIES.map(name => ({
      storeId: created.id, name, builtIn: true,
    })));
    return created;
  });
  res.status(201).json(UpdateStoreResponse.parse(storeJson(store)));
});

router.patch("/stores/:storeId", async (req, res): Promise<void> => {
  const userId = auth(req, res); if (!userId) return;
  const params = UpdateStoreParams.safeParse(req.params);
  const body = UpdateStoreBody.safeParse(req.body);
  if (!params.success || !body.success) { res.status(400).json({ error: "Invalid store update" }); return; }
  const [store] = await db.update(storesTable).set(body.data)
    .where(and(eq(storesTable.id, params.data.storeId), eq(storesTable.userId, userId))).returning();
  if (!store) { res.status(404).json({ error: "Store not found" }); return; }
  res.json(UpdateStoreResponse.parse(storeJson(store)));
});

async function setArchived(req: any, res: any, archived: boolean): Promise<void> {
  const userId = auth(req, res); if (!userId) return;
  const parsed = (archived ? ArchiveStoreParams : RestoreStoreParams).safeParse(req.params);
  if (!parsed.success) { res.status(400).json({ error: "Invalid store ID" }); return; }
  const [store] = await db.update(storesTable)
    .set({ archivedAt: archived ? new Date() : null })
    .where(and(eq(storesTable.id, parsed.data.storeId), eq(storesTable.userId, userId))).returning();
  if (!store) { res.status(404).json({ error: "Store not found" }); return; }
  const json = storeJson(store);
  res.json(archived ? ArchiveStoreResponse.parse(json) : RestoreStoreResponse.parse(json));
}
router.post("/stores/:storeId/archive", (req, res) => setArchived(req, res, true));
router.post("/stores/:storeId/restore", (req, res) => setArchived(req, res, false));

router.patch("/stores/:storeId/settings", async (req, res): Promise<void> => {
  const userId = auth(req, res); if (!userId) return;
  const params = UpdateStoreSettingsParams.safeParse(req.params);
  const body = UpdateStoreSettingsBody.safeParse(req.body);
  if (!params.success || !body.success) { res.status(400).json({ error: "Invalid store settings" }); return; }
  if (body.data.logoPath && !body.data.logoPath.startsWith(`/objects/uploads/${userId}/`)) {
    res.status(400).json({ error: "Logo must be an uploaded image owned by this account" }); return;
  }
  if (body.data.logoPath && !(await objectStorageService.validateUserImagePath(body.data.logoPath, userId))) {
    res.status(400).json({ error: "Logo upload is missing, too large, or is not a valid image" }); return;
  }
  const [store] = await db.update(storesTable).set(body.data)
    .where(and(eq(storesTable.id, params.data.storeId), eq(storesTable.userId, userId))).returning();
  if (!store) { res.status(404).json({ error: "Store not found" }); return; }
  res.json(UpdateStoreSettingsResponse.parse(storeJson(store)));
});

router.get("/stores/:storeId/categories", async (req, res): Promise<void> => {
  const userId = auth(req, res); if (!userId) return;
  const params = ListCategoriesParams.safeParse(req.params);
  if (!params.success) { res.status(400).json({ error: "Invalid store ID" }); return; }
  if (!(await hasStore(userId, params.data.storeId))) { res.status(404).json({ error: "Store not found" }); return; }
  const [hasBuiltIns] = await db.select({ id: categoriesTable.id }).from(categoriesTable)
    .where(and(eq(categoriesTable.storeId, params.data.storeId), eq(categoriesTable.builtIn, true))).limit(1);
  if (!hasBuiltIns) {
    await db.insert(categoriesTable).values(BUILT_IN_CATEGORIES.map(name => ({
      storeId: params.data.storeId, name, builtIn: true,
    }))).onConflictDoNothing();
  }
  const custom = await db.select().from(categoriesTable).where(eq(categoriesTable.storeId, params.data.storeId));
  res.json(ListCategoriesResponse.parse([
    ...custom.map(c => ({ id: c.id, name: c.name, builtIn: c.builtIn })),
  ]));
});

router.post("/stores/:storeId/categories", async (req, res): Promise<void> => {
  const userId = auth(req, res); if (!userId) return;
  const params = CreateCategoryParams.safeParse(req.params);
  const body = CreateCategoryBody.safeParse(req.body);
  if (!params.success || !body.success) { res.status(400).json({ error: "Invalid category" }); return; }
  if (!(await hasStore(userId, params.data.storeId))) { res.status(404).json({ error: "Store not found" }); return; }
  const name = body.data.name.trim();
  if (!name || BUILT_IN_CATEGORIES.some(item => item.toLowerCase() === name.toLowerCase())) {
    res.status(400).json({ error: "Category name is empty or reserved" }); return;
  }
  try {
    const [category] = await db.insert(categoriesTable).values({ storeId: params.data.storeId, name }).returning();
    res.status(201).json(ListCategoriesResponseItem.parse({ id: category.id, name: category.name, builtIn: false }));
  } catch {
    res.status(409).json({ error: "Category already exists in this store" });
  }
});

router.patch("/stores/:storeId/categories/:categoryId", async (req, res): Promise<void> => {
  const userId = auth(req, res); if (!userId) return;
  const params = UpdateCategoryParams.safeParse(req.params);
  const body = UpdateCategoryBody.safeParse(req.body);
  if (!params.success || !body.success) { res.status(400).json({ error: "Invalid category update" }); return; }
  const name = body.data.name.trim();
  if (!name) { res.status(400).json({ error: "Enter a category name." }); return; }
  const [category] = await db.select({ id: categoriesTable.id, storeId: categoriesTable.storeId })
    .from(categoriesTable).innerJoin(storesTable, eq(storesTable.id, categoriesTable.storeId))
    .where(and(
      eq(categoriesTable.id, params.data.categoryId),
      eq(categoriesTable.storeId, params.data.storeId),
      eq(storesTable.userId, userId),
    )).limit(1);
  if (!category) { res.status(404).json({ error: "Category not found" }); return; }
  const existing = await db.select({ id: categoriesTable.id, name: categoriesTable.name }).from(categoriesTable)
    .where(eq(categoriesTable.storeId, params.data.storeId));
  if (existing.some(item => item.id !== category.id && item.name.trim().toLocaleLowerCase() === name.toLocaleLowerCase())) {
    res.status(409).json({ error: "A category with this name already exists in this store." }); return;
  }
  const [updated] = await db.update(categoriesTable).set({ name })
    .where(and(eq(categoriesTable.id, category.id), eq(categoriesTable.storeId, params.data.storeId))).returning();
  res.json(UpdateCategoryResponse.parse({ id: updated.id, name: updated.name, builtIn: updated.builtIn }));
});

router.get("/stores/:storeId/recurring-expenses", async (req, res): Promise<void> => {
  const userId = auth(req, res); if (!userId) return;
  const params = ListRecurringExpensesParams.safeParse(req.params);
  if (!params.success) { res.status(400).json({ error: "Invalid store ID" }); return; }
  if (!(await hasStore(userId, params.data.storeId))) { res.status(404).json({ error: "Store not found" }); return; }
  const rows = await db.select().from(recurringExpensesTable).where(eq(recurringExpensesTable.storeId, params.data.storeId));
  res.json(ListRecurringExpensesResponse.parse(rows.map(row => ({ ...row, amount: Number(row.amount) }))));
});

router.post("/stores/:storeId/recurring-expenses", async (req, res): Promise<void> => {
  const userId = auth(req, res); if (!userId) return;
  const params = CreateRecurringExpenseParams.safeParse(req.params);
  const body = CreateRecurringExpenseBody.safeParse(req.body);
  if (!params.success || !body.success) { res.status(400).json({ error: "Invalid recurring expense" }); return; }
  if (!(await hasStore(userId, params.data.storeId))) { res.status(404).json({ error: "Store not found" }); return; }
  const [row] = await db.insert(recurringExpensesTable).values({
    ...body.data, amount: String(body.data.amount), storeId: params.data.storeId,
  }).returning();
  res.status(201).json(ListRecurringExpensesResponseItem.parse({ ...row, amount: Number(row.amount) }));
});

router.delete("/recurring-expenses/:expenseId", async (req, res): Promise<void> => {
  const userId = auth(req, res); if (!userId) return;
  const params = DeleteRecurringExpenseParams.safeParse(req.params);
  if (!params.success) { res.status(400).json({ error: "Invalid recurring expense ID" }); return; }
  const owned = await db.select({ id: recurringExpensesTable.id }).from(recurringExpensesTable)
    .innerJoin(storesTable, eq(recurringExpensesTable.storeId, storesTable.id))
    .where(and(eq(recurringExpensesTable.id, params.data.expenseId), eq(storesTable.userId, userId))).limit(1);
  if (!owned.length) { res.status(404).json({ error: "Recurring expense not found" }); return; }
  await db.update(recurringExpensesTable).set({ active: false }).where(eq(recurringExpensesTable.id, params.data.expenseId));
  res.json(DeleteRecurringExpenseResponse.parse({ message: "Recurring expense deactivated" }));
});

export default router;