import { pgTable, serial, text, integer, numeric, timestamp, uniqueIndex, jsonb } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";
import { storesTable } from "./stores";
import { categoriesTable } from "./categories";

export const entriesTable = pgTable("entries", {
  id: serial("id").primaryKey(),
  storeId: integer("store_id").notNull().references(() => storesTable.id, { onDelete: "cascade" }),
  description: text("description").notNull(),
  invest: numeric("invest", { precision: 12, scale: 2 }).notNull().default("0"),
  profit: numeric("profit", { precision: 12, scale: 2 }).notNull().default("0"),
  total: numeric("total", { precision: 12, scale: 2 }).notNull().default("0"),
  paymentMethod: text("payment_method").notNull().default("Cash"),
  date: text("date").notNull(),
  imageUrl: text("image_url"),
  categoryId: integer("category_id").references(() => categoriesTable.id, { onDelete: "set null" }),
  taxPaid: numeric("tax_paid", { precision: 12, scale: 2 }),
  voucherNumber: text("voucher_number"),
  business: jsonb("business").$type<Record<string, unknown>>(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull().$onUpdate(() => new Date()),
}, (table) => [
  uniqueIndex("entries_store_voucher_unique").on(table.storeId, table.voucherNumber),
]);

export const insertEntrySchema = createInsertSchema(entriesTable).omit({ id: true, createdAt: true });
export type InsertEntry = z.infer<typeof insertEntrySchema>;
export type Entry = typeof entriesTable.$inferSelect;
