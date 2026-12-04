import { jsonb, pgTable, timestamp, varchar } from "drizzle-orm/pg-core";

export const sessionTable = pgTable("session", {
  sid: varchar("sid", { length: 255 }).primaryKey(),
  sess: jsonb("sess").notNull(),
  expire: timestamp("expire", { withTimezone: false }).notNull(),
});