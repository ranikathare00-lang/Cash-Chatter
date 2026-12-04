import { pgTable, serial, integer, text, numeric, timestamp, uniqueIndex, jsonb } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";
import { storesTable } from "./stores";

export type InvoiceDocumentSnapshot = {
  items: Array<{ description: string; quantity: number; unitPrice: number; lineTotal: number }>;
  paymentQr: { label: string; kind: "upi" | "image" | "link"; value: string } | null;
  taxAmount: number;
  totalAmount: number;
  amountPaid: number;
  amountDue: number;
};

export const invoicesTable = pgTable("invoices", {
  id: serial("id").primaryKey(),
  storeId: integer("store_id").notNull().references(() => storesTable.id, { onDelete: "cascade" }),
  // Keep this as a historical snapshot reference rather than cascading invoice deletion.
  entryId: integer("entry_id").notNull(),
  invoiceNumber: text("invoice_number").notNull(),
  customerName: text("customer_name").notNull(),
  customerPhone: text("customer_phone"),
  taxRate: numeric("tax_rate", { precision: 7, scale: 3 }),
  amount: numeric("amount", { precision: 12, scale: 2 }).notNull(),
  entryDescription: text("entry_description").notNull(),
  entryDate: text("entry_date").notNull(),
  voucherNumber: text("voucher_number"),
  paymentMethod: text("payment_method").notNull(),
  storeName: text("store_name").notNull(),
  storeAddress: text("store_address"),
  storeContact: text("store_contact"),
  storeLogoPath: text("store_logo_path"),
  // Nullable so invoices issued before itemization keep their original snapshot.
  documentSnapshot: jsonb("document_snapshot").$type<InvoiceDocumentSnapshot | null>(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex("invoices_store_number_unique").on(table.storeId, table.invoiceNumber),
  uniqueIndex("invoices_store_entry_unique").on(table.storeId, table.entryId),
]);

export const insertInvoiceSchema = createInsertSchema(invoicesTable).omit({ id: true, createdAt: true });
export type InsertInvoice = z.infer<typeof insertInvoiceSchema>;
export type Invoice = typeof invoicesTable.$inferSelect;