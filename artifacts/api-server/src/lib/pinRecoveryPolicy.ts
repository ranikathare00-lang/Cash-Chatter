import { createHmac, randomInt, timingSafeEqual } from "node:crypto";

export const PIN_RECOVERY_CODE_TTL_MS = 10 * 60 * 1000;
export const PIN_RECOVERY_CODE_SEND_COOLDOWN_MS = 60 * 1000;
export const PIN_RECOVERY_CODE_SEND_WINDOW_MS = 60 * 60 * 1000;
export const PIN_RECOVERY_CODE_SEND_LIMIT = 3;
export const PIN_RECOVERY_CODE_ATTEMPT_LIMIT = 5;

export function generatePinRecoveryCode(): string {
  return randomInt(0, 1_000_000).toString().padStart(6, "0");
}

export function digestPinRecoveryCode(
  secret: string,
  userId: number,
  mobile: string,
  email: string,
  code: string,
): string {
  return createHmac("sha256", secret)
    .update(`pin-recovery\0${userId}\0${mobile}\0${email}\0${code}`)
    .digest("hex");
}

export function matchesPinRecoveryDigest(expectedHex: string, actualHex: string): boolean {
  const expected = Buffer.from(expectedHex, "hex");
  const actual = Buffer.from(actualHex, "hex");
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

export function pinRecoverySendDecision(
  sendCount: number,
  sendWindowStartedAt: Date,
  lastSentAt: Date,
  now: Date,
): "allowed" | "cooldown" | "limit" {
  const windowExpired = now.getTime() - sendWindowStartedAt.getTime() >= PIN_RECOVERY_CODE_SEND_WINDOW_MS;
  if (!windowExpired && sendCount >= PIN_RECOVERY_CODE_SEND_LIMIT) return "limit";
  if (now.getTime() - lastSentAt.getTime() < PIN_RECOVERY_CODE_SEND_COOLDOWN_MS) return "cooldown";
  return "allowed";
}

export function classifyPinRecoveryAttempt(
  expiresAt: Date,
  attemptCount: number,
  matches: boolean,
  now: Date,
): "valid" | "incorrect" | "expired" | "throttled" {
  if (expiresAt.getTime() <= now.getTime()) return "expired";
  if (attemptCount >= PIN_RECOVERY_CODE_ATTEMPT_LIMIT) return "throttled";
  if (!matches) {
    return attemptCount + 1 >= PIN_RECOVERY_CODE_ATTEMPT_LIMIT ? "throttled" : "incorrect";
  }
  return "valid";
}
