import { createHmac, randomInt } from "node:crypto";

export const REGISTRATION_CODE_TTL_MS = 10 * 60 * 1000;
export const REGISTRATION_CODE_SEND_COOLDOWN_MS = 60 * 1000;
export const REGISTRATION_CODE_SEND_WINDOW_MS = 60 * 60 * 1000;
export const REGISTRATION_CODE_SEND_LIMIT = 3;
export const REGISTRATION_CODE_ATTEMPT_LIMIT = 5;

export function registrationCodeCleanupCutoff(now: Date): Date {
  return new Date(now.getTime() - REGISTRATION_CODE_SEND_WINDOW_MS);
}

export function generateRegistrationCode(): string {
  return randomInt(0, 1_000_000).toString().padStart(6, "0");
}

export function digestRegistrationCode(
  secret: string,
  mobile: string,
  email: string,
  code: string,
): string {
  return createHmac("sha256", secret)
    .update(`registration-email\0${mobile}\0${email}\0${code}`)
    .digest("hex");
}

export function canSendRegistrationCode(
  sendCount: number,
  sendWindowStartedAt: Date,
  lastSentAt: Date,
  now: Date,
): boolean {
  return registrationCodeSendDecision(sendCount, sendWindowStartedAt, lastSentAt, now) === "allowed";
}

export function registrationCodeSendDecision(
  sendCount: number,
  sendWindowStartedAt: Date,
  lastSentAt: Date,
  now: Date,
): "allowed" | "cooldown" | "limit" {
  const windowExpired = now.getTime() - sendWindowStartedAt.getTime() >= REGISTRATION_CODE_SEND_WINDOW_MS;
  if (!windowExpired && sendCount >= REGISTRATION_CODE_SEND_LIMIT) return "limit";
  if (now.getTime() - lastSentAt.getTime() < REGISTRATION_CODE_SEND_COOLDOWN_MS) return "cooldown";
  return "allowed";
}

export function classifyRegistrationCodeAttempt(
  expiresAt: Date,
  attemptCount: number,
  matches: boolean,
  now: Date,
): "valid" | "incorrect" | "expired" | "throttled" {
  if (expiresAt.getTime() <= now.getTime()) return "expired";
  if (attemptCount >= REGISTRATION_CODE_ATTEMPT_LIMIT) return "throttled";
  if (!matches) {
    return attemptCount + 1 >= REGISTRATION_CODE_ATTEMPT_LIMIT ? "throttled" : "incorrect";
  }
  return "valid";
}
