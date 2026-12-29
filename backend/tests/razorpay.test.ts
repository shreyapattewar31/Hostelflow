import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import crypto from "crypto";
import http from "http";
import mongoose from "mongoose";
import { createApp } from "../src/app";
import { Plan, Organisation, Hostel, Resident, User, Invoice, Payment, PaymentOrder } from "../src/models";
import { signToken } from "../src/middleware/auth";
import { setRazorpayClientForTests } from "../src/utils/razorpay";

type RazorpayPayment = {
  id: string;
  order_id: string;
  amount: number;
  currency: string;
  status: "captured" | "authorized" | "failed";
  method: string;
};

const fake = {
  sequence: 0,
  orders: new Map<string, any>(),
  payments: new Map<string, RazorpayPayment>(),
};

const fakeClient = {
  orders: {
    create: async (params: any) => {
      const id = `order_test_${++fake.sequence}`;
      const order = { id, amount: Number(params.amount), currency: params.currency, status: "created", receipt: params.receipt };
      fake.orders.set(id, order);
      return order;
    },
    fetch: async (id: string) => {
      const order = fake.orders.get(id);
      if (!order) throw new Error("Razorpay order not found");
      return order;
    },
    fetchPayments: async (id: string) => ({
      items: [...fake.payments.values()].filter((payment) => payment.order_id === id),
    }),
  },
  payments: {
    fetch: async (id: string) => {
      const payment = fake.payments.get(id);
      if (!payment) throw new Error("Razorpay payment not found");
      return { ...payment };
    },
    capture: async (id: string, amount: number, currency: string) => {
      const payment = fake.payments.get(id);
      if (!payment) throw new Error("Razorpay payment not found");
      return { ...payment, amount: Number(amount), currency, status: "captured" };
    },
  },
};

function addCapturedPayment(orderId: string, amountPaise: number, paymentId?: string): RazorpayPayment {
  const payment: RazorpayPayment = {
    id: paymentId || `pay_test_${++fake.sequence}`,
    order_id: orderId,
    amount: amountPaise,
    currency: "INR",
    status: "captured",
    method: "upi",
  };
  fake.payments.set(payment.id, payment);
  return payment;
}

function addFailedPayment(orderId: string, paymentId?: string): RazorpayPayment {
  const payment: RazorpayPayment = {
    id: paymentId || `pay_failed_${++fake.sequence}`,
    order_id: orderId,
    amount: 900000,
    currency: "INR",
    status: "failed",
    method: "upi",
  };
  fake.payments.set(payment.id, payment);
  return payment;
}

function signPayment(orderId: string, paymentId: string, secret = process.env.RAZORPAY_KEY_SECRET!) {
  return crypto.createHmac("sha256", secret).update(`${orderId}|${paymentId}`).digest("hex");
}

function signWebhook(payload: string, secret = process.env.RAZORPAY_WEBHOOK_SECRET!) {
  return crypto.createHmac("sha256", secret).update(payload).digest("hex");
}

function capturedEvent(orderId: string, payment: RazorpayPayment, eventId = `evt_${payment.id}`) {
  return JSON.stringify({
    event: "payment.captured",
    id: eventId,
    payload: { payment: { entity: payment } },
  });
}

let server: http.Server;
let baseUrl = "";

let orgAId = "";
let orgBId = "";
let hostelAId = "";
let hostelBId = "";
let residentAId = "";
let residentBId = "";
let residentCId = "";
let residentAToken = "";
let residentBToken = "";
let residentCToken = "";

async function api(
  path: string,
  options: { method?: string; token?: string; body?: unknown; rawBody?: string; headers?: Record<string, string> } = {}
) {
  const headers: Record<string, string> = { "Content-Type": "application/json", ...(options.headers || {}) };
  if (options.token) headers.Authorization = `Bearer ${options.token}`;
  const res = await fetch(`${baseUrl}${path}`, {
    method: options.method || "GET",
    headers,
    body:
      options.rawBody !== undefined
        ? options.rawBody
        : options.body !== undefined
          ? JSON.stringify(options.body)
          : undefined,
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
}

async function makeInvoice(
  orgId: string,
  hostelId: string,
  residentId: string,
  totalPaise: number,
  paidPaise = 0,
  status: "unpaid" | "partial" | "paid" = "unpaid",
  suffix = "1"
) {
  return Invoice.create({
    orgId,
    hostelId,
    residentId,
    invoiceNumber: `INV-TEST-${suffix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    period: "2026-12",
    type: "monthly",
    lines: [{ label: "Rent", category: "rent", amountPaise: totalPaise }],
    totalPaise,
    paidPaise,
    dueAt: new Date(),
    status: paidPaise >= totalPaise ? "paid" : status,
  });
}

before(async () => {
  await mongoose.connect(process.env.MONGODB_URI!);
  await mongoose.connection.dropDatabase();
  setRazorpayClientForTests(fakeClient as any);

  const plan = await Plan.create({
    code: "growth",
    name: "Growth",
    priceMonthlyPaise: 149900,
    bedLimit: 200,
    hostelLimit: 5,
    features: ["All"],
  });

  const orgA = await Organisation.create({
    name: "Org A Razorpay",
    slug: "org-a-razorpay-test",
    planId: plan._id,
    subscriptionStatus: "active",
    renewsAt: new Date(Date.now() + 30 * 86400000),
    contactPhone: "9100000001",
  });
  const orgB = await Organisation.create({
    name: "Org B Razorpay",
    slug: "org-b-razorpay-test",
    planId: plan._id,
    subscriptionStatus: "active",
    renewsAt: new Date(Date.now() + 30 * 86400000),
    contactPhone: "9100000002",
  });
  orgAId = orgA._id.toString();
  orgBId = orgB._id.toString();

  const hostelA = await Hostel.create({
    orgId: orgA._id,
    name: "Hostel A",
    code: "HRA",
    address: "Addr A",
    city: "Pune",
  });
  const hostelB = await Hostel.create({
    orgId: orgB._id,
    name: "Hostel B",
    code: "HRB",
    address: "Addr B",
    city: "Mumbai",
  });
  hostelAId = hostelA._id.toString();
  hostelBId = hostelB._id.toString();

  const residentA = await Resident.create({
    orgId: orgA._id,
    hostelId: hostelA._id,
    name: "Resident A",
    phone: "9100000011",
    dob: new Date("2001-01-01"),
    gender: "male",
    guardian: { name: "Guardian A", phone: "9100000091", relation: "Parent" },
    emergencyContact: { name: "Guardian A", phone: "9100000091" },
    qrCode: `QR-A-${Date.now()}`,
    status: "active",
  });
  const residentB = await Resident.create({
    orgId: orgA._id,
    hostelId: hostelA._id,
    name: "Resident B",
    phone: "9100000012",
    dob: new Date("2001-01-01"),
    gender: "male",
    guardian: { name: "Guardian B", phone: "9100000092", relation: "Parent" },
    emergencyContact: { name: "Guardian B", phone: "9100000092" },
    qrCode: `QR-B-${Date.now()}`,
    status: "active",
  });
  const residentC = await Resident.create({
    orgId: orgB._id,
    hostelId: hostelB._id,
    name: "Resident C",
    phone: "9100000013",
    dob: new Date("2001-01-01"),
    gender: "male",
    guardian: { name: "Guardian C", phone: "9100000093", relation: "Parent" },
    emergencyContact: { name: "Guardian C", phone: "9100000093" },
    qrCode: `QR-C-${Date.now()}`,
    status: "active",
  });
  residentAId = residentA._id.toString();
  residentBId = residentB._id.toString();
  residentCId = residentC._id.toString();

  const userA = await User.create({
    orgId: orgA._id,
    name: "Resident A User",
    phone: "9100000011",
    role: "resident",
    hostelIds: [hostelA._id],
    residentId: residentA._id,
  });
  const userB = await User.create({
    orgId: orgA._id,
    name: "Resident B User",
    phone: "9100000012",
    role: "resident",
    hostelIds: [hostelA._id],
    residentId: residentB._id,
  });
  const userC = await User.create({
    orgId: orgB._id,
    name: "Resident C User",
    phone: "9100000013",
    role: "resident",
    hostelIds: [hostelB._id],
    residentId: residentC._id,
  });

  residentAToken = signToken({
    userId: userA._id.toString(),
    orgId: orgAId,
    role: "resident",
    name: "Resident A",
    phone: userA.phone,
    hostelIds: [hostelAId],
    residentId: residentAId,
  });
  residentBToken = signToken({
    userId: userB._id.toString(),
    orgId: orgAId,
    role: "resident",
    name: "Resident B",
    phone: userB.phone,
    hostelIds: [hostelAId],
    residentId: residentBId,
  });
  residentCToken = signToken({
    userId: userC._id.toString(),
    orgId: orgBId,
    role: "resident",
    name: "Resident C",
    phone: userC.phone,
    hostelIds: [hostelBId],
    residentId: residentCId,
  });

  const app = createApp();
  server = app.listen(0);
  const addr = server.address() as { port: number };
  baseUrl = `http://127.0.0.1:${addr.port}`;
});

after(async () => {
  if (server) server.close();
  setRazorpayClientForTests(null);
  await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
});

describe("Razorpay Test Mode integration (mocked gateway)", () => {
  it("1. authenticated resident creates a valid payment order", async () => {
    const invoice = await makeInvoice(orgAId, hostelAId, residentAId, 900000, 0, "unpaid", "happy");
    const res = await api("/api/payments/create-order", {
      method: "POST",
      token: residentAToken,
      body: { invoiceId: invoice._id.toString() },
    });
    assert.equal(res.status, 201);
    assert.equal(res.data.amountPaise, 900000);
    assert.equal(res.data.currency, "INR");
    assert.equal(res.data.keyId, "test_key_id");
    assert.equal(res.data.invoice.duePaise, 900000);

    const order = await PaymentOrder.findOne({ razorpayOrderId: res.data.orderId });
    assert.ok(order);
    assert.equal(order!.amountPaise, 900000);
    assert.equal(order!.status, "created");
    assert.equal(order!.active, true);
    assert.ok(fake.orders.has(res.data.orderId));
  });

  it("2. resident cannot pay another resident's invoice", async () => {
    const invoice = await makeInvoice(orgAId, hostelAId, residentBId, 900000, 0, "unpaid", "other-resident");
    const res = await api("/api/payments/create-order", {
      method: "POST",
      token: residentAToken,
      body: { invoiceId: invoice._id.toString() },
    });
    assert.equal(res.status, 404);
  });

  it("3. cross-organisation requests are rejected", async () => {
    const invoice = await makeInvoice(orgBId, hostelBId, residentCId, 900000, 0, "unpaid", "cross-org");
    const res = await api("/api/payments/create-order", {
      method: "POST",
      token: residentAToken,
      body: { invoiceId: invoice._id.toString() },
    });
    assert.equal(res.status, 404);
  });

  it("4. invalid invoices are rejected", async () => {
    const invalidFormat = await api("/api/payments/create-order", {
      method: "POST",
      token: residentAToken,
      body: { invoiceId: "not-an-objectid" },
    });
    assert.equal(invalidFormat.status, 400);

    const missing = await api("/api/payments/create-order", {
      method: "POST",
      token: residentAToken,
      body: { invoiceId: new mongoose.Types.ObjectId().toString() },
    });
    assert.equal(missing.status, 404);
  });

  it("5. fully paid invoices are rejected", async () => {
    const invoice = await makeInvoice(orgAId, hostelAId, residentAId, 900000, 900000, "paid", "paid");
    const res = await api("/api/payments/create-order", {
      method: "POST",
      token: residentAToken,
      body: { invoiceId: invoice._id.toString() },
    });
    assert.equal(res.status, 404);
  });

  it("6. frontend amount manipulation is rejected", async () => {
    const invoice = await makeInvoice(orgAId, hostelAId, residentAId, 900000, 0, "unpaid", "tamper");
    const res = await api("/api/payments/create-order", {
      method: "POST",
      token: residentAToken,
      body: { invoiceId: invoice._id.toString(), amountRupees: 1, amountPaise: 1 },
    });
    assert.equal(res.status, 400);
    assert.equal(await PaymentOrder.countDocuments({ invoiceId: invoice._id }), 0);
  });

  it("7. invalid payment signatures are rejected", async () => {
    const invoice = await makeInvoice(orgAId, hostelAId, residentAId, 900000, 0, "unpaid", "bad-signature");
    const created = await api("/api/payments/create-order", {
      method: "POST",
      token: residentAToken,
      body: { invoiceId: invoice._id.toString() },
    });
    assert.equal(created.status, 201);
    const payment = addCapturedPayment(created.data.orderId, 900000);
    const res = await api("/api/payments/verify", {
      method: "POST",
      token: residentAToken,
      body: {
        razorpay_order_id: created.data.orderId,
        razorpay_payment_id: payment.id,
        razorpay_signature: "invalid-signature",
      },
    });
    assert.equal(res.status, 400);
    assert.equal(await Payment.countDocuments({ razorpayOrderId: created.data.orderId }), 0);
  });

  it("8. valid payment signatures are verified and update the invoice", async () => {
    const invoice = await makeInvoice(orgAId, hostelAId, residentAId, 900000, 0, "unpaid", "valid-signature");
    const created = await api("/api/payments/create-order", {
      method: "POST",
      token: residentAToken,
      body: { invoiceId: invoice._id.toString() },
    });
    assert.equal(created.status, 201);
    const payment = addCapturedPayment(created.data.orderId, 900000);
    const res = await api("/api/payments/verify", {
      method: "POST",
      token: residentAToken,
      body: {
        razorpay_order_id: created.data.orderId,
        razorpay_payment_id: payment.id,
        razorpay_signature: signPayment(created.data.orderId, payment.id),
      },
    });
    assert.equal(res.status, 200);
    assert.equal(res.data.status, "captured");
    assert.ok(res.data.receiptNumber);

    const savedPayment = await Payment.findOne({ razorpayOrderId: created.data.orderId });
    assert.ok(savedPayment);
    assert.equal(savedPayment!.amountPaise, 900000);
    const updated = await Invoice.findById(invoice._id);
    assert.equal(updated!.paidPaise, 900000);
    assert.equal(updated!.status, "paid");
  });

  it("9. unsigned webhooks are rejected", async () => {
    const invoice = await makeInvoice(orgAId, hostelAId, residentAId, 900000, 0, "unpaid", "unsigned-webhook");
    const created = await api("/api/payments/create-order", {
      method: "POST",
      token: residentAToken,
      body: { invoiceId: invoice._id.toString() },
    });
    const payment = addCapturedPayment(created.data.orderId, 900000);
    const payload = capturedEvent(created.data.orderId, payment);
    const res = await api("/api/payments/razorpay-webhook", { method: "POST", rawBody: payload });
    assert.equal(res.status, 401);
  });

  it("10. invalid webhook signatures are rejected", async () => {
    const invoice = await makeInvoice(orgAId, hostelAId, residentAId, 900000, 0, "unpaid", "invalid-webhook-sig");
    const created = await api("/api/payments/create-order", {
      method: "POST",
      token: residentAToken,
      body: { invoiceId: invoice._id.toString() },
    });
    const payment = addCapturedPayment(created.data.orderId, 900000);
    const payload = capturedEvent(created.data.orderId, payment);
    const res = await api("/api/payments/razorpay-webhook", {
      method: "POST",
      rawBody: payload,
      headers: { "x-razorpay-signature": "invalid-signature" },
    });
    assert.equal(res.status, 401);
  });

  it("11. actual Razorpay webhook payload format is supported", async () => {
    const invoice = await makeInvoice(orgAId, hostelAId, residentAId, 900000, 0, "unpaid", "actual-webhook");
    const created = await api("/api/payments/create-order", {
      method: "POST",
      token: residentAToken,
      body: { invoiceId: invoice._id.toString() },
    });
    const payment = addCapturedPayment(created.data.orderId, 900000);
    const payload = capturedEvent(created.data.orderId, payment);
    const res = await api("/api/payments/razorpay-webhook", {
      method: "POST",
      rawBody: payload,
      headers: { "x-razorpay-signature": signWebhook(payload) },
    });
    assert.equal(res.status, 200);
    assert.equal(res.data.status, "captured");
    const updated = await Invoice.findById(invoice._id);
    assert.equal(updated!.paidPaise, 900000);
    assert.equal(updated!.status, "paid");
  });

  it("12. incorrect payment amounts are rejected", async () => {
    const invoice = await makeInvoice(orgAId, hostelAId, residentAId, 900000, 0, "unpaid", "wrong-amount");
    const created = await api("/api/payments/create-order", {
      method: "POST",
      token: residentAToken,
      body: { invoiceId: invoice._id.toString() },
    });
    const payment = addCapturedPayment(created.data.orderId, 800000);
    const res = await api("/api/payments/verify", {
      method: "POST",
      token: residentAToken,
      body: {
        razorpay_order_id: created.data.orderId,
        razorpay_payment_id: payment.id,
        razorpay_signature: signPayment(created.data.orderId, payment.id),
      },
    });
    assert.equal(res.status, 400);
    assert.equal(await Payment.countDocuments({ razorpayOrderId: created.data.orderId }), 0);
    assert.equal((await Invoice.findById(invoice._id))!.paidPaise, 0);
  });

  it("13. incorrect currencies are rejected", async () => {
    const invoice = await makeInvoice(orgAId, hostelAId, residentAId, 900000, 0, "unpaid", "wrong-currency");
    const created = await api("/api/payments/create-order", {
      method: "POST",
      token: residentAToken,
      body: { invoiceId: invoice._id.toString() },
    });
    const payment = addCapturedPayment(created.data.orderId, 900000);
    fake.payments.set(payment.id, { ...payment, currency: "USD" });
    const res = await api("/api/payments/verify", {
      method: "POST",
      token: residentAToken,
      body: {
        razorpay_order_id: created.data.orderId,
        razorpay_payment_id: payment.id,
        razorpay_signature: signPayment(created.data.orderId, payment.id),
      },
    });
    assert.equal(res.status, 400);
    assert.equal(await Payment.countDocuments({ razorpayOrderId: created.data.orderId }), 0);
  });

  it("14. unknown gateway order IDs are rejected", async () => {
    const orderId = `order_unknown_${Date.now()}`;
    const payment = addCapturedPayment(orderId, 900000);
    const res = await api("/api/payments/verify", {
      method: "POST",
      token: residentAToken,
      body: {
        razorpay_order_id: orderId,
        razorpay_payment_id: payment.id,
        razorpay_signature: signPayment(orderId, payment.id),
      },
    });
    assert.equal(res.status, 404);
  });

  it("15. duplicate webhook processing is prevented", async () => {
    const invoice = await makeInvoice(orgAId, hostelAId, residentAId, 900000, 0, "unpaid", "duplicate-webhook");
    const created = await api("/api/payments/create-order", {
      method: "POST",
      token: residentAToken,
      body: { invoiceId: invoice._id.toString() },
    });
    const payment = addCapturedPayment(created.data.orderId, 900000);
    const payload = capturedEvent(created.data.orderId, payment);
    const headers = { "x-razorpay-signature": signWebhook(payload) };

    const first = await api("/api/payments/razorpay-webhook", { method: "POST", rawBody: payload, headers });
    const second = await api("/api/payments/razorpay-webhook", { method: "POST", rawBody: payload, headers });
    assert.equal(first.status, 200);
    assert.equal(second.status, 200);
    assert.equal(second.data.idempotent, true);

    assert.equal(await Payment.countDocuments({ razorpayOrderId: created.data.orderId }), 1);
    const updated = await Invoice.findById(invoice._id);
    assert.equal(updated!.paidPaise, 900000);
    assert.equal(updated!.status, "paid");
  });

  it("16. concurrent callback and webhook processing cannot duplicate payments", async () => {
    const invoice = await makeInvoice(orgAId, hostelAId, residentAId, 900000, 0, "unpaid", "concurrent");
    const created = await api("/api/payments/create-order", {
      method: "POST",
      token: residentAToken,
      body: { invoiceId: invoice._id.toString() },
    });
    const payment = addCapturedPayment(created.data.orderId, 900000);
    const payload = capturedEvent(created.data.orderId, payment);
    const webhookHeaders = { "x-razorpay-signature": signWebhook(payload) };

    const [verifyRes, webhookRes] = await Promise.all([
      api("/api/payments/verify", {
        method: "POST",
        token: residentAToken,
        body: {
          razorpay_order_id: created.data.orderId,
          razorpay_payment_id: payment.id,
          razorpay_signature: signPayment(created.data.orderId, payment.id),
        },
      }),
      api("/api/payments/razorpay-webhook", { method: "POST", rawBody: payload, headers: webhookHeaders }),
    ]);

    assert.ok([200, 409].includes(verifyRes.status));
    assert.ok([200, 409].includes(webhookRes.status));
    assert.equal(await Payment.countDocuments({ razorpayOrderId: created.data.orderId }), 1);
    const updated = await Invoice.findById(invoice._id);
    assert.equal(updated!.paidPaise, 900000);
    assert.equal(updated!.status, "paid");
  });

  it("17. failed payments do not update invoice balances", async () => {
    const invoice = await makeInvoice(orgAId, hostelAId, residentAId, 900000, 0, "unpaid", "failed-payment");
    const created = await api("/api/payments/create-order", {
      method: "POST",
      token: residentAToken,
      body: { invoiceId: invoice._id.toString() },
    });
    const payment = addFailedPayment(created.data.orderId);
    const payload = JSON.stringify({
      event: "payment.failed",
      id: `evt_failed_${payment.id}`,
      payload: { payment: { entity: { ...payment, error_description: "card_declined" } } },
    });
    const res = await api("/api/payments/razorpay-webhook", {
      method: "POST",
      rawBody: payload,
      headers: { "x-razorpay-signature": signWebhook(payload) },
    });
    assert.equal(res.status, 200);
    assert.equal(res.data.status, "failed");
    assert.equal(await Payment.countDocuments({ razorpayOrderId: created.data.orderId }), 0);
    assert.equal((await Invoice.findById(invoice._id))!.paidPaise, 0);
    assert.equal((await Invoice.findById(invoice._id))!.status, "unpaid");
  });

  it("18. captured payments correctly update partial invoice balances", async () => {
    const invoice = await makeInvoice(orgAId, hostelAId, residentAId, 900000, 200000, "partial", "partial-payment");
    const created = await api("/api/payments/create-order", {
      method: "POST",
      token: residentAToken,
      body: { invoiceId: invoice._id.toString() },
    });
    assert.equal(created.status, 201);
    assert.equal(created.data.amountPaise, 700000);
    const payment = addCapturedPayment(created.data.orderId, 700000);
    const payload = capturedEvent(created.data.orderId, payment);
    const res = await api("/api/payments/razorpay-webhook", {
      method: "POST",
      rawBody: payload,
      headers: { "x-razorpay-signature": signWebhook(payload) },
    });
    assert.equal(res.status, 200);
    const updated = await Invoice.findById(invoice._id);
    assert.equal(updated!.paidPaise, 900000);
    assert.equal(updated!.status, "paid");
  });

  it("19. receipt generation occurs exactly once", async () => {
    const invoice = await makeInvoice(orgAId, hostelAId, residentAId, 900000, 0, "unpaid", "receipt-once");
    const created = await api("/api/payments/create-order", {
      method: "POST",
      token: residentAToken,
      body: { invoiceId: invoice._id.toString() },
    });
    const payment = addCapturedPayment(created.data.orderId, 900000);
    const payload = capturedEvent(created.data.orderId, payment);
    const headers = { "x-razorpay-signature": signWebhook(payload) };
    await api("/api/payments/razorpay-webhook", { method: "POST", rawBody: payload, headers });
    const second = await api("/api/payments/razorpay-webhook", { method: "POST", rawBody: payload, headers });
    assert.equal(second.status, 200);

    const payments = await Payment.find({ razorpayOrderId: created.data.orderId });
    assert.equal(payments.length, 1);
    assert.equal(payments[0].receiptNumber, second.data.receiptNumber);
  });

  it("20. residents cannot access other residents' receipts", async () => {
    const invoice = await makeInvoice(orgAId, hostelAId, residentBId, 900000, 0, "unpaid", "receipt-access");
    const created = await api("/api/payments/create-order", {
      method: "POST",
      token: residentBToken,
      body: { invoiceId: invoice._id.toString() },
    });
    const payment = addCapturedPayment(created.data.orderId, 900000);
    const payload = capturedEvent(created.data.orderId, payment);
    const webhook = await api("/api/payments/razorpay-webhook", {
      method: "POST",
      rawBody: payload,
      headers: { "x-razorpay-signature": signWebhook(payload) },
    });
    assert.equal(webhook.status, 200);

    const savedPayment = await Payment.findOne({ razorpayOrderId: created.data.orderId });
    assert.ok(savedPayment);

    const forbidden = await api(`/api/payments/${savedPayment!._id}/receipt`, { token: residentAToken });
    assert.equal(forbidden.status, 404);

    const allowed = await api(`/api/payments/${savedPayment!._id}/receipt`, { token: residentBToken });
    assert.equal(allowed.status, 200);
    assert.equal(allowed.data.receipt.receiptNumber, savedPayment!.receiptNumber);
  });

  it("21. order.paid webhook finalizes the captured payment", async () => {
    const invoice = await makeInvoice(orgAId, hostelAId, residentAId, 900000, 0, "unpaid", "order-paid");
    const created = await api("/api/payments/create-order", {
      method: "POST",
      token: residentAToken,
      body: { invoiceId: invoice._id.toString() },
    });
    const payment = addCapturedPayment(created.data.orderId, 900000);
    const payload = JSON.stringify({
      event: "order.paid",
      id: `evt_order_${payment.id}`,
      payload: {
        order: {
          entity: {
            id: created.data.orderId,
            amount: 900000,
            currency: "INR",
            status: "paid",
          },
        },
      },
    });
    const res = await api("/api/payments/razorpay-webhook", {
      method: "POST",
      rawBody: payload,
      headers: { "x-razorpay-signature": signWebhook(payload) },
    });
    assert.equal(res.status, 200);
    assert.equal(res.data.status, "captured");
    const updated = await Invoice.findById(invoice._id);
    assert.equal(updated!.paidPaise, 900000);
    assert.equal(updated!.status, "paid");
  });
});