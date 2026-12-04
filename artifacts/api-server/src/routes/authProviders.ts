import { Router, type Request } from "express";
import { randomUUID } from "node:crypto";
import bcrypt from "bcryptjs";
import {
  LinkClerkIdentityBody,
  ListLinkedIdentitiesResponse,
  RemoveLinkedIdentityParams,
  ResetPinWithLinkedIdentityBody,
  ResetPinWithLinkedIdentityResponse,
} from "@workspace/api-zod";
import { authIdentitiesTable, db, usersTable } from "@workspace/db";
import { and, eq, isNotNull, isNull, ne, sql } from "drizzle-orm";
import {
  clearUserPinFailures,
  isAuthRateLimited,
  makeAuthThrottleKey,
  recordFailedAuth,
} from "../lib/authRateLimit";
import { establishAuthenticatedSessionWithNotice } from "../lib/newDeviceSignInNotice";
import { resetPinWithLinkedIdentity } from "../lib/pinRecovery";
import { PIN_CREDENTIALS_CHANGED_ERROR } from "../lib/authSession";
import { notifyPinReset } from "../lib/pinRecoveryEmail";
import {
  getLinkedIdentityDetails,
  getVerifiedLinkedIdentityIds,
} from "../lib/linkedIdentityDetails";
import { getSupabaseAdmin } from "../lib/supabase";

const router = Router();

async function getAuthenticatedSupabaseUser(req: Request) {
  const authHeader = req.get("authorization") ?? "";
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  const token = match?.[1]?.trim();
  if (!token) return null;
  try {
    const { data, error } = await getSupabaseAdmin().auth.getUser(token);
    if (error || !data?.user) return null;
    return data.user;
  } catch {
    return null;
  }
}

function getVerifiedEmailFromSupabaseUser(
  user: NonNullable<Awaited<ReturnType<typeof getAuthenticatedSupabaseUser>>>,
): string | null {
  const email = user.email?.trim().toLowerCase();
  if (!email) return null;
  const hasVerifiedGoogle = user.identities?.some(
    (identity) =>
      identity.provider?.toLowerCase() === "google" &&
      (identity.identity_data?.email_verified === true ||
        identity.identity_data?.email_verified === "true"),
  );
  if (user.email_confirmed_at || hasVerifiedGoogle) {
    return email;
  }
  return null;
}

function stripSyntheticMobilePrefix(mobile: string): string {
  return mobile.startsWith("clerk:") || mobile.startsWith("supabase:")
    ? ""
    : mobile;
}

function authThrottleKey(req: Request, mobile: string): string {
  const secret = process.env.SESSION_SECRET;
  if (!secret) throw new Error("Authentication is unavailable");
  const ip = req.ip ?? req.socket?.remoteAddress ?? "unknown";
  return makeAuthThrottleKey(secret, ip, mobile);
}

async function establishProviderSession(
  req: Request,
  userId: number,
  pinHashAtAuthentication: string,
): Promise<boolean> {
  try {
    await establishAuthenticatedSessionWithNotice(req, userId, pinHashAtAuthentication);
    return true;
  } catch (error) {
    if (
      error !== null &&
      typeof error === "object" &&
      "code" in error &&
      error.code === PIN_CREDENTIALS_CHANGED_ERROR
    ) {
      return false;
    }
    throw error;
  }
}

router.post("/auth/clerk-session", async (req, res): Promise<void> => {
  const sbUser = await getAuthenticatedSupabaseUser(req);
  if (!sbUser) {
    res.status(401).json({ error: "Sign in with email or Google first" });
    return;
  }
  const externalUserId = sbUser.id;

  let [user] = await db.select({ id: usersTable.id, mobile: usersTable.mobile, pinHash: usersTable.pinHash })
    .from(authIdentitiesTable)
    .innerJoin(usersTable, eq(authIdentitiesTable.userId, usersTable.id))
    .where(and(
      eq(authIdentitiesTable.clerkUserId, externalUserId),
      isNull(authIdentitiesTable.revokedAt),
    ))
    .limit(1);
  if (!user) {
    const [revokedIdentity] = await db.select({ id: authIdentitiesTable.id })
      .from(authIdentitiesTable)
      .where(and(
        eq(authIdentitiesTable.clerkUserId, externalUserId),
        isNotNull(authIdentitiesTable.revokedAt),
      ))
      .limit(1);
    if (revokedIdentity) {
      res.status(403).json({
        error: "This sign-in was removed from Cash Chatter. Use Link existing account and enter your account PIN to reconnect it.",
      });
      return;
    }

    const email = getVerifiedEmailFromSupabaseUser(sbUser);
    if (!email) {
      res.status(403).json({ error: "Verify your email before opening Cash Chatter." });
      return;
    }
    const randomHash = await bcrypt.hash(randomUUID(), 12);
    user = await db.transaction(async tx => {
      // Serialize both new and existing verified-email matches. No unverified/client email matching.
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`cash-chatter-email:${email}`}))`);
      const [mapped] = await tx.select({ id: usersTable.id, mobile: usersTable.mobile, pinHash: usersTable.pinHash })
        .from(authIdentitiesTable).innerJoin(usersTable, eq(usersTable.id, authIdentitiesTable.userId))
        .where(and(
          eq(authIdentitiesTable.clerkUserId, externalUserId),
          isNull(authIdentitiesTable.revokedAt),
        )).limit(1);
      if (mapped) return mapped;
      const matches = await tx.select().from(usersTable).where(and(
        sql`lower(${usersTable.email}) = ${email}`, isNotNull(usersTable.emailVerifiedAt),
      )).for("update");
      if (matches.length > 1) throw new Error("Multiple verified accounts require assisted recovery");
      let target = matches[0];
      if (!target) {
        [target] = await tx.insert(usersTable).values({
          // Internal identifier, never a fabricated phone number or usable phone login.
          mobile: `supabase:${externalUserId}`, pinHash: randomHash, pinUpgradeRequired: false,
          email, emailVerifiedAt: new Date(),
        }).returning();
      }
      await tx.insert(authIdentitiesTable).values({ clerkUserId: externalUserId, userId: target.id });
      return { id: target.id, mobile: target.mobile, pinHash: target.pinHash };
    });
  }

  if (!(await establishProviderSession(req, user.id, user.pinHash))) {
    res.status(401).json({ error: "Your PIN changed. Sign in again." });
    return;
  }
  res.json({
    linked: true,
    user: { id: user.id, mobile: stripSyntheticMobilePrefix(user.mobile) },
  });
});

router.post("/auth/clerk-link", async (req, res): Promise<void> => {
  const sbUser = await getAuthenticatedSupabaseUser(req);
  if (!sbUser) {
    res.status(401).json({ error: "Sign in with email or Google first" });
    return;
  }
  const externalUserId = sbUser.id;

  const parsed = LinkClerkIdentityBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Enter a 10-digit mobile number and a six-digit PIN" });
    return;
  }
  const { mode, mobile, pin } = parsed.data;

  const [alreadyLinked] = await db.select({
    id: usersTable.id,
    mobile: usersTable.mobile,
    pinHash: usersTable.pinHash,
  }).from(authIdentitiesTable)
    .innerJoin(usersTable, eq(authIdentitiesTable.userId, usersTable.id))
    .where(and(
      eq(authIdentitiesTable.clerkUserId, externalUserId),
      isNull(authIdentitiesTable.revokedAt),
    ))
    .limit(1);
  if (alreadyLinked) {
    if (alreadyLinked.mobile !== mobile ||
      !(await bcrypt.compare(pin, alreadyLinked.pinHash))) {
      res.status(401).json({ error: "Mobile number or six-digit PIN is incorrect" });
      return;
    }
    await db.update(usersTable).set({ pinUpgradeRequired: false })
      .where(eq(usersTable.id, alreadyLinked.id));
    if (!(await establishProviderSession(req, alreadyLinked.id, alreadyLinked.pinHash))) {
      res.status(401).json({ error: "Your PIN changed. Sign in again." });
      return;
    }
    res.json({ id: alreadyLinked.id, mobile: alreadyLinked.mobile });
    return;
  }

  const throttleKey = authThrottleKey(req, mobile);
  if (await isAuthRateLimited(throttleKey)) {
    res.status(429).json({ error: "Too many attempts. Wait up to 2 minutes before trying again." });
    return;
  }

  if (mode === "link") {
    const [existing] = await db.select().from(usersTable)
      .where(eq(usersTable.mobile, mobile))
      .limit(1);
    if (!existing || (await bcrypt.compare(pin, existing.pinHash)) === false) {
      if (existing) await recordFailedAuth(throttleKey, existing.id);
      res.status(401).json({ error: "Mobile number or six-digit PIN is incorrect" });
      return;
    }
    if (await isAuthRateLimited(throttleKey, existing.id)) {
      res.status(429).json({ error: "Too many attempts. Wait up to 2 minutes before trying again." });
      return;
    }
    const [otherIdentity] = await db.select({ clerkUserId: authIdentitiesTable.clerkUserId })
      .from(authIdentitiesTable)
      .where(and(
        eq(authIdentitiesTable.userId, existing.id),
        isNull(authIdentitiesTable.revokedAt),
      ))
      .limit(1);
    if (otherIdentity && otherIdentity.clerkUserId !== externalUserId) {
      res.status(409).json({ error: "This Cash Chatter account is already linked to another email or Google identity" });
      return;
    }

    const mappingCreated = await db.transaction(async tx => {
      await tx.update(usersTable).set({ pinUpgradeRequired: false })
        .where(eq(usersTable.id, existing.id));
      await tx.insert(authIdentitiesTable)
        .values({ clerkUserId: externalUserId, userId: existing.id })
        .onConflictDoUpdate({
          target: authIdentitiesTable.clerkUserId,
          set: { userId: existing.id, revokedAt: null },
        });
      await clearUserPinFailures(tx, existing.id);
      const [mapping] = await tx.select({ userId: authIdentitiesTable.userId })
        .from(authIdentitiesTable)
        .where(and(
          eq(authIdentitiesTable.clerkUserId, externalUserId),
          eq(authIdentitiesTable.userId, existing.id),
          isNull(authIdentitiesTable.revokedAt),
        ))
        .limit(1);
      return mapping?.userId === existing.id;
    });
    if (!mappingCreated) {
      res.status(409).json({ error: "This Cash Chatter account was linked in another request. Sign in again." });
      return;
    }
    if (!(await establishProviderSession(req, existing.id, existing.pinHash))) {
      res.status(401).json({ error: "Your PIN changed. Sign in again." });
      return;
    }
    res.json({ id: existing.id, mobile: existing.mobile });
    return;
  }

  const [existing] = await db.select({ id: usersTable.id })
    .from(usersTable)
    .where(eq(usersTable.mobile, mobile))
    .limit(1);
  if (existing) {
    res.status(409).json({ error: "An account already uses this mobile number. Choose “Link existing account” instead." });
    return;
  }

  const pinHash = await bcrypt.hash(pin, 10);
  try {
    const created = await db.transaction(async tx => {
      const [newUser] = await tx.insert(usersTable).values({
        mobile,
        pinHash,
        pinUpgradeRequired: false,
      }).onConflictDoNothing({ target: usersTable.mobile })
        .returning({
          id: usersTable.id,
          mobile: usersTable.mobile,
          pinHash: usersTable.pinHash,
        });
      if (!newUser) return null;
      await tx.insert(authIdentitiesTable).values({
        clerkUserId: externalUserId,
        userId: newUser.id,
      });
      return newUser;
    });
    if (!created) {
      res.status(409).json({ error: "An account already uses this mobile number. Choose “Link existing account” instead." });
      return;
    }
    if (!(await establishProviderSession(req, created.id, created.pinHash))) {
      res.status(401).json({ error: "Your PIN changed. Sign in again." });
      return;
    }
    res.json({ id: created.id, mobile: created.mobile });
  } catch (error) {
    if (error && typeof error === "object" && "code" in error &&
      (error as { code?: unknown }).code === "23505") {
      res.status(409).json({ error: "This email or Google identity is already linked to a Cash Chatter account" });
      return;
    }
    throw error;
  }
});

router.post("/auth/clerk-reset-pin", async (req, res): Promise<void> => {
  const sbUser = await getAuthenticatedSupabaseUser(req);
  if (!sbUser) {
    res.status(401).json({ error: "Sign in with email or Google first" });
    return;
  }
  const externalUserId = sbUser.id;

  const parsed = ResetPinWithLinkedIdentityBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "The new PIN must be exactly six digits" });
    return;
  }

  const [identity] = await db.select({ userId: authIdentitiesTable.userId })
    .from(authIdentitiesTable)
    .where(and(
      eq(authIdentitiesTable.clerkUserId, externalUserId),
      isNull(authIdentitiesTable.revokedAt),
    ))
    .limit(1);
  if (!identity) {
    res.status(403).json({ error: "Link this sign-in to your Cash Chatter account first" });
    return;
  }

  const reset = await resetPinWithLinkedIdentity(identity.userId, parsed.data.newPin);
  if (!reset) {
    res.status(404).json({ error: "The linked Cash Chatter account could not be found" });
    return;
  }
  const noticeEmail = reset.email ?? getVerifiedEmailFromSupabaseUser(sbUser);
  await notifyPinReset(noticeEmail);
  res.json(ResetPinWithLinkedIdentityResponse.parse({
    message: "Your PIN was reset. Sign in again with your new six-digit PIN.",
  }));
});

router.get("/auth/linked-identities", async (req, res): Promise<void> => {
  const userId = req.session?.userId;
  if (!userId) {
    res.status(401).json({ error: "Not authenticated" });
    return;
  }

  const identities = await db.select({
    id: authIdentitiesTable.id,
    clerkUserId: authIdentitiesTable.clerkUserId,
    createdAt: authIdentitiesTable.createdAt,
  }).from(authIdentitiesTable)
    .where(and(
      eq(authIdentitiesTable.userId, userId),
      isNull(authIdentitiesTable.revokedAt),
    ))
    .orderBy(authIdentitiesTable.createdAt);

  const linkedIdentities = await Promise.all(identities.map(async (identity) => {
    try {
      const details = await getLinkedIdentityDetails(identity.clerkUserId);
      return {
        id: identity.id,
        email: details.email,
        emailVerified: details.emailVerified,
        googleEmail: details.googleEmail,
        googleVerified: details.googleVerified,
        status: "linked" as const,
        createdAt: identity.createdAt,
      };
    } catch {
      return {
        id: identity.id,
        email: null,
        emailVerified: false,
        googleEmail: null,
        googleVerified: false,
        status: "unavailable" as const,
        createdAt: identity.createdAt,
      };
    }
  }));

  res.json(ListLinkedIdentitiesResponse.parse(linkedIdentities));
});

router.delete("/auth/linked-identities/:identityId", async (req, res): Promise<void> => {
  const userId = req.session?.userId;
  if (!userId) {
    res.status(401).json({ error: "Not authenticated" });
    return;
  }
  const parsed = RemoveLinkedIdentityParams.safeParse(req.params);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid linked sign-in" });
    return;
  }
  const identityId = parsed.data.identityId;
  const alternatives = await db.select({
    id: authIdentitiesTable.id,
    clerkUserId: authIdentitiesTable.clerkUserId,
  }).from(authIdentitiesTable)
    .where(and(
      eq(authIdentitiesTable.userId, userId),
      ne(authIdentitiesTable.id, identityId),
      isNull(authIdentitiesTable.revokedAt),
    ));
  const verifiedAlternativeIds = await getVerifiedLinkedIdentityIds(alternatives);

  const result = await db.transaction(async (tx) => {
    const [user] = await tx.select({
      email: usersTable.email,
      emailVerifiedAt: usersTable.emailVerifiedAt,
    }).from(usersTable)
      .where(eq(usersTable.id, userId))
      .for("update")
      .limit(1);
    if (!user) return "not-found" as const;

    const [identity] = await tx.select({ id: authIdentitiesTable.id })
      .from(authIdentitiesTable)
      .where(and(
        eq(authIdentitiesTable.id, identityId),
        eq(authIdentitiesTable.userId, userId),
        isNull(authIdentitiesTable.revokedAt),
      ))
      .for("update")
      .limit(1);
    if (!identity) return "not-found" as const;

    const remainingIdentities = await tx.select({ id: authIdentitiesTable.id })
      .from(authIdentitiesTable)
      .where(and(
        eq(authIdentitiesTable.userId, userId),
        ne(authIdentitiesTable.id, identityId),
        isNull(authIdentitiesTable.revokedAt),
      ));
    const hasVerifiedEmail = Boolean(
      user.email?.trim() && user.emailVerifiedAt,
    );
    const hasVerifiedLinkedIdentity = remainingIdentities.some(
      (item) => verifiedAlternativeIds.has(item.id),
    );
    if (!hasVerifiedEmail && !hasVerifiedLinkedIdentity) {
      return "no-recovery" as const;
    }

    await tx.update(authIdentitiesTable)
      .set({ revokedAt: new Date() })
      .where(and(
        eq(authIdentitiesTable.id, identityId),
        eq(authIdentitiesTable.userId, userId),
        isNull(authIdentitiesTable.revokedAt),
      ));
    return "removed" as const;
  });

  if (result === "not-found") {
    res.status(404).json({ error: "Linked sign-in not found" });
    return;
  }
  if (result === "no-recovery") {
    res.status(409).json({
      error: "Verify an account email or keep another verified sign-in before removing this one",
    });
    return;
  }
  res.sendStatus(204);
});

export default router;
