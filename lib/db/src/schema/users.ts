import { boolean, pgTable, serial, text, timestamp, jsonb } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";

export const usersTable = pgTable("users", {
  id: serial("id").primaryKey(),
  mobile: text("mobile").notNull().unique(),
  pinHash: text("pin_hash").notNull(),
  email: text("email"),
  emailVerifiedAt: timestamp("email_verified_at", { withTimezone: true }),
  pinUpgradeRequired: boolean("pin_upgrade_required").notNull().default(true),
  preferences: jsonb("preferences").$type<{ currency?: "INR" | "USD"; gstEnabled?: boolean; gstPromptSeen?: boolean; addPaymentQr?: boolean }>().notNull().default({}),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export const insertUserSchema = createInsertSchema(usersTable).omit({ id: true, createdAt: true });
export type InsertUser = z.infer<typeof insertUserSchema>;
export type User = typeof usersTable.$inferSelect;
