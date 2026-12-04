import { pgTable, serial, integer, text, jsonb, timestamp, index } from "drizzle-orm/pg-core";
import { usersTable } from "./users";

export const entryAuditTable = pgTable("entry_audit", {
  id: serial("id").primaryKey(),
  // No entry FK: history must outlive a deleted entry.
  entryId: integer("entry_id").notNull(),
  storeId: integer("store_id").notNull(),
  actorUserId: integer("actor_user_id").notNull().references(() => usersTable.id, { onDelete: "cascade" }),
  action: text("action").notNull(),
  voucherNumber: text("voucher_number"),
  entryDescription: text("entry_description").notNull(),
  oldValues: jsonb("old_values").$type<Record<string, unknown> | null>(),
  newValues: jsonb("new_values").$type<Record<string, unknown> | null>(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, table => [
  index("entry_audit_store_created_idx").on(table.storeId, table.createdAt),
  index("entry_audit_entry_created_idx").on(table.entryId, table.createdAt),
]);

export type EntryAudit = typeof entryAuditTable.$inferSelect;