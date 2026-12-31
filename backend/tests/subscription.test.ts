import assert from "node:assert/strict";
import crypto from "node:crypto";
import { describe, it, before, after, beforeEach } from "node:test";
import mongoose from "mongoose";
import bcrypt from "bcryptjs";
import type { Server } from "node:http";
import { createApp } from "../src/app";
import { Hostel, Organisation, Payment, PaymentOrder, Plan, SubscriptionOrder, User } from "../src/models";
import { signToken } from "../src/middleware/auth";
import { setRazorpayClientForTests } from "../src/utils/razorpay";
import { env } from "../src/config/env";

let server: Server;
let baseUrl: string;

let trialPlanId: mongoose.Types.ObjectId;
let growthPlanId: mongoose.Types.ObjectId;
let enterprisePlanId: mongoose.Types.ObjectId;
let orgAId: mongoose.Types.ObjectId;
let orgBId: mongoose.Types.ObjectId;
let ownerAToken: string;
let ownerBToken: string;
let wardenAToken: string;

async function req(method: string, path: string, token: string, body?: unknown) {
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = (await res.json().catch(() => ({}))) as Record<string, any>;
  return { status: res.status, data };
}

function signRazorpay(orderId: string, paymentId: string): string {
  return crypto
    .createHmac("sha256", env.razorpayKeySecret)
    .update(`${orderId}|${paymentId}`)
    .digest("hex");
}

describe("Owner Subscription Management & Plan Upgrade", () => {
  before(async () => {
    process.env.NODE_ENV = "test";
    const uri = "mongodb://127.0.0.1:27017/hostel_saas_subscription_test";
    if (mongoose.connection.readyState !== 0) {
      await mongoose.disconnect();
    }
    await mongoose.connect(uri);

    const app = createApp();
    await new Promise<void>((resolve) => {
      server = app.listen(0, () => {
        const addr = server.address() as { port: number };
        baseUrl = `http://127.0.0.1:${addr.port}/api`;
        resolve();
      });
    });
  });

  after(async () => {
    setRazorpayClientForTests(null);
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await mongoose.connection.dropDatabase().catch(() => undefined);
    await mongoose.disconnect();
  });

  beforeEach(async () => {
    setRazorpayClientForTests(null);
    await Promise.all([
      Plan.deleteMany({}),
      Organisation.deleteMany({}),
      Hostel.deleteMany({}),
      User.deleteMany({}),
      SubscriptionOrder.deleteMany({}),
      PaymentOrder.deleteMany({}),
      Payment.deleteMany({}),
    ]);

    const plans = await Plan.insertMany([
      { code: "trial", name: "Trial", priceMonthlyPaise: 0, bedLimit: 50, hostelLimit: 1, features: ["Trial"] },
      { code: "starter", name: "Starter", priceMonthlyPaise: 49900, bedLimit: 50, hostelLimit: 1, features: ["Starter"] },
      { code: "growth", name: "Growth", priceMonthlyPaise: 149900, bedLimit: 200, hostelLimit: 3, features: ["Growth"] },
      { code: "business", name: "Business", priceMonthlyPaise: 399900, bedLimit: 750, hostelLimit: -1, features: ["Business"] },
      { code: "enterprise", name: "Enterprise", priceMonthlyPaise: 0, isCustomPricing: true, bedLimit: -1, hostelLimit: -1, features: ["Enterprise"] },
    ]);
    trialPlanId = plans[0]._id;
    growthPlanId = plans[2]._id;
    enterprisePlanId = plans[4]._id;

    const renewsAt = new Date(Date.now() + 14 * 86400000);
    const orgA = await Organisation.create({
      name: "Org A",
      slug: "org-a",
      planId: trialPlanId,
      subscriptionStatus: "trial",
      renewsAt,
      contactPhone: "9800000001",
    });
    const orgB = await Organisation.create({
      name: "Org B",
      slug: "org-b",
      planId: trialPlanId,
      subscriptionStatus: "trial",
      renewsAt,
      contactPhone: "9800000002",
    });
    orgAId = orgA._id;
    orgBId = orgB._id;

    const hA = await Hostel.create({
      orgId: orgAId,
      name: "Hostel A1",
      code: "HA1",
      address: "Addr",
      city: "Pune",
      type: "girls",
    });

    const hash = await bcrypt.hash("Demo@123", 10);
    const ownerA = await User.create({
      orgId: orgAId,
      name: "Owner A",
      phone: "9800000001",
      passwordHash: hash,
      role: "owner",
      hostelIds: [hA._id],
    });
    const ownerB = await User.create({
      orgId: orgBId,
      name: "Owner B",
      phone: "9800000002",
      passwordHash: hash,
      role: "owner",
      hostelIds: [],
    });
    const wardenA = await User.create({
      orgId: orgAId,
      name: "Warden A",
      phone: "9800000003",
      passwordHash: hash,
      role: "warden",
      hostelIds: [hA._id],
    });

    ownerAToken = signToken({ userId: ownerA._id.toString(), orgId: orgAId.toString(), role: "owner", name: "Owner A", phone: ownerA.phone, hostelIds: [hA._id.toString()], tokenVersion: 0 });
    ownerBToken = signToken({ userId: ownerB._id.toString(), orgId: orgBId.toString(), role: "owner", name: "Owner B", phone: ownerB.phone, hostelIds: [], tokenVersion: 0 });
    wardenAToken = signToken({ userId: wardenA._id.toString(), orgId: orgAId.toString(), role: "warden", name: "Warden A", phone: wardenA.phone, hostelIds: [hA._id.toString()], tokenVersion: 0 });
  });

  it("1. blocks non-owner roles from subscription endpoints", async () => {
    const r1 = await req("GET", "/subscription", wardenAToken);
    const r2 = await req("POST", "/subscription/create-order", wardenAToken, { planCode: "growth" });
    assert.equal(r1.status, 403);
    assert.equal(r2.status, 403);
  });

  it("2. returns current plan, usage, expiry, and sorted plans to owner", async () => {
    const res = await req("GET", "/subscription", ownerAToken);
    assert.equal(res.status, 200);
    assert.equal(res.data.organisation.planId.code, "trial");
    assert.equal(res.data.usage.hostelsCount, 1);
    assert.equal(res.data.usage.hostelLimit, 1);
    assert.equal(res.data.usage.atHostelLimit, true);
    assert.equal(res.data.plans.length, 5);
    assert.equal(res.data.plans[2].code, "growth");
  });

  it("3. rejects trial and enterprise custom-pricing order creation", async () => {
    const t = await req("POST", "/subscription/create-order", ownerAToken, { planCode: "trial" });
    const e = await req("POST", "/subscription/create-order", ownerAToken, { planCode: "enterprise" });
    assert.equal(t.status, 400);
    assert.equal(e.status, 400);
    assert.equal(e.data.code, "CUSTOM_PRICING_PLAN");
  });

  it("4. verifies payment signature, upgrades org, unlocks second hostel, and isolates rent ledger & tenants", async () => {
    const orderId = "order_sub_test_001";
    const paymentId = "pay_sub_test_001";

    setRazorpayClientForTests({
      orders: {
        create: async (params) => ({
          id: orderId,
          amount: Number(params.amount),
          currency: "INR",
          status: "created",
        }),
        fetch: async () => ({ id: orderId, amount: 149900, currency: "INR", status: "created" }),
        fetchPayments: async () => ({ items: [] }),
      },
      payments: {
        fetch: async () => ({
          id: paymentId,
          order_id: orderId,
          amount: 149900,
          currency: "INR",
          status: "captured",
          method: "upi",
        }),
        capture: async () => ({
          id: paymentId,
          order_id: orderId,
          amount: 149900,
          currency: "INR",
          status: "captured",
          method: "upi",
        }),
      },
    });

    // Before upgrade: second hostel is blocked
    const hBlocked = await req("POST", "/hostels", ownerAToken, {
      name: "Hostel A2",
      code: "HA2",
      address: "Addr 2",
      city: "Pune",
      type: "girls",
    });
    assert.equal(hBlocked.status, 403);

    // Create Growth order
    const created = await req("POST", "/subscription/create-order", ownerAToken, { planCode: "growth" });
    assert.equal(created.status, 201);
    assert.equal(created.data.amountPaise, 149900);

    // Invalid signature is rejected & does NOT upgrade
    const badVerify = await req("POST", "/subscription/verify", ownerAToken, {
      razorpay_order_id: orderId,
      razorpay_payment_id: paymentId,
      razorpay_signature: "0".repeat(64),
    });
    assert.equal(badVerify.status, 400);

    // Tenant isolation: Org B cannot verify Org A's order
    const validSig = signRazorpay(orderId, paymentId);
    const crossTenant = await req("POST", "/subscription/verify", ownerBToken, {
      razorpay_order_id: orderId,
      razorpay_payment_id: paymentId,
      razorpay_signature: validSig,
    });
    assert.equal(crossTenant.status, 404);

    // Valid verify upgrades Org A
    const verified = await req("POST", "/subscription/verify", ownerAToken, {
      razorpay_order_id: orderId,
      razorpay_payment_id: paymentId,
      razorpay_signature: validSig,
    });
    assert.equal(verified.status, 200);
    assert.equal(verified.data.organisation.planId.code, "growth");
    assert.equal(verified.data.organisation.subscriptionStatus, "active");

    // Replay is idempotent
    const replay = await req("POST", "/subscription/verify", ownerAToken, {
      razorpay_order_id: orderId,
      razorpay_payment_id: paymentId,
      razorpay_signature: validSig,
    });
    assert.equal(replay.status, 200);
    assert.equal(replay.data.idempotent, true);

    // After upgrade: second hostel succeeds!
    const hOk = await req("POST", "/hostels", ownerAToken, {
      name: "Hostel A2",
      code: "HA2",
      address: "Addr 2",
      city: "Pune",
      type: "girls",
    });
    assert.equal(hOk.status, 201);

    // Strictly separate from resident rent payment collections
    assert.equal(await SubscriptionOrder.countDocuments({ orgId: orgAId, status: "captured" }), 1);
    assert.equal(await PaymentOrder.countDocuments(), 0);
    assert.equal(await Payment.countDocuments(), 0);
    assert.equal(String((await Organisation.findById(orgAId))?.planId), String(growthPlanId));
    assert.ok(enterprisePlanId);
  });
});
