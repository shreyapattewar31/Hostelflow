import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "http";
import mongoose from "mongoose";
import { createApp } from "../src/app";
import {
  Allotment,
  AuditLog,
  Bed,
  Deposit,
  Expense,
  Hostel,
  Invoice,
  Organisation,
  Payment,
  Plan,
  Reminder,
  Resident,
  Room,
  User,
} from "../src/models";
import { signToken } from "../src/middleware/auth";

let server: http.Server;
let baseUrl = "";

let orgAId = "";
let orgBId = "";
let starterPlanId = "";
let growthPlanId = "";
let hostelAId = "";
let hostelBId = "";
let hostelOrgBId = "";
let residentA1Id = "";
let residentA2Id = "";
let residentBId = "";
let accountantToken = "";
let ownerAToken = "";

async function api(
  path: string,
  options: { method?: string; token?: string; body?: unknown } = {}
) {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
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

describe("Accountant Dashboard & Financial Workflows Verification", () => {
  before(async () => {
    process.env.NODE_ENV = "test";
    process.env.MONGODB_URI = "mongodb://127.0.0.1:27017/hostel_saas_accountant_test";
    process.env.JWT_SECRET = "isolated-phase1a-test-jwt-secret";

    await mongoose.connect(process.env.MONGODB_URI);
    await mongoose.connection.dropDatabase();

    const growthPlan = await Plan.create({
      code: "growth",
      name: "Growth",
      priceMonthlyPaise: 199900,
      bedLimit: 200,
      hostelLimit: 5,
      features: ["Reports", "Exports"],
    });
    const starterPlan = await Plan.create({
      code: "starter",
      name: "Starter",
      priceMonthlyPaise: 99900,
      bedLimit: 50,
      hostelLimit: 1,
      features: ["Core"],
    });
    growthPlanId = growthPlan._id.toString();
    starterPlanId = starterPlan._id.toString();

    const orgA = await Organisation.create({
      name: "Sunrise Accountant Test Org",
      slug: "sunrise-accountant-test",
      planId: growthPlan._id,
      subscriptionStatus: "active",
      renewsAt: new Date(Date.now() + 30 * 86400000),
      contactPhone: "9800000001",
    });
    const orgB = await Organisation.create({
      name: "Other Tenant Org",
      slug: "other-tenant-accountant-test",
      planId: growthPlan._id,
      subscriptionStatus: "active",
      renewsAt: new Date(Date.now() + 30 * 86400000),
      contactPhone: "9800000099",
    });
    orgAId = orgA._id.toString();
    orgBId = orgB._id.toString();

    const hostelA = await Hostel.create({
      orgId: orgA._id,
      name: "Hostel A Assigned",
      code: "HAA",
      address: "1 Main St",
      city: "Pune",
      billingSettings: { dueDay: 5, noticePeriodDays: 30, waiverLimitPaise: 50000 },
    });
    const hostelB = await Hostel.create({
      orgId: orgA._id,
      name: "Hostel B Unassigned",
      code: "HBU",
      address: "2 Side St",
      city: "Pune",
    });
    const hostelOrgB = await Hostel.create({
      orgId: orgB._id,
      name: "Hostel Org B",
      code: "HOB",
      address: "9 Other St",
      city: "Mumbai",
    });
    hostelAId = hostelA._id.toString();
    hostelBId = hostelB._id.toString();
    hostelOrgBId = hostelOrgB._id.toString();

    const ownerA = await User.create({
      orgId: orgA._id,
      name: "Owner A",
      phone: "9800000001",
      role: "owner",
      hostelIds: [hostelA._id, hostelB._id],
      active: true,
      tokenVersion: 0,
    });
    const accountant = await User.create({
      orgId: orgA._id,
      name: "Accountant A",
      phone: "9800000002",
      role: "accountant",
      hostelIds: [hostelA._id],
      active: true,
      tokenVersion: 0,
    });

    ownerAToken = signToken({
      userId: ownerA._id.toString(),
      orgId: orgA._id.toString(),
      role: "owner",
      hostelIds: [hostelAId, hostelBId],
      name: ownerA.name,
      tokenVersion: 0,
    });
    accountantToken = signToken({
      userId: accountant._id.toString(),
      orgId: orgA._id.toString(),
      role: "accountant",
      hostelIds: [hostelAId],
      name: accountant.name,
      tokenVersion: 0,
    });

    const roomA = await Room.create({
      orgId: orgA._id,
      hostelId: hostelA._id,
      floor: "1",
      number: "101",
      sharing: 2,
      baseRentPaise: 1000000,
    });
    const bedA1 = await Bed.create({
      orgId: orgA._id,
      hostelId: hostelA._id,
      roomId: roomA._id,
      label: "A",
      status: "occupied",
    });
    const bedA2 = await Bed.create({
      orgId: orgA._id,
      hostelId: hostelA._id,
      roomId: roomA._id,
      label: "B",
      status: "occupied",
    });

    const resA1 = await Resident.create({
      orgId: orgA._id,
      hostelId: hostelA._id,
      name: "Resident One",
      phone: "9811111101",
      dob: new Date("2001-01-01"),
      guardian: { name: "G1", phone: "9811111191", relation: "Father" },
      emergencyContact: { name: "G1", phone: "9811111191" },
      qrCode: "QR-ACC-1",
      status: "active",
      currentBedId: bedA1._id,
      currentRoomId: roomA._id,
    });
    const resA2 = await Resident.create({
      orgId: orgA._id,
      hostelId: hostelA._id,
      name: "Resident Two",
      phone: "9811111102",
      dob: new Date("2001-02-02"),
      guardian: { name: "G2", phone: "9811111192", relation: "Mother" },
      emergencyContact: { name: "G2", phone: "9811111192" },
      qrCode: "QR-ACC-2",
      status: "on_notice",
      noticeGivenAt: new Date(Date.now() - 20 * 86400000),
      intendedMoveOutAt: new Date(),
      currentBedId: bedA2._id,
      currentRoomId: roomA._id,
    });
    const resB = await Resident.create({
      orgId: orgA._id,
      hostelId: hostelB._id,
      name: "Resident Unassigned Hostel",
      phone: "9811111103",
      dob: new Date("2001-03-03"),
      guardian: { name: "G3", phone: "9811111193", relation: "Father" },
      emergencyContact: { name: "G3", phone: "9811111193" },
      qrCode: "QR-ACC-3",
      status: "active",
    });

    residentA1Id = resA1._id.toString();
    residentA2Id = resA2._id.toString();
    residentBId = resB._id.toString();

    await Allotment.create([
      {
        orgId: orgA._id,
        hostelId: hostelA._id,
        residentId: resA1._id,
        bedId: bedA1._id,
        roomId: roomA._id,
        rentPaise: 1000000,
        from: new Date("2026-01-01"),
        status: "active",
      },
      {
        orgId: orgA._id,
        hostelId: hostelA._id,
        residentId: resA2._id,
        bedId: bedA2._id,
        roomId: roomA._id,
        rentPaise: 1000000,
        from: new Date("2026-01-01"),
        status: "active",
      },
    ]);

    await Deposit.create([
      {
        orgId: orgA._id,
        hostelId: hostelA._id,
        residentId: resA1._id,
        heldPaise: 2000000,
        status: "held",
      },
      {
        orgId: orgA._id,
        hostelId: hostelA._id,
        residentId: resA2._id,
        heldPaise: 1500000,
        status: "held",
      },
    ]);

    const inv = await Invoice.create({
      orgId: orgA._id,
      hostelId: hostelA._id,
      residentId: resA1._id,
      invoiceNumber: "INV-SEED-001",
      period: "2026-01",
      type: "monthly",
      lines: [{ label: "Jan Rent", category: "rent", amountPaise: 1000000 }],
      totalPaise: 1000000,
      paidPaise: 0,
      lateFeePaise: 20000, // ₹200 late fee
      dueAt: new Date("2026-01-05"),
      status: "unpaid",
    });

    await Reminder.create({
      orgId: orgA._id,
      hostelId: hostelA._id,
      residentId: resA1._id,
      invoiceId: inv._id,
      reminderType: "before",
      scheduledFor: new Date("2026-01-02"),
      channel: "email",
      status: "sent",
      sentAt: new Date("2026-01-02"),
      key: `${inv._id.toString()}:before:2026-01-02`,
    });

    // Another org's invoice for isolation test
    await Invoice.create({
      orgId: orgB._id,
      hostelId: hostelOrgB._id,
      residentId: resA1._id,
      invoiceNumber: "INV-ORGB-001",
      period: "2026-01",
      type: "monthly",
      lines: [{ label: "Other Org Rent", category: "rent", amountPaise: 999900 }],
      totalPaise: 999900,
      paidPaise: 0,
      dueAt: new Date("2026-01-05"),
      status: "unpaid",
    });

    const app = createApp();
    server = app.listen(0);
    const addr = server.address();
    if (typeof addr === "object" && addr) {
      baseUrl = `http://127.0.0.1:${addr.port}`;
    }
  });

  after(async () => {
    if (server) {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
    if (mongoose.connection.readyState === 1) {
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
    }
  });

  it("enforces Accountant RBAC (blocks Owner/Admin endpoints)", async () => {
    const createHostel = await api("/api/hostels", {
      method: "POST",
      token: accountantToken,
      body: { name: "Unauthorized", code: "UNAUTH", address: "X", city: "Y" },
    });
    assert.equal(createHostel.status, 403);

    const createStaff = await api("/api/staff", {
      method: "POST",
      token: accountantToken,
      body: { name: "S", phone: "9899999999", role: "guard", hostelIds: [hostelAId] },
    });
    assert.equal(createStaff.status, 403);

    const adminOrgs = await api("/api/admin/organisations", { token: accountantToken });
    assert.equal(adminOrgs.status, 403);
  });

  it("scopes Accountant strictly to assigned hostel and org", async () => {
    const invRes = await api("/api/invoices", { token: accountantToken });
    assert.equal(invRes.status, 200);
    assert.equal(invRes.data.invoices.length, 1);
    assert.equal(invRes.data.invoices[0].invoiceNumber, "INV-SEED-001");

    const unassigned = await api(`/api/invoices?hostelId=${hostelBId}`, { token: accountantToken });
    assert.equal(unassigned.status, 403);

    const otherOrg = await api(`/api/invoices?hostelId=${hostelOrgBId}`, { token: accountantToken });
    assert.equal(otherOrg.status, 403);

    const settleUnassigned = await api(`/api/residents/${residentBId}/settlement-preview`, {
      token: accountantToken,
    });
    assert.equal(settleUnassigned.status, 404);
  });

  it("BIL-1: previews and generates monthly invoices without duplicates", async () => {
    const period = "2026-02";
    const preview = await api("/api/invoices/generate", {
      method: "POST",
      token: accountantToken,
      body: { hostelId: hostelAId, period, preview: true },
    });
    assert.equal(preview.status, 200);
    assert.equal(preview.data.createdCount, 0);
    assert.ok(preview.data.items.length >= 2);

    const gen1 = await api("/api/invoices/generate", {
      method: "POST",
      token: accountantToken,
      body: { hostelId: hostelAId, period, preview: false },
    });
    assert.equal(gen1.status, 200);
    assert.equal(gen1.data.createdCount, 2);

    const gen2 = await api("/api/invoices/generate", {
      method: "POST",
      token: accountantToken,
      body: { hostelId: hostelAId, period, preview: false },
    });
    assert.equal(gen2.status, 200);
    assert.equal(gen2.data.createdCount, 0);
    assert.equal(gen2.data.skippedCount, 2);
  });

  it("BIL-2: splits electricity bill by days stayed (preview and apply)", async () => {
    const preview = await api("/api/invoices/split-electricity", {
      method: "POST",
      token: accountantToken,
      body: {
        hostelId: hostelAId,
        period: "2026-02",
        totalRupees: 3000,
        shares: [
          { residentId: residentA1Id, daysStayed: 20 },
          { residentId: residentA2Id, daysStayed: 10 },
        ],
        apply: false,
      },
    });
    assert.equal(preview.status, 200);
    assert.equal(preview.data.split[0].amountPaise, 200000);
    assert.equal(preview.data.split[1].amountPaise, 100000);

    const applyRes = await api("/api/invoices/split-electricity", {
      method: "POST",
      token: accountantToken,
      body: {
        hostelId: hostelAId,
        period: "2026-02",
        totalRupees: 3000,
        shares: [
          { residentId: residentA1Id, daysStayed: 20 },
          { residentId: residentA2Id, daysStayed: 10 },
        ],
        apply: true,
        batchId: "ELEC-TEST-1",
      },
    });
    assert.equal(applyRes.status, 200);
    assert.equal(applyRes.data.applied.length, 2);
  });

  it("BIL-4 & BIL-6: allocates partial payments FIFO and reverses with lateFeePaise awareness", async () => {
    // Pay ₹5000 toward oldest due (INV-SEED-001: ₹10,000 + ₹200 late = ₹10,200)
    const pay1 = await api("/api/payments", {
      method: "POST",
      token: accountantToken,
      body: { residentId: residentA1Id, amountRupees: 5000, mode: "upi" },
    });
    assert.equal(pay1.status, 201);
    assert.ok(pay1.data.payment.receiptNumber.startsWith("RCP-"));

    const invAfterPartial = await Invoice.findOne({ invoiceNumber: "INV-SEED-001" }).lean();
    assert.equal(invAfterPartial?.paidPaise, 500000);
    assert.equal(invAfterPartial?.status, "partial");

    // Reverse payment -> status must return to unpaid and audit log recorded
    const rev = await api(`/api/payments/${pay1.data.payment._id}/reverse`, {
      method: "POST",
      token: accountantToken,
      body: { reason: "Duplicate bank entry" },
    });
    assert.equal(rev.status, 200);
    assert.equal(rev.data.payment.status, "reversed");

    const invAfterRev = await Invoice.findOne({ invoiceNumber: "INV-SEED-001" }).lean();
    assert.equal(invAfterRev?.paidPaise, 0);
    assert.equal(invAfterRev?.status, "unpaid");

    const audit = await AuditLog.findOne({
      action: "PAYMENT_REVERSED",
      entityId: pay1.data.payment._id,
    }).lean();
    assert.ok(audit);

    // Record a clean full ₹10,000 payment (still ₹200 short of ₹10,200 with late fee)
    const pay2 = await api("/api/payments", {
      method: "POST",
      token: accountantToken,
      body: { residentId: residentA1Id, amountRupees: 10000, mode: "bank_transfer" },
    });
    assert.equal(pay2.status, 201);
    const invPartialDueToLate = await Invoice.findOne({ invoiceNumber: "INV-SEED-001" }).lean();
    assert.equal(invPartialDueToLate?.status, "partial");
  });

  it("BIL-5: lists scheduled payment reminders", async () => {
    const res = await api("/api/reminders", { token: accountantToken });
    assert.equal(res.status, 200);
    assert.equal(res.data.reminders.length, 1);
    assert.equal(res.data.reminders[0].status, "sent");
  });

  it("BIL-7: records expense with billFile, reverses with audit log, blocks double reversal", async () => {
    const createRes = await api("/api/expenses", {
      method: "POST",
      token: accountantToken,
      body: {
        hostelId: hostelAId,
        category: "electricity",
        description: "MSEB Jan Bill",
        amountRupees: 4000,
        billFile: "https://example.com/bills/mseb-jan.pdf",
      },
    });
    assert.equal(createRes.status, 201);
    assert.equal(createRes.data.expense.billFile, "https://example.com/bills/mseb-jan.pdf");

    const expId = createRes.data.expense._id;
    const rev1 = await api(`/api/expenses/${expId}/reverse`, {
      method: "POST",
      token: accountantToken,
      body: { reason: "Entered wrong amount" },
    });
    assert.equal(rev1.status, 200);
    assert.equal(rev1.data.expense.status, "reversed");

    const rev2 = await api(`/api/expenses/${expId}/reverse`, {
      method: "POST",
      token: accountantToken,
      body: { reason: "Retry reversal" },
    });
    assert.equal(rev2.status, 409);

    const audit = await AuditLog.findOne({ action: "EXPENSE_REVERSED", entityId: expId }).lean();
    assert.ok(audit);

    // Record active expense for dashboard & report checks
    const activeExp = await api("/api/expenses", {
      method: "POST",
      token: accountantToken,
      body: { hostelId: hostelAId, category: "maintenance", description: "Plumbing", amountRupees: 1500 },
    });
    assert.equal(activeExp.status, 201);
  });

  it("Finance Dashboard separates deposits (liability) from income", async () => {
    const dash = await api(`/api/dashboard?hostelId=${hostelAId}`, { token: accountantToken });
    assert.equal(dash.status, 200);
    // Collected is ₹10,000 (1,000,000 paise), NOT including ₹35,000 held deposits
    assert.equal(dash.data.finance.totalCollectedPaise, 1000000);
    assert.equal(dash.data.finance.totalDepositsHeldPaise, 3500000);
    assert.equal(dash.data.finance.totalExpensesPaise, 150000);
  });

  it("RES-5: Accountant settles deposit and duplicate settlement is blocked with 409", async () => {
    const preview = await api(`/api/residents/${residentA2Id}/settlement-preview?noticeGivenDays=20&damageRupees=500`, {
      token: accountantToken,
    });
    assert.equal(preview.status, 200);
    assert.equal(preview.data.calculation.depositHeldPaise, 1500000);
    assert.equal(preview.data.calculation.noticeShortfallDays, 10);

    const settle1 = await api(`/api/residents/${residentA2Id}/move-out`, {
      method: "POST",
      token: accountantToken,
      body: { noticeGivenDays: 20, electricityRupees: 0, damageRupees: 500, inspectionNote: "Wall scuff" },
    });
    assert.equal(settle1.status, 200);
    assert.equal(settle1.data.deposit.status, "settled");

    const settle2 = await api(`/api/residents/${residentA2Id}/move-out`, {
      method: "POST",
      token: accountantToken,
      body: { noticeGivenDays: 20, electricityRupees: 0, damageRupees: 0 },
    });
    assert.equal(settle2.status, 409);
  });

  it("REP-2: Financial reports filter by hostel/date and enforce Starter plan export restriction", async () => {
    const growthReport = await api(`/api/reports/financial?hostelId=${hostelAId}&from=2026-01-01&to=2026-12-31`, {
      token: accountantToken,
    });
    assert.equal(growthReport.status, 200);
    assert.equal(growthReport.data.plan.canExport, true);
    assert.equal(growthReport.data.summary.totalCollectedPaise, 1000000);
    assert.equal(growthReport.data.summary.totalExpensesPaise, 150000);

    // Switch org to Starter plan and confirm export flag turns false
    await Organisation.findByIdAndUpdate(orgAId, { planId: starterPlanId });
    const starterReport = await api(`/api/reports/financial?hostelId=${hostelAId}`, {
      token: accountantToken,
    });
    assert.equal(starterReport.status, 200);
    assert.equal(starterReport.data.plan.code, "starter");
    assert.equal(starterReport.data.plan.canExport, false);

    // Restore growth plan
    await Organisation.findByIdAndUpdate(orgAId, { planId: growthPlanId });

    // Confirm owner token can still access reports
    const ownerReport = await api("/api/reports/financial", { token: ownerAToken });
    assert.equal(ownerReport.status, 200);
  });
});
