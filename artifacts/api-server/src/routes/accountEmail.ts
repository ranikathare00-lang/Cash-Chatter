import { Router, type IRouter } from "express";
import { and, eq, gt, isNull, ne, sql } from "drizzle-orm";
import {
  authEmailChangeCodesTable,
  authIdentitiesTable,
  db,
  usersTable,
} from "@workspace/db";
import {
  GetAccountEmailResponse,
  RequestAccountEmailChangeBody,
  RequestAccountEmailChangeResponse,
  VerifyAccountEmailChangeBody,
  VerifyAccountEmailChangeResponse,
} from "@workspace/api-zod";
import {
  discardEmailChangeCode,
  reserveEmailChangeCode,
  verifyAndChangeAccountEmail,
} from "../lib/emailChangeCodes";
import {
  digestEmailChangeCode,
  generateEmailChangeCode,
} from "../lib/accountEmailChangeCrypto";
import {
  sendAccountEmailChangeNotice,
  type AccountEmailChangeNoticeProxy,
} from "../lib/accountEmailChangeNotice";
import {
  sendRegistrationVerificationEmail,
} from "../lib/registrationEmail";
import { createEmailProxy } from "../lib/emailTransport";
import { getVerifiedLinkedIdentityIds } from "../lib/linkedIdentityDetails";

const router: IRouter = Router();

async function getCurrentUserId(
  req: Parameters<Parameters<typeof router.get>[1]>[0],
): Promise<number | null> {
  const userId = req.session?.userId;
  if (!userId) return null;
  const [user] = await db
    .select({ id: usersTable.id })
    .from(usersTable)
    .where(eq(usersTable.id, userId))
    .limit(1);
  return user?.id ?? null;
}

router.get("/auth/email", async (req, res): Promise<void> => {
  const userId = await getCurrentUserId(req);
  if (!userId) {
    res.status(401).json({ error: "Not authenticated" });
    return;
  }

  const [user] = await db
    .select({
      email: usersTable.email,
      emailVerifiedAt: usersTable.emailVerifiedAt,
    })
    .from(usersTable)
    .where(eq(usersTable.id, userId))
    .limit(1);
  if (!user) {
    res.status(401).json({ error: "Not authenticated" });
    return;
  }
  const [challenge] = await db
    .select({ email: authEmailChangeCodesTable.email })
    .from(authEmailChangeCodesTable)
    .where(
      and(
        eq(authEmailChangeCodesTable.userId, userId),
        gt(authEmailChangeCodesTable.expiresAt, new Date()),
      ),
    )
    .limit(1);

  res.json(
    GetAccountEmailResponse.parse({
      email: user.email,
      emailVerifiedAt: user.emailVerifiedAt,
      pendingEmail: challenge?.email ?? null,
    }),
  );
});

router.delete("/auth/email", async (req, res): Promise<void> => {
  const userId = await getCurrentUserId(req);
  if (!userId) {
    res.status(401).json({ error: "Not authenticated" });
    return;
  }

  const identities = await db.select({
    id: authIdentitiesTable.id,
    clerkUserId: authIdentitiesTable.clerkUserId,
  }).from(authIdentitiesTable)
    .where(and(
      eq(authIdentitiesTable.userId, userId),
      isNull(authIdentitiesTable.revokedAt),
    ));
  const verifiedIdentityIds = await getVerifiedLinkedIdentityIds(identities);

  const result = await db.transaction(async (tx) => {
    const [user] = await tx.select({
      email: usersTable.email,
      emailVerifiedAt: usersTable.emailVerifiedAt,
    }).from(usersTable)
      .where(eq(usersTable.id, userId))
      .for("update")
      .limit(1);
    if (!user) return "not-found" as const;

    if (user.email?.trim() && user.emailVerifiedAt) {
      const linkedIdentities = await tx.select({ id: authIdentitiesTable.id })
        .from(authIdentitiesTable)
        .where(and(
          eq(authIdentitiesTable.userId, userId),
          isNull(authIdentitiesTable.revokedAt),
        ));
      if (!linkedIdentities.some((identity) => verifiedIdentityIds.has(identity.id))) {
        return "no-recovery" as const;
      }
    }

    await tx
      .update(usersTable)
      .set({ email: null, emailVerifiedAt: null })
      .where(eq(usersTable.id, userId));
    await tx
      .delete(authEmailChangeCodesTable)
      .where(eq(authEmailChangeCodesTable.userId, userId));
    return "removed" as const;
  });

  if (result === "not-found") {
    res.status(401).json({ error: "Not authenticated" });
    return;
  }
  if (result === "no-recovery") {
    res.status(409).json({
      error: "Keep a verified sign-in or verify another recovery email before removing this email",
    });
    return;
  }

  res.json(
    GetAccountEmailResponse.parse({
      email: null,
      emailVerifiedAt: null,
      pendingEmail: null,
    }),
  );
});

router.post("/auth/email-change/request", async (req, res): Promise<void> => {
  const userId = await getCurrentUserId(req);
  if (!userId) {
    res.status(401).json({ error: "Not authenticated" });
    return;
  }

  const parsed = RequestAccountEmailChangeBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Enter a valid email address" });
    return;
  }
  const email = parsed.data.email.trim().toLowerCase();
  const [user] = await db
    .select({
      id: usersTable.id,
      mobile: usersTable.mobile,
      email: usersTable.email,
    })
    .from(usersTable)
    .where(eq(usersTable.id, userId))
    .limit(1);
  if (!user) {
    res.status(401).json({ error: "Not authenticated" });
    return;
  }
  if (user.email?.toLowerCase() === email) {
    res.status(409).json({ error: "This is already your account email" });
    return;
  }

  const [taken] = await db
    .select({ id: usersTable.id })
    .from(usersTable)
    .where(
      and(
        sql`lower(${usersTable.email}) = ${email}`,
        ne(usersTable.id, userId),
      ),
    )
    .limit(1);
  if (taken) {
    res.status(409).json({ error: "That email address is already in use" });
    return;
  }

  const secret = process.env.SESSION_SECRET;
  if (!secret) {
    res.status(503).json({ error: "Email change is temporarily unavailable" });
    return;
  }
  const code = generateEmailChangeCode();
  const codeHash = digestEmailChangeCode(secret, userId, email, code);
  const reserved = await reserveEmailChangeCode(userId, email, codeHash);
  if (!reserved) {
    res.status(429).json({
      error: "Please wait before requesting another verification code",
    });
    return;
  }

  const proxy = createEmailProxy();
  try {
    await sendRegistrationVerificationEmail(email, code, proxy);
  } catch {
    await discardEmailChangeCode(userId);
    req.log.warn(
      { reason: "email_change_code_delivery_failed" },
      "Account email verification delivery failed",
    );
    res
      .status(503)
      .json({ error: "Could not send the verification code. Try again later" });
    return;
  }

  res.json(
    RequestAccountEmailChangeResponse.parse({
      message: "Verification code sent",
    }),
  );
});

router.post("/auth/email-change/verify", async (req, res): Promise<void> => {
  const userId = await getCurrentUserId(req);
  if (!userId) {
    res.status(401).json({ error: "Not authenticated" });
    return;
  }

  const parsed = VerifyAccountEmailChangeBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      error: "Enter the email address and its 6-digit verification code",
    });
    return;
  }
  const email = parsed.data.email.trim().toLowerCase();
  const secret = process.env.SESSION_SECRET;
  if (!secret) {
    res.status(503).json({ error: "Email change is temporarily unavailable" });
    return;
  }

  const result = await verifyAndChangeAccountEmail(
    userId,
    email,
    parsed.data.verificationCode,
    secret,
  );
  if (result.kind === "not-found") {
    res.status(401).json({ error: "Not authenticated" });
    return;
  }
  if (result.kind === "expired") {
    res
      .status(410)
      .json({ error: "Verification code expired. Request a new one" });
    return;
  }
  if (result.kind === "throttled") {
    res
      .status(429)
      .json({ error: "Too many incorrect codes. Request a new one later" });
    return;
  }
  if (result.kind === "taken") {
    res.status(409).json({ error: "That email address is already in use" });
    return;
  }
  if (result.kind === "incorrect") {
    res.status(400).json({ error: "Verification code is incorrect" });
    return;
  }

  let noticeStatus: "sent" | "failed" | "not_needed" = "not_needed";
  if (
    result.oldEmail &&
    result.oldEmailVerified &&
    result.oldEmail.toLowerCase() !== email
  ) {
    const proxy: AccountEmailChangeNoticeProxy = createEmailProxy();
    try {
      await sendAccountEmailChangeNotice(result.oldEmail, result.email, proxy);
      noticeStatus = "sent";
    } catch {
      noticeStatus = "failed";
      req.log.warn(
        { reason: "previous_email_notice_unconfirmed" },
        "Account email changed but the previous-address notice could not be confirmed",
      );
    }
  }

  res.json(
    VerifyAccountEmailChangeResponse.parse({
      email: result.email,
      emailVerifiedAt: result.emailVerifiedAt.toISOString(),
      noticeStatus,
    }),
  );
});

export default router;
