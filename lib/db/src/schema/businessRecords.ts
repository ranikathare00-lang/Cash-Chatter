import { pgTable, serial, integer, text, jsonb, timestamp, uniqueIndex } from "drizzle-orm/pg-core";
import { usersTable } from "./users";
import { storesTable } from "./stores";

/** Owner-scoped auxiliary documents; file bytes always remain in private Supabase Storage. */
export const businessRecordsTable = pgTable("business_records", {
  id: serial("id").primaryKey(),
  userId: integer("user_id").notNull().references(() => usersTable.id),
  storeId: integer("store_id").references(() => storesTable.id),
  kind: text("kind").notNull(),
  key: text("key").notNull(),
  payload: jsonb("payload").$type<Record<string, unknown>>().notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, table => [uniqueIndex("business_records_owner_kind_key").on(table.userId, table.kind, table.key)]);
