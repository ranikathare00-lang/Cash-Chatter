import { createHmac } from "node:crypto";

export const SHARED_AUTH_FAILURE_LIMIT = 10;
export const ACCOUNT_PIN_FAILURE_LIMIT = 5;
export const AUTH_FAILURE_WINDOW_MS = 15 * 60 * 1000;
export const SHARED_AUTH_FAILURE_WINDOW_MS = 2 * 60 * 1000;
export const ACCOUNT_PIN_LOCKOUT_MS = 2 * 60 * 1000;

export function makeAuthThrottleKey(secret: string, ip: string, mobile: string): string {
  return createHmac("sha256", secret)
    .update(`${ip}\0${mobile}`)
    .digest("hex");
}

export function isCounterLimited(attemptCount: number, windowStartedAt: Date, now: Date, limit: number): boolean {
  return attemptCount >= limit &&
    now.getTime() - windowStartedAt.getTime() < SHARED_AUTH_FAILURE_WINDOW_MS;
}

export function effectiveAccountPinLockUntil(
  lockedUntil: Date | null | undefined,
  now: Date,
): Date | null {
  if (!lockedUntil || lockedUntil.getTime() <= now.getTime()) return null;
  return new Date(Math.min(
    lockedUntil.getTime(),
    now.getTime() + ACCOUNT_PIN_LOCKOUT_MS,
  ));
}