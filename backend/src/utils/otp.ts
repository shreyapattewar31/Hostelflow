import crypto from "crypto";
import { env } from "../config/env";

export type OtpPurpose = "login" | "signup" | "password_reset";

interface OtpChallenge {
  hashHex: string;
  phone: string;
  purpose: OtpPurpose;
  expiresAt: number;
  attempts: number;
  maxAttempts: number;
  used: boolean;
}

const DEFAULT_TTL_MS = 5 * 60 * 1000;
const DEFAULT_MAX_ATTEMPTS = 5;
const REQUEST_WINDOW_MS = 15 * 60 * 1000;
const MAX_REQUESTS_PER_PHONE = 5;
const MAX_VERIFY_PER_PHONE = 10;

// In-memory store (replace with Redis for multi-instance production deployments)
const challenges = new Map<string, OtpChallenge>();
const phoneRequestHistory = new Map<string, number[]>();
const phoneVerifyHistory = new Map<string, number[]>();

// Test-only delivery capture adapter (active strictly when NODE_ENV === "test")
let testDeliveryListener: ((phone: string, purpose: OtpPurpose, otp: string) => void) | null = null;

export function setTestOtpDeliveryAdapter(
  listener: ((phone: string, purpose: OtpPurpose, otp: string) => void) | null
): void {
  if (!env.isTest) {
    throw new Error("Test OTP delivery adapter is only allowed when NODE_ENV=test");
  }
  testDeliveryListener = listener;
}

function makeKey(phone: string, purpose: OtpPurpose): string {
  return `${purpose}:${phone}`;
}

function hashOtp(otp: string, phone: string, purpose: OtpPurpose): string {
  return crypto
    .createHash("sha256")
    .update(`${purpose}:${phone}:${otp}`)
    .digest("hex");
}

function checkWindowLimit(
  store: Map<string, number[]>,
  key: string,
  maxHits: number,
  windowMs: number
): boolean {
  const now = Date.now();
  const hits = (store.get(key) || []).filter((t) => now - t < windowMs);
  if (hits.length >= maxHits) {
    store.set(key, hits);
    return false;
  }
  hits.push(now);
  store.set(key, hits);
  return true;
}

export function normalizePhone(phone: string): string {
  return phone.trim().replace(/\s+/g, "");
}

export function checkOtpRequestRateLimit(phone: string): boolean {
  return checkWindowLimit(phoneRequestHistory, normalizePhone(phone), MAX_REQUESTS_PER_PHONE, REQUEST_WINDOW_MS);
}

export function checkOtpVerifyRateLimit(phone: string): boolean {
  return checkWindowLimit(phoneVerifyHistory, normalizePhone(phone), MAX_VERIFY_PER_PHONE, REQUEST_WINDOW_MS);
}

/**
 * Generates a CSPRNG 6-digit OTP challenge associated with (phone, purpose).
 * Never returns the OTP value to callers outside the test-only delivery adapter.
 */
export function createOtpChallenge(
  rawPhone: string,
  purpose: OtpPurpose = "login",
  ttlMs: number = DEFAULT_TTL_MS
): { expiresInSeconds: number } {
  const phone = normalizePhone(rawPhone);
  const otp = crypto.randomInt(100000, 1000000).toString();
  const challenge: OtpChallenge = {
    hashHex: hashOtp(otp, phone, purpose),
    phone,
    purpose,
    expiresAt: Date.now() + ttlMs,
    attempts: 0,
    maxAttempts: DEFAULT_MAX_ATTEMPTS,
    used: false,
  };
  challenges.set(makeKey(phone, purpose), challenge);

  if (env.isTest && testDeliveryListener) {
    testDeliveryListener(phone, purpose, otp);
  }

  return { expiresInSeconds: Math.floor(ttlMs / 1000) };
}

export interface OtpVerifyResult {
  ok: boolean;
  code?:
    | "CHALLENGE_NOT_FOUND"
    | "CHALLENGE_USED"
    | "CHALLENGE_EXPIRED"
    | "MAX_ATTEMPTS_EXCEEDED"
    | "INVALID_OTP";
  error?: string;
}

/**
 * Verifies an OTP challenge using constant-time digest comparison.
 * Marks challenge as used on success so OTPs cannot be reused.
 */
export function verifyOtpChallenge(
  rawPhone: string,
  purpose: OtpPurpose,
  otp: string
): OtpVerifyResult {
  const phone = normalizePhone(rawPhone);
  const challenge = challenges.get(makeKey(phone, purpose));

  if (!challenge || challenge.phone !== phone || challenge.purpose !== purpose) {
    return {
      ok: false,
      code: "CHALLENGE_NOT_FOUND",
      error: "No active OTP challenge found. Please request a new OTP.",
    };
  }
  if (challenge.used) {
    return {
      ok: false,
      code: "CHALLENGE_USED",
      error: "OTP has already been used. Please request a new OTP.",
    };
  }
  if (Date.now() > challenge.expiresAt) {
    challenges.delete(makeKey(phone, purpose));
    return {
      ok: false,
      code: "CHALLENGE_EXPIRED",
      error: "OTP has expired. Please request a new OTP.",
    };
  }
  if (challenge.attempts >= challenge.maxAttempts) {
    challenges.delete(makeKey(phone, purpose));
    return {
      ok: false,
      code: "MAX_ATTEMPTS_EXCEEDED",
      error: "Too many failed OTP attempts. Please request a new OTP.",
    };
  }

  challenge.attempts += 1;
  const candidateHex = hashOtp(otp, phone, purpose);
  const a = Buffer.from(candidateHex, "hex");
  const b = Buffer.from(challenge.hashHex, "hex");
  const match = a.length === b.length && crypto.timingSafeEqual(a, b);

  if (!match) {
    if (challenge.attempts >= challenge.maxAttempts) {
      challenges.delete(makeKey(phone, purpose));
      return {
        ok: false,
        code: "MAX_ATTEMPTS_EXCEEDED",
        error: "Too many failed OTP attempts. Please request a new OTP.",
      };
    }
    return { ok: false, code: "INVALID_OTP", error: "Invalid OTP." };
  }

  challenge.used = true;
  challenges.delete(makeKey(phone, purpose));
  return { ok: true };
}

/** Reset in-memory OTP state (for isolated automated tests only). */
export function resetOtpStateForTests(): void {
  if (!env.isTest) {
    throw new Error("resetOtpStateForTests is only allowed when NODE_ENV=test");
  }
  challenges.clear();
  phoneRequestHistory.clear();
  phoneVerifyHistory.clear();
}
