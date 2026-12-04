import type { RequestHandler } from "express";
import {
  RegisterBody,
  RegisterResponse,
  ResendRegistrationCodeBody,
  ResendRegistrationCodeResponse,
} from "@workspace/api-zod";

export type RegistrationCodeSendResult =
  | "sent"
  | "cooldown"
  | "limit"
  | "missing"
  | "email_mismatch";

export type RegistrationDependencies = {
  accountExists(mobile: string): Promise<boolean>;
  sendCode(
    mobile: string,
    email: string,
    code: string,
    mode: "start" | "resend",
  ): Promise<RegistrationCodeSendResult>;
  createAccount(
    mobile: string,
    pin: string,
    email: string | null,
    emailVerified: boolean,
  ): Promise<number | null>;
  verifyAndCreate(
    mobile: string,
    email: string,
    code: string,
    pin: string,
  ): Promise<
    | { kind: "created"; userId: number }
    | { kind: "incorrect" }
    | { kind: "expired" }
    | { kind: "throttled" }
    | { kind: "exists" }
  >;
  generateCode(): string;
}

function sendFailure(
  res: Parameters<import("express").RequestHandler>[1],
  result: Exclude<RegistrationCodeSendResult, "sent">,
): void {
  if (result === "cooldown") {
    res.status(429).json({ error: "Please wait at least 1 minute between verification codes." });
    return;
  }
  if (result === "limit") {
    res.status(429).json({ error: "You've reached the limit of 3 verification codes per hour. Try again after the sending window resets." });
    return;
  }
  if (result === "missing") {
    res.status(404).json({ error: "No pending email verification was found. Start account creation with your email first." });
    return;
  }
  res.status(409).json({ error: "No pending email verification was found for this address." });
}

function response(
  user: { id: number; mobile: string } | null,
  flags: { verificationRequired: boolean; verificationSkipped: boolean },
) {
  return RegisterResponse.parse({
    user,
    isNewUser: user !== null,
    requiresConfirmation: false,
    ...flags,
  });
}

export function createRegistrationHandler(deps: RegistrationDependencies): RequestHandler {
  return async (req, res): Promise<void> => {
    const parsed = RegisterBody.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid registration request" });
      return;
    }

    const { mobile, pin, verificationCode } = parsed.data;
    const email = parsed.data.email?.trim().toLowerCase() || null;
    if (verificationCode && !email) {
      res.status(400).json({ error: "An email address is required with a verification code" });
      return;
    }
    if (await deps.accountExists(mobile)) {
      res.status(409).json({ error: "An account already exists for this mobile number" });
      return;
    }

    if (email && verificationCode) {
      const result = await deps.verifyAndCreate(mobile, email, verificationCode, pin);
      if (result.kind === "incorrect") {
        res.status(400).json({ error: "Verification code is incorrect" });
        return;
      }
      if (result.kind === "expired") {
        res.status(410).json({ error: "Verification code expired; request a new one" });
        return;
      }
      if (result.kind === "throttled") {
        res.status(429).json({ error: "Too many incorrect codes; request a new one later" });
        return;
      }
      if (result.kind === "exists") {
        res.status(409).json({ error: "An account already exists for this mobile number" });
        return;
      }

      req.session.userId = result.userId;
      res.json(response({ id: result.userId, mobile }, {
        verificationRequired: false,
        verificationSkipped: false,
      }));
      return;
    }

    if (email) {
      const code = deps.generateCode();
      try {
        const result = await deps.sendCode(mobile, email, code, "start");
        if (result === "sent") {
          res.json(response(null, {
            verificationRequired: true,
            verificationSkipped: false,
          }));
          return;
        }
        sendFailure(res, result);
        return;
      } catch {
        req.log?.warn({ reason: "delivery_failed" }, "Registration verification email delivery failed");
        res.status(503).json({ error: "We couldn't send the verification code. Please try again later or choose to continue without email." });
        return;
      }
    }

    const userId = await deps.createAccount(mobile, pin, email, false);
    if (userId === null) {
      res.status(409).json({ error: "An account already exists for this mobile number" });
      return;
    }

    req.session.userId = userId;
    res.json(response({ id: userId, mobile }, {
      verificationRequired: false,
      verificationSkipped: email !== null,
    }));
  };
}

export function createRegistrationResendHandler(
  deps: Pick<RegistrationDependencies, "accountExists" | "sendCode" | "generateCode">,
): import("express").RequestHandler {
  return async (req, res): Promise<void> => {
    const parsed = ResendRegistrationCodeBody.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid verification code resend request" });
      return;
    }
    const { mobile } = parsed.data;
    const email = parsed.data.email.trim().toLowerCase();
    if (await deps.accountExists(mobile)) {
      res.status(409).json({ error: "An account already exists for this mobile number" });
      return;
    }

    try {
      const result = await deps.sendCode(mobile, email, deps.generateCode(), "resend");
      if (result !== "sent") {
        sendFailure(res, result);
        return;
      }
    } catch {
      req.log?.warn({ reason: "delivery_failed" }, "Registration verification email resend failed");
      res.status(503).json({ error: "We couldn't send a replacement code. Please try again later." });
      return;
    }

    res.json(ResendRegistrationCodeResponse.parse({ message: "Verification code sent" }));
  };
}
