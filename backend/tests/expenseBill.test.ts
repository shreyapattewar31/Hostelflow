import assert from "node:assert/strict";
import { describe, it, before, after, beforeEach } from "node:test";
import mongoose from "mongoose";
import bcrypt from "bcryptjs";
import type { Server } from "node:http";
import { createApp } from "../src/app";
import { Expense, Hostel, Organisation, Plan, User } from "../src/models";
import { signToken } from "../src/middleware/auth";

let server: Server;
let baseUrl: string;
let accountantToken: string;
let otherOwnerToken: string;
let guardToken: string;
let hostelId: mongoose.Types.ObjectId;

const TINY_PNG =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

describe("BIL-7 Expense Bill Attachments", () => {
  before(async () => {
    process.env.NODE_ENV = "test";
    const uri = "mongodb://127.0.0.1:27017/hostel_saas_expense_bill_test";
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
      Expense.deleteMany({}),
    ]);

    const plan = await Plan.create({ code: "growth", name: "Growth", priceMonthlyPaise: 149900, bedLimit: 200, hostelLimit: 3, features: [] });
    const renewsAt = new Date("2028-01-01");
    const orgA = await Organisation.create({ name: "Org A", slug: "org-a-exp", planId: plan._id, subscriptionStatus: "active", renewsAt, contactPhone: "9800000001" });
    const orgB = await Organisation.create({ name: "Org B", slug: "org-b-exp", planId: plan._id, subscriptionStatus: "active", renewsAt, contactPhone: "9800000002" });
    const hA = await Hostel.create({ orgId: orgA._id, name: "Hostel A", code: "HA", address: "Pune", city: "Pune", type: "girls" });
    hostelId = hA._id;

    const hash = await bcrypt.hash("Demo@123", 10);
    const acc = await User.create({ orgId: orgA._id, name: "Gauri", phone: "9800000011", passwordHash: hash, role: "accountant", hostelIds: [hA._id] });
    const guard = await User.create({ orgId: orgA._id, name: "Guard", phone: "9800000012", passwordHash: hash, role: "guard", hostelIds: [hA._id] });
    const otherOwner = await User.create({ orgId: orgB._id, name: "Other", phone: "9800000013", passwordHash: hash, role: "owner", hostelIds: [] });

    accountantToken = signToken({ userId: acc._id.toString(), orgId: orgA._id.toString(), role: "accountant", name: "Gauri", phone: acc.phone, hostelIds: [hA._id.toString()], tokenVersion: 0 });
    guardToken = signToken({ userId: guard._id.toString(), orgId: orgA._id.toString(), role: "guard", name: "Guard", phone: guard.phone, hostelIds: [hA._id.toString()], tokenVersion: 0 });
    otherOwnerToken = signToken({ userId: otherOwner._id.toString(), orgId: orgB._id.toString(), role: "owner", name: "Other", phone: otherOwner.phone, hostelIds: [], tokenVersion: 0 });
  });

  it("1. accepts valid PNG bill, streams binary image bytes, and enforces org & RBAC isolation", async () => {
    const createRes = await fetch(`${baseUrl}/expenses`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${accountantToken}` },
      body: JSON.stringify({
        hostelId: hostelId.toString(),
        category: "electricity",
        description: "Light bill test",
        amountRupees: 300,
        billFile: TINY_PNG,
      }),
    });
    assert.equal(createRes.status, 201);
    const created = (await createRes.json()) as { expense: { _id: string } };
    const id = created.expense._id;

    // Accountant in same org gets binary PNG bytes
    const billRes = await fetch(`${baseUrl}/expenses/${id}/bill`, {
      headers: { Authorization: `Bearer ${accountantToken}` },
    });
    assert.equal(billRes.status, 200);
    assert.equal(billRes.headers.get("content-type"), "image/png");
    assert.equal(billRes.headers.get("x-content-type-options"), "nosniff");
    const buf = Buffer.from(await billRes.arrayBuffer());
    assert.equal(buf.subarray(0, 4).toString("hex"), "89504e47"); // PNG magic bytes

    // Guard is blocked (403)
    const gRes = await fetch(`${baseUrl}/expenses/${id}/bill`, {
      headers: { Authorization: `Bearer ${guardToken}` },
    });
    assert.equal(gRes.status, 403);

    // Other org Owner cannot access (404)
    const oRes = await fetch(`${baseUrl}/expenses/${id}/bill`, {
      headers: { Authorization: `Bearer ${otherOwnerToken}` },
    });
    assert.equal(oRes.status, 404);
  });

  it("2. rejects unsupported MIME type and oversized attachments", async () => {
    const badMime = await fetch(`${baseUrl}/expenses`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${accountantToken}` },
      body: JSON.stringify({
        hostelId: hostelId.toString(),
        category: "other",
        description: "Bad SVG",
        amountRupees: 100,
        billFile: "data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=",
      }),
    });
    assert.equal(badMime.status, 400);
    const d1 = (await badMime.json()) as { code?: string };
    assert.equal(d1.code, "INVALID_BILL_FILE");

    const bigBuf = Buffer.alloc(2 * 1024 * 1024 + 64, 1);
    const bigRes = await fetch(`${baseUrl}/expenses`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${accountantToken}` },
      body: JSON.stringify({
        hostelId: hostelId.toString(),
        category: "other",
        description: "Too big",
        amountRupees: 100,
        billFile: `data:application/pdf;base64,${bigBuf.toString("base64")}`,
      }),
    });
    assert.equal(bigRes.status, 400);
    const d2 = (await bigRes.json()) as { code?: string };
    assert.equal(d2.code, "INVALID_BILL_FILE");
  });
});
