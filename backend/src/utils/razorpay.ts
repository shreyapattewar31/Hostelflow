import crypto from "crypto";
import Razorpay from "razorpay";
import { env } from "../config/env";

export interface RazorpayOrderLike {
  id: string;
  amount: number;
  currency: string;
  status: string;
  receipt?: string;
}

export interface RazorpayPaymentLike {
  id: string;
  order_id: string;
  amount: number | string;
  currency: string;
  status: "created" | "authorized" | "captured" | "refunded" | "failed";
  method: string;
  error_description?: string | null;
}

interface RazorpayClient {
  orders: {
    create: (params: Record<string, unknown>) => Promise<RazorpayOrderLike>;
    fetch: (orderId: string) => Promise<RazorpayOrderLike>;
    fetchPayments: (orderId: string) => Promise<{ items: RazorpayPaymentLike[] }>;
  };
  payments: {
    fetch: (paymentId: string) => Promise<RazorpayPaymentLike>;
    capture: (paymentId: string, amount: number, currency: string) => Promise<RazorpayPaymentLike>;
  };
}

let client: RazorpayClient | null = null;
let testClient: RazorpayClient | null = null;

export function setRazorpayClientForTests(next: RazorpayClient | null): void {
  if (!env.isTest) throw new Error("Razorpay test client injection is only allowed when NODE_ENV=test");
  testClient = next;
}

export function assertRazorpayConfigured(): void {
  if (!env.razorpayKeyId || !env.razorpayKeySecret || !env.razorpayWebhookSecret) {
    throw new Error("Razorpay credentials are not configured");
  }
}

function getClient(): RazorpayClient {
  if (env.isTest && testClient) return testClient;
  if (!env.razorpayKeyId || !env.razorpayKeySecret) {
    throw new Error("Razorpay key ID/secret are not configured");
  }
  if (!client) {
    client = new Razorpay({ key_id: env.razorpayKeyId, key_secret: env.razorpayKeySecret }) as unknown as RazorpayClient;
  }
  return client;
}

export async function createRazorpayOrder(input: {
  amountPaise: number;
  receipt: string;
  notes: Record<string, string>;
}): Promise<RazorpayOrderLike> {
  assertRazorpayConfigured();
  const order = await getClient().orders.create({
    amount: input.amountPaise,
    currency: "INR",
    receipt: input.receipt,
    notes: input.notes,
  });
  return {
    id: order.id,
    amount: Number(order.amount),
    currency: order.currency,
    status: order.status,
    receipt: order.receipt,
  };
}

export async function fetchRazorpayPayment(paymentId: string): Promise<RazorpayPaymentLike> {
  assertRazorpayConfigured();
  return getClient().payments.fetch(paymentId);
}

export async function captureRazorpayPayment(
  paymentId: string,
  amountPaise: number,
  currency: string
): Promise<RazorpayPaymentLike> {
  assertRazorpayConfigured();
  return getClient().payments.capture(paymentId, amountPaise, currency);
}

export async function fetchRazorpayOrderPayments(orderId: string): Promise<RazorpayPaymentLike[]> {
  assertRazorpayConfigured();
  const response = await getClient().orders.fetchPayments(orderId);
  return response.items ?? [];
}

export function verifyRazorpayPaymentSignature(
  orderId: string,
  paymentId: string,
  signature: string
): boolean {
  if (!env.razorpayKeySecret) return false;
  const expected = crypto
    .createHmac("sha256", env.razorpayKeySecret)
    .update(`${orderId}|${paymentId}`)
    .digest("hex");
  return timingSafeEqualHex(expected, signature);
}

export function verifyRazorpayWebhookSignature(rawBody: Buffer, signature: string): boolean {
  if (!env.razorpayWebhookSecret) return false;
  const expected = crypto.createHmac("sha256", env.razorpayWebhookSecret).update(rawBody).digest("hex");
  return timingSafeEqualHex(expected, signature);
}

function timingSafeEqualHex(expected: string, actual: string): boolean {
  const a = Buffer.from(expected, "utf8");
  const b = Buffer.from(actual, "utf8");
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export function mapRazorpayMethod(method?: string): "upi" | "card" | "netbanking" | "cash" | "bank_transfer" {
  const value = (method || "").toLowerCase();
  if (value.includes("upi")) return "upi";
  if (value.includes("card")) return "card";
  if (value.includes("netbanking") || value.includes("bank")) return "netbanking";
  if (value.includes("wallet")) return "upi";
  return "upi";
}