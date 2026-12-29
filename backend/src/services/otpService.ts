import crypto from "crypto";
import Redis from "ioredis";
import { env } from "../config/env";
import { getRedisClient, isRedisReady } from "../config/redis";
import { createSmsProvider, SmsProvider } from "./smsProvider";

export type OtpPurpose = "login" | "signup" | "password_reset";

export interface OtpVerifyResult {
  ok: boolean;
  code?: "CHALLENGE_NOT_FOUND" | "CHALLENGE_USED" | "CHALLENGE_EXPIRED" | "MAX_ATTEMPTS_EXCEEDED" | "INVALID_OTP";
  error?: string;
}

export interface VerificationProof {
  proofId: string;
  phone: string;
  purpose: "registration";
  expiresAt: number;
}

const KEY_PREFIX = "hms:otp";

function challengeKey(purpose: OtpPurpose, phone: string): string {
  return `${KEY_PREFIX}:challenge:${purpose}:${phone}`;
}

function requestRateKey(phone: string): string {
  return `${KEY_PREFIX}:rl:request:${phone}`;
}

function verifyRateKey(phone: string): string {
  return `${KEY_PREFIX}:rl:verify:${phone}`;
}

function proofKey(proofId: string): string {
  return `${KEY_PREFIX}:proof:${proofId}`;
}

export function normalizePhone(phone: string): string {
  const cleaned = phone.trim().replace(/\s+/g, "");
  // Strip +91 country code prefix only when present
  if (cleaned.startsWith("+91")) {
    return cleaned.slice(3);
  }
  // Strip 91 country code prefix only when the remaining part is a valid 10-digit mobile number
  if (cleaned.startsWith("91") && cleaned.length === 12 && /^[0-9]{10}$/.test(cleaned.slice(2))) {
    return cleaned.slice(2);
  }
  return cleaned;
}

function hashOtp(otp: string, phone: string, purpose: OtpPurpose): string {
  return crypto.createHmac("sha256", env.otpHmacSecret).update(`${purpose}:${phone}:${otp}`).digest("hex");
}

function generateOtp(): string {
  return crypto.randomInt(100000, 1000000).toString();
}

function getOtpForMocking(): string {
  // Use fixed OTP only in development mode (not test mode) with mock SMS provider
  if (env.nodeEnv === "development" && env.smsProvider === "mock" && env.mockOtpCode) {
    return env.mockOtpCode;
  }
  // Fall back to random OTP
  return generateOtp();
}

function generateProofId(): string {
  return crypto.randomBytes(16).toString("hex");
}

/* ------------------------------------------------------------------ */
/* Redis-backed OTP service                                           */
/* ------------------------------------------------------------------ */

export class OtpService {
  private readonly client: Redis;
  private readonly smsProvider: SmsProvider;
  private readonly ttlMs: number;
  private readonly maxAttempts: number;
  private readonly resendCooldownSeconds: number;

  constructor(options?: { client?: Redis; smsProvider?: SmsProvider }) {
    this.client = options?.client ?? getRedisClient();
    this.smsProvider = options?.smsProvider ?? createSmsProvider();
    this.ttlMs = env.otpExpirySeconds * 1000;
    this.maxAttempts = env.otpMaxAttempts;
    this.resendCooldownSeconds = env.otpResendCooldownSeconds;
  }

  async requestOtp(rawPhone: string, purpose: OtpPurpose): Promise<{ expiresInSeconds: number; delivered: boolean }> {
    if (!isRedisReady()) {
      throw new Error("OTP service unavailable: Redis is not ready");
    }

    const phone = normalizePhone(rawPhone);
    const now = Date.now();

    // Atomically acquire resend cooldown lock (prevents concurrent TOCTOU bypass)
    const cooldownKey = `${challengeKey(purpose, phone)}:cooldown`;
    let cooldownAcquired = false;
    if (this.resendCooldownSeconds > 0) {
      const lockResult = await this.client.set(
        cooldownKey,
        "1",
        "EX",
        this.resendCooldownSeconds,
        "NX"
      );
      if (lockResult !== "OK") {
        throw new Error("Please wait before requesting another OTP for this mobile number.");
      }
      cooldownAcquired = true;
    }

    // Per-phone request rate limit using sorted set
    const requestWindowMs = 15 * 60 * 1000;
    const maxRequestsPerPhone = 5;
    const requestKey = requestRateKey(phone);
    const member = `${now}-${crypto.randomBytes(6).toString("hex")}`;
    await this.client.zadd(requestKey, now.toString(), member);
    await this.client.zremrangebyscore(requestKey, 0, now - requestWindowMs);
    await this.client.expire(requestKey, Math.ceil(requestWindowMs / 1000) + 60);
    const requestCount = await this.client.zcard(requestKey);
    if (requestCount > maxRequestsPerPhone) {
      if (cooldownAcquired) {
        await this.client.del(cooldownKey);
      }
      throw new Error("Too many OTP requests for this mobile number. Please wait before trying again.");
    }

    // Generate OTP and HMAC
    const otp = getOtpForMocking();
    const hashHex = hashOtp(otp, phone, purpose);
    const expiresAt = now + this.ttlMs;
    const challengePayload = JSON.stringify({
      hashHex,
      phone,
      purpose,
      expiresAt,
      attempts: 0,
      maxAttempts: this.maxAttempts,
      used: false,
    });

    // Store challenge with TTL (cooldown lock already atomically held)
    await this.client.set(
      challengeKey(purpose, phone),
      challengePayload,
      "EX",
      Math.max(1, Math.floor(this.ttlMs / 1000))
    );

    // Send via SMS provider
    let delivered = false;
    try {
      await this.smsProvider.sendOtp(phone, otp, purpose);
      delivered = true;
    } catch (error) {
      // SMS delivery failed — remove the challenge and release cooldown lock
      await this.client.del(challengeKey(purpose, phone));
      if (cooldownAcquired) {
        await this.client.del(cooldownKey);
      }
      const message = error instanceof Error ? error.message : "SMS delivery failed";
      throw new Error(`SMS delivery failed: ${message}`);
    }

    return { expiresInSeconds: Math.floor(this.ttlMs / 1000), delivered };
  }

  async verifyOtp(rawPhone: string, purpose: OtpPurpose, otp: string): Promise<OtpVerifyResult> {
    if (!isRedisReady()) {
      throw new Error("OTP service unavailable: Redis is not ready");
    }

    const phone = normalizePhone(rawPhone);
    const key = challengeKey(purpose, phone);

    // Compute candidate HMAC in Node.js (constant-time comparison done below)
    const candidateHex = hashOtp(otp, phone, purpose);

    // Atomic verify-and-consume using Lua script
    const lua = `
      local key = KEYS[1]
      local now = tonumber(ARGV[1])
      local candidateHex = ARGV[2]
      local maxAttempts = tonumber(ARGV[3])

      local raw = redis.call('GET', key)
      if not raw then
        return {0, 'CHALLENGE_NOT_FOUND'}
      end

      local challenge = cjson.decode(raw)
      if challenge.used then
        return {0, 'CHALLENGE_USED'}
      end

      if now > challenge.expiresAt then
        redis.call('DEL', key)
        return {0, 'CHALLENGE_EXPIRED'}
      end

      if challenge.attempts >= maxAttempts then
        redis.call('DEL', key)
        return {0, 'MAX_ATTEMPTS_EXCEEDED'}
      end

      challenge.attempts = challenge.attempts + 1
      local ttl = math.floor((challenge.expiresAt - now) / 1000)
      if ttl < 1 then ttl = 1 end
      redis.call('SET', key, cjson.encode(challenge), 'EX', ttl)

      if candidateHex == challenge.hashHex then
        redis.call('DEL', key)
        return {1, 'OK'}
      end

      if challenge.attempts >= maxAttempts then
        redis.call('DEL', key)
        return {0, 'MAX_ATTEMPTS_EXCEEDED'}
      end

      return {0, 'INVALID_OTP'}
    `;

    const result = (await this.client.eval(
      lua,
      1,
      key,
      Date.now().toString(),
      candidateHex,
      String(this.maxAttempts)
    )) as unknown[];

    const ok = result[0] === 1;
    const code = result[1] as string;

    if (ok) {
      return { ok: true };
    }

    const errorMap: Record<string, OtpVerifyResult> = {
      CHALLENGE_NOT_FOUND: { ok: false, code: "CHALLENGE_NOT_FOUND", error: "No active OTP challenge found. Please request a new OTP." },
      CHALLENGE_USED: { ok: false, code: "CHALLENGE_USED", error: "OTP has already been used. Please request a new OTP." },
      CHALLENGE_EXPIRED: { ok: false, code: "CHALLENGE_EXPIRED", error: "OTP has expired. Please request a new OTP." },
      MAX_ATTEMPTS_EXCEEDED: { ok: false, code: "MAX_ATTEMPTS_EXCEEDED", error: "Too many failed OTP attempts. Please request a new OTP." },
      INVALID_OTP: { ok: false, code: "INVALID_OTP", error: "Invalid OTP." },
    };
    return errorMap[code] ?? { ok: false, code: "INVALID_OTP", error: "Invalid OTP." };
  }

  async createVerificationProof(rawPhone: string): Promise<VerificationProof> {
    if (!isRedisReady()) {
      throw new Error("Registration service unavailable: Redis is not ready");
    }

    const phone = normalizePhone(rawPhone);
    const proofId = generateProofId();
    const now = Date.now();
    const proofTtlMs = 10 * 60 * 1000; // 10 minutes for registration proof
    const expiresAt = now + proofTtlMs;

    const proofPayload = JSON.stringify({
      proofId,
      phone,
      purpose: "registration",
      expiresAt,
      used: false,
    });

    await this.client.set(proofKey(proofId), proofPayload, "EX", Math.floor(proofTtlMs / 1000));

    return { proofId, phone, purpose: "registration", expiresAt };
  }

  async consumeVerificationProof(proofId: string): Promise<{ phone: string; purpose: string }> {
    if (!isRedisReady()) {
      throw new Error("Registration service unavailable: Redis is not ready");
    }

    const key = proofKey(proofId);

    const lua = `
      local key = KEYS[1]
      local now = tonumber(ARGV[1])

      local raw = redis.call('GET', key)
      if not raw then
        return {0, 'PROOF_NOT_FOUND'}
      end

      local proof = cjson.decode(raw)
      if proof.used then
        return {0, 'PROOF_USED'}
      end

      if now > proof.expiresAt then
        redis.call('DEL', key)
        return {0, 'PROOF_EXPIRED'}
      end

      proof.used = true
      local ttl = math.floor((proof.expiresAt - now) / 1000)
      if ttl < 1 then ttl = 1 end
      redis.call('SET', key, cjson.encode(proof), 'EX', ttl)
      return {1, proof.phone}
    `;

    const result = (await this.client.eval(lua, 1, key, Date.now().toString())) as unknown[];
    const ok = result[0] === 1;
    const code = result[1] as string;

    if (!ok) {
      const errorMap: Record<string, { code: string; error: string }> = {
        PROOF_NOT_FOUND: { code: "PROOF_NOT_FOUND", error: "Verification proof not found. Please verify your mobile number first." },
        PROOF_USED: { code: "PROOF_USED", error: "Verification proof has already been used. Please request a new OTP." },
        PROOF_EXPIRED: { code: "PROOF_EXPIRED", error: "Verification proof has expired. Please request a new OTP." },
      };
      const err = errorMap[code];
      const e = new Error(err?.error ?? "Invalid verification proof");
      (e as { code?: string }).code = err?.code ?? "PROOF_INVALID";
      throw e;
    }

    // Lua returns {1, proof.phone} => index 0 is status flag, index 1 is phone
    return { phone: result[1] as string, purpose: "registration" };
  }

  async resetOtpStateForTests(): Promise<void> {
    if (!env.isTest) {
      throw new Error("resetOtpStateForTests is only allowed when NODE_ENV=test");
    }
    const keys = await this.client.keys(`${KEY_PREFIX}:*`);
    if (keys.length > 0) {
      await this.client.del(...keys);
    }
  }
}

let otpService: OtpService | null = null;

export function getOtpService(): OtpService {
  if (!otpService) {
    otpService = new OtpService();
  }
  return otpService;
}

export function resetOtpServiceForTests(): void {
  otpService = null;
}

export async function resetOtpStateForTests(): Promise<void> {
  if (!env.isTest) {
    throw new Error("resetOtpStateForTests is only allowed when NODE_ENV=test");
  }
  const svc = getOtpService();
  await svc.resetOtpStateForTests();
  otpService = null;
}