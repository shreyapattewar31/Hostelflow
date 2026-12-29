import { describe, it, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import crypto from "crypto";
import http from "http";
import mongoose from "mongoose";

// Configure isolated test environment BEFORE importing app/env
process.env.NODE_ENV = "test";
process.env.ENABLE_DEMO_AUTH = "false";
process.env.MONGODB_URI = "mongodb://127.0.0.1:27017/hostel_saas_phase1a_test";
process.env.JWT_SECRET = "isolated-phase1a-test-jwt-secret";
process.env.RAZORPAY_WEBHOOK_SECRET = "isolated-phase1a-webhook-secret";

import Redis from "ioredis";
import { createApp } from "../src/app";
import { Plan, Organisation, Hostel, User, Resident, Room, Bed, Invoice, PaymentOrder } from "../src/models";
import { signToken } from "../src/middleware/auth";
import {
  getOtpService,
  resetOtpStateForTests,
} from "../src/services/otpService";
import { captureSmsDeliveryForTests } from "../src/services/smsProvider";
import { connectRedis, disconnectRedis } from "../src/config/redis";
import { generateResidentQrCode } from "../src/utils/helpers";

let server: http.Server;
let baseUrl = "";
let redisSecClient: Redis | null = null;
let capturedOtp = "";

let orgAId = "";
let orgBId = "";
let hostelA1Id = "";
let hostelA2Id = "";
let hostelB1Id = "";
let ownerAToken = "";
let wardenNoHostelsToken = "";
let wardenA1OnlyToken = "";
let residentA1Token = "";
let residentA1Id = "";
let residentA2Id = "";
let invoiceA1Id = "";

async function api(
  path: string,
  options: { method?: string; token?: string; body?: unknown; rawBody?: string; headers?: Record<string, string> } = {}
) {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...(options.headers || {}),
  };
  if (options.token) headers.Authorization = `Bearer ${options.token}`;
  const res = await fetch(`${baseUrl}${path}`, {
    method: options.method || "GET",
    headers,
    body: options.rawBody !== undefined ? options.rawBody : options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
}

describe("Phase 1A Security & Multi-Tenant Integration Suite", () => {
  before(async () => {
    await mongoose.connect(process.env.MONGODB_URI!);
    await mongoose.connection.dropDatabase();

    captureSmsDeliveryForTests((_phone, otp, _purpose) => {
      capturedOtp = otp;
    });

    const plan = await Plan.create({
      code: "growth",
      name: "Growth",
      priceMonthlyPaise: 149900,
      bedLimit: 200,
      hostelLimit: 5,
      features: ["All"],
    });

    const orgA = await Organisation.create({
      name: "Org A Hostels",
      slug: "org-a-test",
      planId: plan._id,
      subscriptionStatus: "active",
      renewsAt: new Date(Date.now() + 30 * 86400000),
      contactPhone: "9100000001",
    });
    const orgB = await Organisation.create({
      name: "Org B Hostels",
      slug: "org-b-test",
      planId: plan._id,
      subscriptionStatus: "active",
      renewsAt: new Date(Date.now() + 30 * 86400000),
      contactPhone: "9200000001",
    });
    orgAId = orgA._id.toString();
    orgBId = orgB._id.toString();

    const hostelA1 = await Hostel.create({
      orgId: orgA._id,
      name: "Hostel A1",
      code: "HA1",
      address: "Addr A1",
      city: "Pune",
    });
    const hostelA2 = await Hostel.create({
      orgId: orgA._id,
      name: "Hostel A2",
      code: "HA2",
      address: "Addr A2",
      city: "Pune",
    });
    const hostelB1 = await Hostel.create({
      orgId: orgB._id,
      name: "Hostel B1",
      code: "HB1",
      address: "Addr B1",
      city: "Mumbai",
    });
    hostelA1Id = hostelA1._id.toString();
    hostelA2Id = hostelA2._id.toString();
    hostelB1Id = hostelB1._id.toString();

    const roomA1 = await Room.create({
      orgId: orgA._id,
      hostelId: hostelA1._id,
      floor: 1,
      number: "101",
      sharing: 2,
      baseRentPaise: 900000,
    });
    const bedA1 = await Bed.create({ orgId: orgA._id, hostelId: hostelA1._id, roomId: roomA1._id, label: "A", status: "occupied" });
    const bedA2 = await Bed.create({ orgId: orgA._id, hostelId: hostelA1._id, roomId: roomA1._id, label: "B", status: "occupied" });

    const resA1 = await Resident.create({
      orgId: orgA._id,
      hostelId: hostelA1._id,
      name: "Resident One",
      phone: "9100000011",
      dob: new Date("2001-01-01"),
      guardian: { name: "G1", phone: "9100000091", relation: "Parent" },
      emergencyContact: { name: "G1", phone: "9100000091" },
      qrCode: generateResidentQrCode("TA1"),
      status: "active",
      currentBedId: bedA1._id,
      currentRoomId: roomA1._id,
    });
    const resA2 = await Resident.create({
      orgId: orgA._id,
      hostelId: hostelA1._id,
      name: "Resident Two",
      phone: "9100000012",
      dob: new Date("2001-01-01"),
      guardian: { name: "G2", phone: "9100000092", relation: "Parent" },
      emergencyContact: { name: "G2", phone: "9100000092" },
      qrCode: generateResidentQrCode("TA2"),
      status: "active",
      currentBedId: bedA2._id,
      currentRoomId: roomA1._id,
    });
    residentA1Id = resA1._id.toString();
    residentA2Id = resA2._id.toString();

    const invoiceA1 = await Invoice.create({
      orgId: orgA._id,
      hostelId: hostelA1._id,
      residentId: resA1._id,
      invoiceNumber: "INV-TEST-001",
      period: "2026-12",
      type: "monthly",
      lines: [{ label: "Rent", category: "rent", amountPaise: 900000 }],
      totalPaise: 900000,
      paidPaise: 0,
      dueAt: new Date(),
      status: "unpaid",
    });
    invoiceA1Id = invoiceA1._id.toString();

    const ownerA = await User.create({
      orgId: orgA._id,
      name: "Owner A",
      phone: "9100000001",
      role: "owner",
      hostelIds: [hostelA1._id, hostelA2._id],
    });
    const wardenEmpty = await User.create({
      orgId: orgA._id,
      name: "Warden Empty",
      phone: "9100000002",
      role: "warden",
      hostelIds: [],
    });
    const wardenA1 = await User.create({
      orgId: orgA._id,
      name: "Warden A1",
      phone: "9100000003",
      role: "warden",
      hostelIds: [hostelA1._id],
    });
    const residentUser = await User.create({
      orgId: orgA._id,
      name: "Resident One",
      phone: "9100000011",
      role: "resident",
      hostelIds: [hostelA1._id],
      residentId: resA1._id,
    });

    ownerAToken = signToken({ userId: ownerA._id.toString(), orgId: orgAId, role: "owner", name: "Owner A", phone: ownerA.phone, hostelIds: [hostelA1Id, hostelA2Id] });
    wardenNoHostelsToken = signToken({ userId: wardenEmpty._id.toString(), orgId: orgAId, role: "warden", name: "Warden Empty", phone: wardenEmpty.phone, hostelIds: [] });
    wardenA1OnlyToken = signToken({ userId: wardenA1._id.toString(), orgId: orgAId, role: "warden", name: "Warden A1", phone: wardenA1.phone, hostelIds: [hostelA1Id] });
    residentA1Token = signToken({ userId: residentUser._id.toString(), orgId: orgAId, role: "resident", name: "Resident One", phone: residentUser.phone, hostelIds: [hostelA1Id], residentId: residentA1Id });

    const app = createApp();
    await connectRedis();
    redisSecClient = new Redis(process.env.REDIS_URL!);
    server = app.listen(0);
    const addr = server.address() as { port: number };
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  after(async () => {
    if (redisSecClient) await redisSecClient.quit();
    await disconnectRedis();
    if (server) server.close();
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  });

  beforeEach(async () => {
    capturedOtp = "";
    await resetOtpStateForTests();
  });

  it("1 & 3. rejects OTP verification without an active challenge and rejects hardcoded 123456", async () => {
    const res = await api("/api/auth/verify-otp", {
      method: "POST",
      body: { phone: "9100000001", otp: "123456", purpose: "login" },
    });
    assert.equal(res.status, 401);
    assert.equal(res.data.code, "CHALLENGE_NOT_FOUND");
  });

  it("2. rejects invalid OTP when a valid challenge exists", async () => {
    const reqRes = await api("/api/auth/request-otp", {
      method: "POST",
      body: { phone: "9100000001", purpose: "login" },
    });
    assert.equal(reqRes.status, 200);
    assert.equal(capturedOtp.length, 6);
    const wrongOtp = capturedOtp === "000000" ? "111111" : "000000";
    const verRes = await api("/api/auth/verify-otp", {
      method: "POST",
      body: { phone: "9100000001", otp: wrongOtp, purpose: "login" },
    });
    assert.equal(verRes.status, 401);
    assert.equal(verRes.data.code, "INVALID_OTP");
  });

  it("2b. rejects expired OTP challenge", async () => {
    const phone = "9100000001";
    const key = `hms:otp:challenge:login:${phone}`;
    // Set TTL long enough that key still exists, but expiresAt is in the past
    await redisSecClient!.set(
      key,
      JSON.stringify({
        hashHex: "fake",
        phone,
        purpose: "login",
        expiresAt: Date.now() - 1000,
        attempts: 0,
        maxAttempts: 5,
        used: false,
      }),
      "EX",
      300
    );
    const res = await api("/api/auth/verify-otp", {
      method: "POST",
      body: { phone, otp: "000000", purpose: "login" },
    });
    assert.equal(res.status, 401);
    assert.equal(res.data.code, "CHALLENGE_EXPIRED");
  });

  it("4. prevents OTP reuse after successful verification", async () => {
    await api("/api/auth/request-otp", {
      method: "POST",
      body: { phone: "9100000001", purpose: "login" },
    });
    const first = await api("/api/auth/verify-otp", {
      method: "POST",
      body: { phone: "9100000001", otp: capturedOtp, purpose: "login" },
    });
    assert.equal(first.status, 200);
    assert.ok(first.data.token);

    const replay = await api("/api/auth/verify-otp", {
      method: "POST",
      body: { phone: "9100000001", otp: capturedOtp, purpose: "login" },
    });
    assert.equal(replay.status, 401);
    assert.equal(replay.data.code, "CHALLENGE_NOT_FOUND");
  });

  it("17. enforces OTP verification attempt limit", async () => {
    await api("/api/auth/request-otp", {
      method: "POST",
      body: { phone: "9100000001", purpose: "login" },
    });
    const wrongOtp = capturedOtp === "999999" ? "888888" : "999999";
    let lastStatus = 0;
    for (let i = 0; i < 5; i++) {
      const r = await api("/api/auth/verify-otp", {
        method: "POST",
        body: { phone: "9100000001", otp: wrongOtp, purpose: "login" },
      });
      lastStatus = r.status;
    }
    assert.equal(lastStatus, 429);
  });

  it("5. rejects unauthenticated requests to protected endpoints", async () => {
    const res = await api("/api/hostels");
    assert.equal(res.status, 401);
  });

  it("6. prevents Org A from reading or modifying Org B hostel data", async () => {
    const patchRes = await api(`/api/hostels/${hostelB1Id}`, {
      method: "PATCH",
      token: ownerAToken,
      body: { name: "Hacked" },
    });
    assert.equal(patchRes.status, 404);
  });

  it("7. denies hostel-scoped resources when staff has empty hostelIds", async () => {
    const res = await api("/api/hostels", { token: wardenNoHostelsToken });
    assert.equal(res.status, 403);
  });

  it("8. denies staff access to unassigned hostel within same org", async () => {
    const res = await api(`/api/bed-map?hostelId=${hostelA2Id}`, { token: wardenA1OnlyToken });
    assert.equal(res.status, 403);
  });

  it("9. rejects staff creation with hostelIds from another organisation", async () => {
    const res = await api("/api/staff", {
      method: "POST",
      token: ownerAToken,
      body: {
        name: "Cross Org Staff",
        phone: "9100000077",
        role: "warden",
        hostelIds: [hostelB1Id],
      },
    });
    assert.equal(res.status, 403);
  });

  it("10. rejects protected fields (orgId, deleted) on PATCH /api/hostels/:id", async () => {
    const res = await api(`/api/hostels/${hostelA1Id}`, {
      method: "PATCH",
      token: ownerAToken,
      body: { orgId: orgBId, deleted: true },
    });
    assert.equal(res.status, 400);
  });

  it("11. rejects cross-organisation bulk room creation", async () => {
    const res = await api("/api/rooms/bulk", {
      method: "POST",
      token: ownerAToken,
      body: {
        hostelId: hostelB1Id,
        rooms: [{ floor: 1, number: "X1", sharing: 2, baseRentRupees: 8000 }],
      },
    });
    assert.equal(res.status, 404);
  });

  it("12. blocks resident from submitting move-out notice for another resident", async () => {
    const res = await api(`/api/residents/${residentA2Id}/notice`, {
      method: "POST",
      token: residentA1Token,
      body: { intendedMoveOutAt: new Date(Date.now() + 30 * 86400000).toISOString() },
    });
    assert.equal(res.status, 403);
  });

  it("13. blocks resident from manually recording payment / marking invoice paid", async () => {
    const res = await api("/api/payments", {
      method: "POST",
      token: residentA1Token,
      body: { residentId: residentA1Id, amountRupees: 9000, mode: "cash" },
    });
    assert.equal(res.status, 403);
  });

  it("14. rejects unsigned Razorpay webhook", async () => {
    const payload = JSON.stringify({
      event: "payment.captured",
      id: "evt_unsigned_14",
      payload: {
        payment: {
          entity: {
            id: "pay_unsigned_14",
            order_id: "order_unsigned_14",
            amount: 900000,
            currency: "INR",
            status: "captured",
            method: "upi",
          },
        },
      },
    });
    const res = await api("/api/payments/razorpay-webhook", {
      method: "POST",
      rawBody: payload,
    });
    assert.equal(res.status, 401);
  });

  it("15. rejects Razorpay webhook with invalid signature and accepts valid raw-body signature", async () => {
    await PaymentOrder.create({
      orgId: orgAId,
      hostelId: hostelA1Id,
      residentId: residentA1Id,
      invoiceId: invoiceA1Id,
      razorpayOrderId: "order_test_15",
      amountPaise: 900000,
      currency: "INR",
      status: "created",
      active: true,
    });

    const payload = JSON.stringify({
      event: "payment.captured",
      id: "evt_15",
      payload: {
        payment: {
          entity: {
            id: "pay_test_15",
            order_id: "order_test_15",
            amount: 900000,
            currency: "INR",
            status: "captured",
            method: "upi",
          },
        },
      },
    });
    const bad = await api("/api/payments/razorpay-webhook", {
      method: "POST",
      rawBody: payload,
      headers: { "x-razorpay-signature": "invalid-signature" },
    });
    assert.equal(bad.status, 401);

    const validSig = crypto
      .createHmac("sha256", process.env.RAZORPAY_WEBHOOK_SECRET!)
      .update(payload)
      .digest("hex");
    const good = await api("/api/payments/razorpay-webhook", {
      method: "POST",
      rawBody: payload,
      headers: { "x-razorpay-signature": validSig },
    });
    assert.equal(good.status, 200);
    assert.equal(good.data.status, "captured");
  });

  it("16. disables demo-accounts endpoint when ENABLE_DEMO_AUTH is false", async () => {
    const res = await api("/api/auth/demo-accounts");
    assert.equal(res.status, 404);
  });
});
