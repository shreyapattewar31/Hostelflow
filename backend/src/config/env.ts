import crypto from "crypto";
import dotenv from "dotenv";
import { z } from "zod";

dotenv.config();

const ephemeralJwtSecret = crypto.randomBytes(32).toString("hex");
const ephemeralOtpSecret = crypto.randomBytes(32).toString("hex");

const redisUrlSchema = z
  .string()
  .default("redis://127.0.0.1:6379")
  .superRefine((value, ctx) => {
    let url: URL;
    try {
      url = new URL(value);
    } catch {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "REDIS_URL must be a valid redis:// or rediss:// URL",
      });
      return;
    }

    if (url.protocol !== "redis:" && url.protocol !== "rediss:") {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "REDIS_URL must use redis:// or rediss://",
      });
      return;
    }

    if (!url.hostname) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "REDIS_URL must include a host",
      });
      return;
    }

    const port = Number(url.port || (url.protocol === "rediss:" ? "6380" : "6379"));
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "REDIS_URL has an invalid port",
      });
      return;
    }

    if (/rejectUnauthorized\s*=\s*(false|0)/i.test(url.search)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "REDIS_URL must not disable TLS certificate verification",
      });
    }
  });

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().positive().default(3000),
  MONGODB_URI: z.string().min(1).default("mongodb://127.0.0.1:27017/hostel_saas"),
  JWT_SECRET: z.string().optional(),
  JWT_EXPIRES_IN: z.string().default("7d"),
  CORS_ORIGIN: z.string().default("http://localhost:3000"),
  RAZORPAY_KEY_ID: z.string().default(""),
  RAZORPAY_KEY_SECRET: z.string().default(""),
  RAZORPAY_WEBHOOK_SECRET: z.string().default(""),
  FRONTEND_URL: z.string().default(""),
  REDIS_URL: redisUrlSchema,
  REDIS_PROVIDER: z.enum(["redis", "mock"]).default("redis"),
  OTP_HMAC_SECRET: z.string().min(32).default(ephemeralOtpSecret),
  OTP_EXPIRY_SECONDS: z.coerce.number().int().positive().default(300),
  OTP_MAX_ATTEMPTS: z.coerce.number().int().positive().default(5),
  OTP_RESEND_COOLDOWN_SECONDS: z.coerce.number().int().min(0).default(30),
  SMS_PROVIDER: z.enum(["mock", "msg91"]).default("mock"),
  MSG91_AUTH_KEY: z.string().default(""),
  MSG91_TEMPLATE_ID: z.string().default(""),
  MSG91_SENDER_ID: z.string().default(""),
  MOCK_OTP_CODE: z.string().regex(/^[0-9]{6}$/, "MOCK_OTP_CODE must be exactly 6 digits").optional(),
});

export function parseEnv(input: NodeJS.ProcessEnv = process.env) {
  const parsed = envSchema.safeParse(input);
  if (!parsed.success) {
    const paths = Array.from(
      new Set(parsed.error.issues.map((issue) => issue.path.join(".") || "env"))
    );
    throw new Error(`Invalid environment configuration: ${paths.join(", ")}`);
  }

  const data = parsed.data;
  const isProduction = data.NODE_ENV === "production";
  const isTest = data.NODE_ENV === "test";

  // MSG91 mode requires all required credentials
  if (data.SMS_PROVIDER === "msg91") {
    if (!data.MSG91_AUTH_KEY) {
      throw new Error("Invalid environment configuration: MSG91_AUTH_KEY is required when SMS_PROVIDER is 'msg91'");
    }
    if (!data.MSG91_TEMPLATE_ID) {
      throw new Error("Invalid environment configuration: MSG91_TEMPLATE_ID is required when SMS_PROVIDER is 'msg91'");
    }
    if (!data.MSG91_SENDER_ID) {
      throw new Error("Invalid environment configuration: MSG91_SENDER_ID is required when SMS_PROVIDER is 'msg91'");
    }
  }

  if (isProduction && data.SMS_PROVIDER === "mock") {
    console.warn("[env] SMS_PROVIDER is 'mock' in production mode — configure MSG91 credentials for live SMS delivery.");
  }

  return {
    nodeEnv: data.NODE_ENV,
    isProduction,
    isTest,
    port: data.PORT,
    mongodbUri: data.MONGODB_URI,
    jwtSecret: data.JWT_SECRET || ephemeralJwtSecret,
    jwtExpiresIn: data.JWT_EXPIRES_IN,
    corsOrigin: data.CORS_ORIGIN,
    frontendUrl: data.FRONTEND_URL.trim().replace(/\/+$/, ""),
    razorpayKeyId: data.RAZORPAY_KEY_ID,
    razorpayKeySecret: data.RAZORPAY_KEY_SECRET,
    razorpayWebhookSecret: data.RAZORPAY_WEBHOOK_SECRET,
    enableDemoAuth:
      data.NODE_ENV !== "production" && input.ENABLE_DEMO_AUTH === "true",
    redisUrl: data.REDIS_URL,
    redisProvider: isProduction ? "redis" : data.REDIS_PROVIDER,
    otpHmacSecret: data.OTP_HMAC_SECRET,
    otpExpirySeconds: data.OTP_EXPIRY_SECONDS,
    otpMaxAttempts: data.OTP_MAX_ATTEMPTS,
    otpResendCooldownSeconds: data.OTP_RESEND_COOLDOWN_SECONDS,
    smsProvider: data.SMS_PROVIDER,
    msg91AuthKey: data.MSG91_AUTH_KEY,
    msg91TemplateId: data.MSG91_TEMPLATE_ID,
    msg91SenderId: data.MSG91_SENDER_ID,
    mockOtpCode: data.MOCK_OTP_CODE ?? (isProduction ? undefined : "123456"),
  };
}

export const env = parseEnv();

export function getFrontendBaseUrl(): string {
  const configured = (process.env.FRONTEND_URL || env.frontendUrl || "").trim().replace(/\/+$/, "");
  if (configured) return configured;
  if (env.isProduction) {
    throw new Error("FRONTEND_URL must be configured in production to generate external links.");
  }
  return "http://localhost:3000";
}

export function assertRazorpayConfigured(): void {
  if (!env.razorpayKeyId || !env.razorpayKeySecret || !env.razorpayWebhookSecret) {
    throw new Error(
      "Razorpay credentials are not configured. Set RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET, and RAZORPAY_WEBHOOK_SECRET."
    );
  }
}