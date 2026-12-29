import dotenv from "dotenv";
dotenv.config();

// Process REDIS_URL from .env: strip "redis-cli -u " prefix
let redisUrl = process.env.REDIS_URL || "";
if (redisUrl) {
  redisUrl = redisUrl.replace(/^redis-cli\s+-u\s+/i, "");
}

import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "http";
import { hash } from "bcryptjs";
import mongoose, { Types } from "mongoose";
import { createApp } from "../src/app";
import { Plan, Organisation, Hostel, User } from "../src/models";
import { signToken } from "../src/middleware/auth";
import { connectRedis, disconnectRedis, isRedisReady } from "../src/config/redis";
import Redis from "ioredis";

let server: http.Server;
let baseUrl = "";
let redisClient: Redis | null = null;

let orgAId = "";
let orgBId = "";
let hostelAId = "";
let hostelBId = "";
let ownerAId = "";
let ownerAToken = "";
let accountantToken = "";
let wardenToken = "";
let guardToken = "";
let residentToken = "";

async function api(
  path: string,
  options: { method?: string; token?: string; body?: unknown } = {}
) {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...(options.headers || {}),
  };
  if (options.token) headers.Authorization = `Bearer ${options.token}`;
  const res = await fetch(`${baseUrl}${path}`, {
    method: options.method || "GET",
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
}

describe("Phase 1F – Role Dashboards, RBAC and Session Switching", () => {
  before(async () => {
    process.env.NODE_ENV = "test";
    process.env.MONGODB_URI = "mongodb://127.0.0.1:27017/hostel_saas_phase1f_test";
    process.env.JWT_SECRET = "isolated-phase1f-test-jwt-secret";
    process.env.REDIS_URL = redisUrl;
    process.env.OTP_HMAC_SECRET = "test-only-otp-hmac-secret-32chars-min";
    process.env.OTP_EXPIRY_SECONDS = "300";
    process.env.OTP_MAX_ATTEMPTS = "5";
    process.env.OTP_RESEND_COOLDOWN_SECONDS = "60";
    process.env.SMS_PROVIDER = "mock";
    process.env.MSG91_AUTH_KEY = "";
    process.env.MSG91_TEMPLATE_ID = "";
    process.env.MSG91_SENDER_ID = "";

    await mongoose.connect(process.env.MONGODB_URI!);
    await mongoose.connection.dropDatabase();

    redisClient = new Redis(redisUrl);
    await connectRedis();
    if (!isRedisReady()) {
      throw new Error("Redis is not ready for tests");
    }

    const passwordHash = await hash("Demo@123", 4);

    const plan = await Plan.create({
      code: "trial",
      name: "Trial",
      priceMonthlyPaise: 0,
      bedLimit: 50,
      hostelLimit: 2,
      features: ["All"],
    });

    const orgA = await Organisation.create({
      name: "Org A Phase1F",
      slug: "org-a-phase1f-test",
      planId: plan._id,
      subscriptionStatus: "trial",
      renewsAt: new Date(Date.now() + 14 * 86400000),
      contactPhone: "9100000001",
    });
    const orgB = await Organisation.create({
      name: "Org B Phase1F",
      slug: "org-b-phase1f-test",
      planId: plan._id,
      subscriptionStatus: "active",
      renewsAt: new Date(Date.now() + 30 * 86400000),
      contactPhone: "9200000001",
    });
    orgAId = orgA._id.toString();
    orgBId = orgB._id.toString();

    const hostelA = await Hostel.create({
      orgId: orgA._id,
      name: "Hostel A",
      code: "HA",
      address: "Addr A",
      city: "Pune",
    });
    const hostelB = await Hostel.create({
      orgId: orgB._id,
      name: "Hostel B",
      code: "HB",
      address: "Addr B",
      city: "Mumbai",
    });
    hostelAId = hostelA._id.toString();
    hostelBId = hostelB._id.toString();

    const ownerA = await User.create({
      orgId: orgA._id,
      name: "Owner A",
      phone: "9100000001",
      passwordHash,
      role: "owner",
      hostelIds: [hostelA._id],
      active: true,
      tokenVersion: 0,
    });
    ownerAId = ownerA._id.toString();
    ownerAToken = signToken({
      userId: ownerA._id.toString(),
      orgId: orgA._id.toString(),
      role: "owner",
      name: ownerA.name,
      phone: ownerA.phone,
      hostelIds: [hostelA._id.toString()],
      tokenVersion: 0,
    });

    const accountant = await User.create({
      orgId: orgA._id,
      name: "Accountant A",
      phone: "9100000002",
      passwordHash,
      role: "accountant",
      hostelIds: [hostelA._id],
      active: true,
      tokenVersion: 0,
    });
    accountantToken = signToken({
      userId: accountant._id.toString(),
      orgId: orgA._id.toString(),
      role: "accountant",
      name: accountant.name,
      phone: accountant.phone,
      hostelIds: [hostelA._id.toString()],
      tokenVersion: 0,
    });

    const warden = await User.create({
      orgId: orgA._id,
      name: "Warden A",
      phone: "9100000003",
      passwordHash,
      role: "warden",
      hostelIds: [hostelA._id],
      active: true,
      tokenVersion: 0,
    });
    wardenToken = signToken({
      userId: warden._id.toString(),
      orgId: orgA._id.toString(),
      role: "warden",
      name: warden.name,
      phone: warden.phone,
      hostelIds: [hostelA._id.toString()],
      tokenVersion: 0,
    });

    const guard = await User.create({
      orgId: orgA._id,
      name: "Guard A",
      phone: "9100000004",
      passwordHash,
      role: "guard",
      hostelIds: [hostelA._id],
      active: true,
      tokenVersion: 0,
    });
    guardToken = signToken({
      userId: guard._id.toString(),
      orgId: orgA._id.toString(),
      role: "guard",
      name: guard.name,
      phone: guard.phone,
      hostelIds: [hostelA._id.toString()],
      tokenVersion: 0,
    });

    const resident = await User.create({
      orgId: orgA._id,
      name: "Resident A",
      phone: "9100000005",
      passwordHash,
      role: "resident",
      hostelIds: [hostelA._id],
      active: true,
      tokenVersion: 0,
    });
    residentToken = signToken({
      userId: resident._id.toString(),
      orgId: orgA._id.toString(),
      role: "resident",
      name: resident.name,
      phone: resident.phone,
      hostelIds: [hostelA._id.toString()],
      tokenVersion: 0,
    });

    const app = createApp();
    server = app.listen(0, "127.0.0.1");
    await new Promise<void>((resolve) => server.once("listening", resolve));
    const addr = server.address() as { port: number };
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  after(async () => {
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
    await disconnectRedis();
    if (redisClient) {
      await redisClient.quit().catch(() => {});
    }
    await mongoose.disconnect();
  });

  it("1. /api/dashboard is available to owner, accountant and warden", async () => {
    for (const [label, token] of [
      ["owner", ownerAToken],
      ["accountant", accountantToken],
      ["warden", wardenToken],
    ] as const) {
      const res = await api("/api/dashboard", { token });
      assert.equal(res.status, 200, `${label} dashboard failed: ${JSON.stringify(res.data)}`);
      assert.ok(res.data.occupancy, `${label} dashboard missing occupancy`);
      assert.ok(res.data.finance, `${label} dashboard missing finance`);
    }
  });

  it("2. /api/dashboard is denied for guard, resident and super_admin", async () => {
    const superAdmin = await User.create({
      orgId: new Types.ObjectId(orgAId),
      name: "Platform Super Admin",
      phone: "9999999999",
      role: "super_admin",
      hostelIds: [],
      active: true,
      tokenVersion: 0,
    });
    const superAdminToken = signToken({
      userId: superAdmin._id.toString(),
      orgId: undefined,
      role: "super_admin",
      name: superAdmin.name,
      phone: superAdmin.phone,
      hostelIds: [],
      tokenVersion: 0,
    });

    for (const [label, token] of [
      ["guard", guardToken],
      ["resident", residentToken],
      ["super_admin", superAdminToken],
    ] as const) {
      const res = await api("/api/dashboard", { token });
      assert.equal(res.status, 403, `${label} should not access /api/dashboard, got ${res.status}`);
    }
  });

  it("3. scoped staff cannot request another hostel or organisation on /api/dashboard", async () => {
    const res = await api(`/api/dashboard?hostelId=${hostelBId}`, { token: accountantToken });
    assert.equal(res.status, 403, `Accountant cross-hostel access should be 403, got ${res.status}`);

    const ownerOtherOrg = await User.create({
      orgId: new Types.ObjectId(orgBId),
      name: "Owner B",
      phone: "9200000001",
      role: "owner",
      hostelIds: [new Types.ObjectId(hostelBId)],
      active: true,
      tokenVersion: 0,
    });
    const ownerBToken = signToken({
      userId: ownerOtherOrg._id.toString(),
      orgId: orgBId,
      role: "owner",
      name: ownerOtherOrg.name,
      phone: ownerOtherOrg.phone,
      hostelIds: [hostelBId],
      tokenVersion: 0,
    });
    const resB = await api("/api/dashboard", { token: ownerBToken });
    assert.equal(resB.status, 200, "Owner B should access their own org dashboard");
  });

  it("4. accountant cannot manage staff; warden cannot manage staff", async () => {
    const accountantRes = await api(`/api/staff/${ownerAId}`, {
      method: "PATCH",
      token: accountantToken,
      body: { role: "guard" },
    });
    assert.equal(accountantRes.status, 403, `Accountant staff update should be 403, got ${accountantRes.status}`);

    const wardenRes = await api(`/api/staff/${ownerAId}`, {
      method: "PATCH",
      token: wardenToken,
      body: { role: "guard" },
    });
    assert.equal(wardenRes.status, 403, `Warden staff update should be 403, got ${wardenRes.status}`);
  });

  it("5. guard cannot record payments or generate invoices", async () => {
    const paymentRes = await api("/api/payments", {
      method: "POST",
      token: guardToken,
      body: { residentId: hostelAId, amountRupees: 1, mode: "cash" },
    });
    assert.equal(paymentRes.status, 403, `Guard payment recording should be 403, got ${paymentRes.status}`);

    const invoiceRes = await api("/api/invoices/generate", {
      method: "POST",
      token: guardToken,
      body: { hostelId: hostelAId, period: "2026-12", preview: true },
    });
    assert.equal(invoiceRes.status, 403, `Guard invoice generation should be 403, got ${invoiceRes.status}`);
  });

  it("6. account switching invalidates the old session and returns the new identity", async () => {
    const loginOwner = await api("/api/auth/login", {
      method: "POST",
      body: { phone: "9100000001", password: "Demo@123" },
    });
    assert.equal(loginOwner.status, 200, `Owner login failed: ${JSON.stringify(loginOwner.data)}`);
    const loginToken: string = loginOwner.data.token;
    assert.equal(loginOwner.data.user.role, "owner");
    assert.notEqual(loginToken, accountantToken);

    const meBefore = await api("/api/auth/me", { token: loginToken });
    assert.equal(meBefore.status, 200);
    assert.equal(meBefore.data.user.role, "owner");

    const logout = await api("/api/auth/logout", { method: "POST", token: loginToken });
    assert.equal(logout.status, 200, `Logout failed: ${JSON.stringify(logout.data)}`);

    const meAfterLogout = await api("/api/auth/me", { token: loginToken });
    assert.equal(meAfterLogout.status, 401, "Old token should be invalid after logout");

    const loginAccountant = await api("/api/auth/login", {
      method: "POST",
      body: { phone: "9100000002", password: "Demo@123" },
    });
    assert.equal(loginAccountant.status, 200, `Accountant login failed: ${JSON.stringify(loginAccountant.data)}`);
    const accountantLoginToken: string = loginAccountant.data.token;
    assert.equal(loginAccountant.data.user.role, "accountant");
    assert.equal(loginAccountant.data.user.hostelIds.length, 1);
    assert.notEqual(accountantLoginToken, loginToken, "Account switching must issue a new token");

    const meAccountant = await api("/api/auth/me", { token: accountantLoginToken });
    assert.equal(meAccountant.status, 200);
    assert.equal(meAccountant.data.user.role, "accountant");
    assert.deepEqual(
      meAccountant.data.user.hostelIds.map(String),
      [hostelAId]
    );

    const dash = await api("/api/dashboard", { token: accountantLoginToken });
    assert.equal(dash.status, 200, "Accountant should access the finance dashboard after switching");
  });
});