import assert from "node:assert/strict";
import { describe, it, before, after, beforeEach } from "node:test";
import mongoose from "mongoose";
import bcrypt from "bcryptjs";
import type { Server } from "node:http";
import { createApp } from "../src/app";
import { Hostel, MealOptOut, Organisation, Plan, Resident, User } from "../src/models";
import { signToken } from "../src/middleware/auth";

let server: Server;
let baseUrl: string;
let ownerToken: string;
let wardenToken: string;
let guardToken: string;
let otherOwnerToken: string;
let hostel1Id: mongoose.Types.ObjectId;
let hostel2Id: mongoose.Types.ObjectId;

async function req(path: string, token: string) {
  const res = await fetch(`${baseUrl}${path}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const data = (await res.json().catch(() => ({}))) as Record<string, any>;
  return { status: res.status, data };
}

describe("COM-2 Meal Attendance & Opt-Out Summary", () => {
  before(async () => {
    process.env.NODE_ENV = "test";
    const uri = "mongodb://127.0.0.1:27017/hostel_saas_mealsummary_test";
    if (mongoose.connection.readyState !== 0) await mongoose.disconnect();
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
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await mongoose.connection.dropDatabase().catch(() => undefined);
    await mongoose.disconnect();
  });

  beforeEach(async () => {
    await Promise.all([
      Plan.deleteMany({}),
      Organisation.deleteMany({}),
      Hostel.deleteMany({}),
      User.deleteMany({}),
      Resident.deleteMany({}),
      MealOptOut.deleteMany({}),
    ]);

    const plan = await Plan.create({ code: "growth", name: "Growth", priceMonthlyPaise: 149900, bedLimit: 200, hostelLimit: 3, features: [] });
    const renewsAt = new Date(Date.now() + 30 * 86400000);
    const orgA = await Organisation.create({ name: "Org A", slug: "org-a", planId: plan._id, subscriptionStatus: "active", renewsAt, contactPhone: "9800000001" });
    const orgB = await Organisation.create({ name: "Org B", slug: "org-b", planId: plan._id, subscriptionStatus: "active", renewsAt, contactPhone: "9800000002" });

    const h1 = await Hostel.create({ orgId: orgA._id, name: "H1", code: "H1", address: "A1", city: "Pune", type: "boys", mealOptOutCutoffHour: 21 });
    const h2 = await Hostel.create({ orgId: orgA._id, name: "H2", code: "H2", address: "A2", city: "Pune", type: "girls", mealOptOutCutoffHour: 19 });
    hostel1Id = h1._id;
    hostel2Id = h2._id;

    const hash = await bcrypt.hash("Demo@123", 10);
    const owner = await User.create({ orgId: orgA._id, name: "Owner", phone: "9800000001", passwordHash: hash, role: "owner", hostelIds: [h1._id, h2._id] });
    const warden = await User.create({ orgId: orgA._id, name: "Warden", phone: "9800000002", passwordHash: hash, role: "warden", hostelIds: [h1._id] });
    const guard = await User.create({ orgId: orgA._id, name: "Guard", phone: "9800000003", passwordHash: hash, role: "guard", hostelIds: [h1._id] });
    const otherOwner = await User.create({ orgId: orgB._id, name: "Other", phone: "9800000004", passwordHash: hash, role: "owner", hostelIds: [] });

    const baseRes = { dob: new Date("2001-01-01"), gender: "male", guardian: { name: "G", phone: "9000000000", relation: "Father" }, emergencyContact: { name: "E", phone: "9000000000" }, qrCode: "QR" };
    const r1 = await Resident.create({ ...baseRes, qrCode: "QR1", orgId: orgA._id, hostelId: h1._id, name: "R1 Mess", phone: "9100000001", status: "active", foodIncluded: true });
    await Resident.create({ ...baseRes, qrCode: "QR2", orgId: orgA._id, hostelId: h1._id, name: "R2 NoMess", phone: "9100000002", status: "active", foodIncluded: false });
    await Resident.create({ ...baseRes, qrCode: "QR3", orgId: orgA._id, hostelId: h1._id, name: "R3 MovedOut", phone: "9100000003", status: "moved_out", foodIncluded: true });
    await Resident.create({ ...baseRes, qrCode: "QR4", orgId: orgA._id, hostelId: h2._id, name: "R4 Hostel2", phone: "9100000004", status: "active", foodIncluded: true });

    await MealOptOut.create({ orgId: orgA._id, hostelId: h1._id, residentId: r1._id, date: "2026-12-31", meal: "lunch" });

    ownerToken = signToken({ userId: owner._id.toString(), orgId: orgA._id.toString(), role: "owner", name: "Owner", phone: owner.phone, hostelIds: [h1._id.toString(), h2._id.toString()], tokenVersion: 0 });
    wardenToken = signToken({ userId: warden._id.toString(), orgId: orgA._id.toString(), role: "warden", name: "Warden", phone: warden.phone, hostelIds: [h1._id.toString()], tokenVersion: 0 });
    guardToken = signToken({ userId: guard._id.toString(), orgId: orgA._id.toString(), role: "guard", name: "Guard", phone: guard.phone, hostelIds: [h1._id.toString()], tokenVersion: 0 });
    otherOwnerToken = signToken({ userId: otherOwner._id.toString(), orgId: orgB._id.toString(), role: "owner", name: "Other", phone: otherOwner.phone, hostelIds: [], tokenVersion: 0 });
  });

  it("1. blocks guard from accessing /menu/summary", async () => {
    const r = await req("/menu/summary?date=2026-12-31", guardToken);
    assert.equal(r.status, 403);
  });

  it("2. counts only eligible active/on-notice mess residents and applies opt-outs accurately", async () => {
    const r = await req(`/menu/summary?hostelId=${hostel1Id}&date=2026-12-31`, ownerToken);
    assert.equal(r.status, 200);
    assert.equal(r.data.cutoffHour, 21);
    assert.equal(r.data.totalEligibleResidents, 1);
    assert.deepEqual(r.data.optOutCounts, { breakfast: 0, lunch: 1, dinner: 0 });
    assert.deepEqual(r.data.expectedCounts, { breakfast: 1, lunch: 0, dinner: 1 });
    assert.equal(r.data.residents[0].lunch, "opted_out");
    assert.equal(r.data.residents[0].breakfast, "expected");
  });

  it("3. scopes warden to assigned hostel and isolates tenants", async () => {
    const w = await req("/menu/summary?date=2026-12-31", wardenToken);
    assert.equal(w.status, 200);
    assert.equal(w.data.totalEligibleResidents, 1);
    assert.equal(w.data.residents[0].name, "R1 Mess");

    const wDenied = await req(`/menu/summary?hostelId=${hostel2Id}&date=2026-12-31`, wardenToken);
    assert.equal(wDenied.status, 403);

    const o = await req("/menu/summary?date=2026-12-31", otherOwnerToken);
    assert.equal(o.status, 200);
    assert.equal(o.data.totalEligibleResidents, 0);
  });
});
