import { pgTable, text, integer, timestamp } from "drizzle-orm/pg-core";
import { usersTable } from "./users";

// Stores only a keyed digest of IP + mobile; raw identifiers are never kept.
export const authThrottlesTable = pgTable("auth_throttles", {
  key: text("key").primaryKey(),
  attemptCount: integer("attempt_count").notNull().default(0),
  windowStartedAt: timestamp("window_started_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

// Per-account lockout state is separate from the user record and contains no PIN material.
export const authPinAttemptsTable = pgTable("auth_pin_attempts", {
  userId: integer("user_id")
    .primaryKey()
    .references(() => usersTable.id, { onDelete: "cascade" }),
  attemptCount: integer("attempt_count").notNull().default(0),
  windowStartedAt: timestamp("window_started_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  lockedUntil: timestamp("locked_until", { withTimezone: true }),
});

// Registration codes are HMAC digests only; the plaintext code is sent once and discarded.
export const authRegistrationEmailCodesTable = pgTable(
  "auth_registration_email_codes",
  {
    mobile: text("mobile").primaryKey(),
    email: text("email").notNull(),
    codeHash: text("code_hash").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    attemptCount: integer("attempt_count").notNull().default(0),
    sendCount: integer("send_count").notNull().default(1),
    sendWindowStartedAt: timestamp("send_window_started_at", {
      withTimezone: true,
    })
      .notNull()
      .defaultNow(),
    lastSentAt: timestamp("last_sent_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
);

// Email-change codes are separate from signup challenges and store only a
// keyed digest; changing an email never creates a user or exposes the code.
export const authEmailChangeCodesTable = pgTable("auth_email_change_codes", {
  userId: integer("user_id")
    .primaryKey()
    .references(() => usersTable.id, { onDelete: "cascade" }),
  email: text("email").notNull(),
  codeHash: text("code_hash").notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  attemptCount: integer("attempt_count").notNull().default(0),
  sendCount: integer("send_count").notNull().default(1),
  sendWindowStartedAt: timestamp("send_window_started_at", {
    withTimezone: true,
  })
    .notNull()
    .defaultNow(),
  lastSentAt: timestamp("last_sent_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

// PIN recovery codes are isolated from signup and email-change challenges.
// Only a keyed digest is stored; a successful reset deletes every session.
export const authPinRecoveryCodesTable = pgTable("auth_pin_recovery_codes", {
  userId: integer("user_id")
    .primaryKey()
    .references(() => usersTable.id, { onDelete: "cascade" }),
  email: text("email").notNull(),
  codeHash: text("code_hash").notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  attemptCount: integer("attempt_count").notNull().default(0),
  sendCount: integer("send_count").notNull().default(1),
  sendWindowStartedAt: timestamp("send_window_started_at", {
    withTimezone: true,
  })
    .notNull()
    .defaultNow(),
  lastSentAt: timestamp("last_sent_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});
