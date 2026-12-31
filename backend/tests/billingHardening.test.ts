import assert from "node:assert/strict";
import { describe, it, before, after, beforeEach } from "node:test";
import mongoose from "mongoose";
import bcrypt from "bcryptjs";
import type { Server } from "node:http";
import { createApp } from "../src/app";
import { Hostel, Invoice, Organisation, Plan, Reminder, Resident, User } from "../src/models";
import { signToken } from "../src/middleware/auth";
import { runBillingScheduler } from "../src/services/billingScheduler";

let server: Server;
let baseUrl: string;
let ownerToken: string;
let orgId: mongoose.Types.ObjectId;
let hostelId: mongoose.Types.ObjectId;
let residentId: mongoose.Types.ObjectId;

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

describe("Billing Hardening: Reversed Invoices & Reminder Status", () => {
  before(async () => {
    process.env.NODE_ENV = "test";
    process.env.MOCK_EMAIL = "true";
    process.env.MOCK_WHATSAPP = "true";
    const uri = "mongodb://127.0.0.1:27017/hostel_saas_billing_hardening_test";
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
      Invoice.deleteMany({}),
      Reminder.deleteMany({}),
    ]);

    const plan = await Plan.create({
      code: "growth",
      name: "Growth",
      priceMonthlyPaise: 149900,
      bedLimit: 200,
      hostelLimit: 3,
      features: [],
    });
    const org = await Organisation.create({
      name: "Billing Org",
      slug: "billing-org-hardening",
      planId: plan._id,
      subscriptionStatus: "active",
      renewsAt: new Date("2028-01-01"),
      contactPhone: "9800000001",
    });
    orgId = org._id;

    const hostel = await Hostel.create({
      orgId,
      name: "Hardening Hostel",
      code: "HH",
      address: "Pune",
      city: "Pune",
      type: "girls",
      billingSettings: {
        invoiceDay: 1,
        dueDay: 5,
        lateFeePerDayPaise: 5000,
        lateFeeCapPaise: 50000,
        securityDepositMonths: 1,
        noticePeriodDays: 30,
        gstEnabled: false,
        gstRatePercent: 5,
        waiverLimitPaise: 100000,
        reminderDaysBefore: [2],
        reminderDaysAfter: [1],
      },
    });
    hostelId = hostel._id;

    const hash = await bcrypt.hash("Demo@123", 10);
    const owner = await User.create({
      orgId,
      name: "Owner",
      phone: "9800000001",
      passwordHash: hash,
      role: "owner",
      hostelIds: [hostelId],
    });
    ownerToken = signToken({
      userId: owner._id.toString(),
      orgId: orgId.toString(),
      role: "owner",
      name: "Owner",
      phone: owner.phone,
      hostelIds: [hostelId.toString()],
      tokenVersion: 0,
    });

    const resident = await Resident.create({
      orgId,
      hostelId,
      name: "Test Resident",
      phone: "9100000099",
      dob: new Date("2002-01-01"),
      gender: "female",
      guardian: { name: "G", phone: "9000000000", relation: "Father" },
      emergencyContact: { name: "E", phone: "9000000000" },
      qrCode: "QR-HH-1",
      status: "active",
      joinedAt: new Date("2026-11-01T00:00:00.000Z"),
      foodIncluded: true,
    });
    residentId = resident._id;
  });

  it("1. rejects waive and payment-link on reversed invoices with 409", async () => {
    const revInv = await Invoice.create({
      orgId,
      hostelId,
      residentId,
      invoiceNumber: "INV-REV-1",
      period: "2026-12",
      type: "monthly",
      lines: [{ label: "Monthly", category: "rent", amountPaise: 850000 }],
      totalPaise: 850000,
      paidPaise: 0,
      lateFeePaise: 0,
      dueAt: new Date("2026-12-05T00:00:00.000Z"),
      status: "reversed",
      reversedReason: "Duplicate joining month",
    });

    const waiveRes = await req("POST", `/invoices/${revInv._id}/waive`, ownerToken, {
      amountRupees: 500,
      reason: "Should fail",
    });
    assert.equal(waiveRes.status, 409);
    assert.equal(waiveRes.data.code, "INVOICE_NOT_PAYABLE");

    const linkRes = await req("POST", `/invoices/${revInv._id}/payment-link`, ownerToken, {
      sendWhatsApp: false,
    });
    assert.equal(linkRes.status, 409);
    assert.equal(linkRes.data.code, "INVOICE_NOT_PAYABLE");
  });

  it("2. skips pending reminders for paid/reversed invoices while preserving historical records", async () => {
    const revInv = await Invoice.create({
      orgId,
      hostelId,
      residentId,
      invoiceNumber: "INV-REV-2",
      period: "2026-12",
      type: "monthly",
      lines: [{ label: "Monthly", category: "rent", amountPaise: 850000 }],
      totalPaise: 850000,
      paidPaise: 0,
      lateFeePaise: 0,
      dueAt: new Date("2026-12-05T00:00:00.000Z"),
      status: "reversed",
    });

    // Historical sent reminder must stay untouched
    await Reminder.create({
      orgId,
      hostelId,
      residentId,
      invoiceId: revInv._id,
      reminderType: "before",
      scheduledFor: new Date("2026-12-03T00:00:00.000Z"),
      sentAt: new Date("2026-12-03T09:00:00.000Z"),
      status: "sent",
      channel: "whatsapp",
      messageId: "wamid.real123",
      key: `${revInv._id}-before-2`,
    });

    // Pending reminder must be marked skipped
    const pendingRem = await Reminder.create({
      orgId,
      hostelId,
      residentId,
      invoiceId: revInv._id,
      reminderType: "on_due",
      scheduledFor: new Date("2026-12-05T00:00:00.000Z"),
      status: "pending",
      channel: "whatsapp",
      key: `${revInv._id}-on_due-0`,
    });

    await runBillingScheduler(new Date("2026-12-10T10:00:00.000Z"));

    const hist = await Reminder.findOne({ key: `${revInv._id}-before-2` }).lean();
    assert.equal(hist?.status, "sent");
    assert.equal(hist?.messageId, "wamid.real123");

    const updatedPending = await Reminder.findById(pendingRem._id).lean();
    assert.equal(updatedPending?.status, "skipped");
    assert.equal(updatedPending?.error, "Invoice no longer payable");
  });

  it("3. records mock reminder delivery as queued_mock instead of sent", async () => {
    const unpaidInv = await Invoice.create({
      orgId,
      hostelId,
      residentId,
      invoiceNumber: "INV-MOCK-1",
      period: "2026-12",
      type: "monthly",
      lines: [{ label: "Monthly", category: "rent", amountPaise: 850000 }],
      totalPaise: 850000,
      paidPaise: 0,
      lateFeePaise: 0,
      dueAt: new Date("2026-12-05T00:00:00.000Z"),
      status: "unpaid",
    });

    await runBillingScheduler(new Date("2026-12-10T10:00:00.000Z"));

    const created = await Reminder.find({ invoiceId: unpaidInv._id }).lean();
    assert.ok(created.length >= 1);
    for (const r of created) {
      assert.equal(r.status, "queued_mock");
      assert.equal(r.sentAt, undefined);
    }
  });
});
