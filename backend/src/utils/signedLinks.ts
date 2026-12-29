import crypto from "crypto";
import { env } from "../config/env";

interface BasePayload {
  exp: number; // unix epoch ms
}

export interface KycViewTokenPayload extends BasePayload {
  kind: "kyc_view";
  residentId: string;
  orgId: string;
  fileIndex: number;
  issuedBy: string;
}

export interface PaymentLinkTokenPayload extends BasePayload {
  kind: "payment_link";
  invoiceId: string;
  orgId: string;
  residentId: string;
}

type SignedPayload = KycViewTokenPayload | PaymentLinkTokenPayload;
export type SignedPayloadInput =
  | Omit<KycViewTokenPayload, "exp">
  | Omit<PaymentLinkTokenPayload, "exp">;

function signRaw(encoded: string): string {
  return crypto
    .createHmac("sha256", env.jwtSecret)
    .update(encoded)
    .digest("base64url");
}

export function createSignedToken(payload: SignedPayloadInput, ttlMs: number): string {
  const full = { ...payload, exp: Date.now() + ttlMs } as SignedPayload;
  const encoded = Buffer.from(JSON.stringify(full), "utf8").toString("base64url");
  const sig = signRaw(encoded);
  return `${encoded}.${sig}`;
}

export function verifySignedToken<T extends SignedPayload>(
  token: string,
  expectedKind: T["kind"]
): T | null {
  if (!token || typeof token !== "string") return null;
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  if (!encoded || !sig) return null;

  const expectedSig = signRaw(encoded);
  const sigBuf = Buffer.from(sig, "utf8");
  const expectedBuf = Buffer.from(expectedSig, "utf8");
  if (sigBuf.length !== expectedBuf.length) return null;
  if (!crypto.timingSafeEqual(sigBuf, expectedBuf)) return null;

  try {
    const parsed = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8")) as T;
    if (!parsed || parsed.kind !== expectedKind) return null;
    if (typeof parsed.exp !== "number" || Date.now() > parsed.exp) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function escapeRegex(input: string): string {
  return input.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function escapeCsvCell(val: unknown): string {
  let s = String(val ?? "");
  // Guard against spreadsheet formula injection
  if (/^[=+\-@\t\r]/.test(s)) {
    s = `'${s}`;
  }
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
