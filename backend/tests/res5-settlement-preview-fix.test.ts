import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "http";
import mongoose from "mongoose";
import { createApp } from "../src/app";
import {
  Allotment,
  Bed,
  Deposit,
  Hostel,
  Organisation,
  Plan,
  Resident,
  Room,
  User,
} from "../src/models";
import { signToken } from "../src/middleware/auth";

let server: http.Server;
let baseUrl = "";

let orgId = "";
let hostelId = "";
let residentId = "";
let accountantToken = "";
let roomId = "";
let bedId = "";

async function api(
  path: string,
  options: { method?: string; token?: string; body?: unknown } = {}
) {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (options.token) headers.Authorization = `Bearer ${options.token}`;
  const res = await fetch(`${baseUrl}${path}`, {
    method: options.method || "GET",
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
}

describe("RES-5: Settlement Preview Fix - Damage & Electricity Auto-Population", () => {
  before(async () => {
    process.env.NODE_ENV = "test";
    process.env.MONGODB_URI = "mongodb://127.0.0.1:27017/hostel_saas_res5_preview_fix_test";
    process.env.JWT_SECRET = "res5-preview-fix-jwt-secret";
    process.env.SMS_PROVIDER = "mock";

    await mongoose.connect(process.env.MONGODB_URI);
    await mongoose.connection.dropDatabase();

    const app = createApp();
    server = http.createServer(app);

    await new Promise<void>((resolve) => {
      server.listen(0, "127.0.0.1", () => {
        const addr = server.address() as any;
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });

    // Setup: Create org, hostel, rooms, beds, resident
    const plan = await Plan.create({
      code: "growth",
      name: "Growth",
      priceMonthlyPaise: 149900,
      bedLimit: 200,
      hostelLimit: 3,
      features: ["All"],
    });

    const org = await Organisation.create({
      name: "Settlement Preview Fix Test",
      slug: "res5-preview-fix-test",
      planId: plan._id,
      subscriptionStatus: "active",
      renewsAt: new Date(Date.now() + 30 * 86400000),
      contactPhone: "9800006001",
    });
    orgId = org._id.toString();

    const hostel = await Hostel.create({
      orgId: org._id,
      name: "Test Hostel",
      code: "TH",
      address: "123 Main",
      city: "Pune",
      curfewTime: "22:30",
      billingSettings: {
        invoiceDay: 1,
        dueDay: 5,
        lateFeePerDayPaise: 5000,
        lateFeeCapPaise: 50000,
        securityDepositMonths: 2,
        noticePeriodDays: 30,
        gstEnabled: false,
        gstRatePercent: 5,
        waiverLimitPaise: 100000,
        reminderDaysBefore: [3, 1],
        reminderDaysAfter: [1, 3, 7],
      },
    });
    hostelId = hostel._id.toString();

    const room = await Room.create({
      orgId: org._id,
      hostelId: hostel._id,
      floor: 1,
      number: "101",
      sharing: 2,
      baseRentPaise: 850000, // ₹8,500/month
    });
    roomId = room._id.toString();

    const bed = await Bed.create({
      orgId: org._id,
      hostelId: hostel._id,
      roomId: room._id,
      label: "A",
      status: "vacant",
    });
    bedId = bed._id.toString();

    // Create Accountant user
    const accountant = await User.create({
      orgId: org._id,
      name: "Accountant",
      phone: "9800006002",
      role: "accountant",
      hostelIds: [hostel._id],
      active: true,
      tokenVersion: 0,
      twoFactorEnabled: false,
    });
    accountantToken = signToken({
      userId: accountant._id.toString(),
      orgId: org._id.toString(),
      name: "Accountant",
      role: "accountant",
      hostelIds: [hostel._id.toString()],
    });

    // Check-in resident
    const joinedAt = new Date("2026-01-15");
    const resident = await Resident.create({
      orgId: org._id,
      hostelId: hostel._id,
      name: "Priya Sharma",
      phone: "9800006003",
      dob: new Date("2003-05-14"),
      guardian: { name: "Parent", phone: "9800006004", relation: "Parent" },
      emergencyContact: { name: "Parent", phone: "9800006004" },
      qrCode: "TH-PRIYA-001",
      status: "active",
      currentRoomId: room._id,
      currentBedId: bed._id,
      joinedAt,
    });
    residentId = resident._id.toString();

    // Create active allotment
    await Allotment.create({
      orgId: org._id,
      hostelId: hostel._id,
      residentId: resident._id,
      bedId: bed._id,
      roomId: room._id,
      rentPaise: 850000,
      from: joinedAt,
      status: "active",
    });

    // Mark bed occupied
    await Bed.findByIdAndUpdate(bed._id, { status: "occupied", currentResidentId: resident._id });

    // Create deposit
    await Deposit.create({
      orgId: org._id,
      hostelId: hostel._id,
      residentId: resident._id,
      heldPaise: 1700000, // 2 × ₹8,500
      status: "held",
    });

    // Give notice and schedule move-out
    const noticeGivenAt = new Date("2026-02-10");
    const intendedMoveOutAt = new Date("2026-03-11"); // 29 days (1 day short)
    await Resident.findByIdAndUpdate(residentId, {
      status: "on_notice",
      noticeGivenAt,
      intendedMoveOutAt,
    });

    // Record inspection: Damage ₹500 (50000 paise)
    await Resident.findByIdAndUpdate(residentId, {
      inspectionDamagePaise: 50000,
      inspectionNote: "Water stain on ceiling",
    });
  });

  after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  });

  it("should auto-populate damage from inspection record when no query params provided", async () => {
    const { status, data } = await api(
      `/residents/${residentId}/settlement-preview`,
      { token: accountantToken }
    );

    assert.equal(status, 200, `Expected 200, got ${status}`);
    
    // Verify inspection data is in response
    assert.equal(data.inspectionDamagePaise, 50000, "Should return inspectionDamagePaise from resident record");
    assert.equal(data.inspectionNote, "Water stain on ceiling", "Should return inspectionNote from resident record");
    
    // Verify calculation includes the damage
    const calc = data.calculation;
    assert.equal(calc.damagePaise, 50000, "Calculation should include ₹500 damage (50000 paise)");
    assert.equal(calc.unpaidElectricityPaise, 0, "Should have no electricity charge (not in query params)");
  });

  it("should calculate notice shortfall correctly with ₹283.33 per-day rate", async () => {
    const { status, data } = await api(
      `/residents/${residentId}/settlement-preview`,
      { token: accountantToken }
    );

    assert.equal(status, 200);
    
    const calc = data.calculation;
    // Per-day rate: ₹8,500 / 30 = ₹283.33 (28333 paise)
    // Expected per-day rate
    const expectedPerDayPaise = Math.round(850000 / 30);
    assert.equal(calc.perDayNoticeRatePaise, expectedPerDayPaise, `Per-day rate should be ${expectedPerDayPaise} paise (₹${expectedPerDayPaise/100})`);
    
    // Notice shortfall: 29 days given, 30 required = 1 day short
    assert.equal(calc.noticeShortfallDays, 1, "Should have 1 day notice shortfall (29 given, 30 required)");
    
    // Shortfall amount: 1 day × ₹283.33 = ₹283.33 (28333 paise)
    const expectedShortfallPaise = expectedPerDayPaise * 1;
    assert.equal(calc.noticeShortfallPaise, expectedShortfallPaise, `Notice shortfall should be ${expectedShortfallPaise} paise (1 day × per-day rate)`);
  });

  it("should calculate correct refund: Deposit - Damage - Shortfall (no electricity)", async () => {
    const { status, data } = await api(
      `/residents/${residentId}/settlement-preview`,
      { token: accountantToken }
    );

    assert.equal(status, 200);
    
    const calc = data.calculation;
    // Deposit held: ₹17,000 (1700000 paise)
    assert.equal(calc.depositHeldPaise, 1700000, "Deposit held should be ₹17,000");
    
    // Damage: ₹500 (50000 paise)
    assert.equal(calc.damagePaise, 50000, "Damage should be ₹500");
    
    // Electricity: ₹0 (not in query)
    assert.equal(calc.unpaidElectricityPaise, 0, "Electricity should be ₹0");
    
    // Per-day rate: ₹283.33
    const perDayPaise = Math.round(850000 / 30);
    
    // Notice shortfall: 1 day
    const shortfallPaise = perDayPaise * 1;
    assert.equal(calc.noticeShortfallPaise, shortfallPaise, `Notice shortfall should be ${shortfallPaise} paise`);
    
    // Expected refund: 1700000 - 50000 - shortfallPaise
    const expectedRefundPaise = 1700000 - 50000 - shortfallPaise;
    assert.equal(calc.refundPaise, expectedRefundPaise, `Refund should be ${expectedRefundPaise} paise (₹${(expectedRefundPaise/100).toFixed(2)})`);
  });

  it("should use provided query params to override auto-population", async () => {
    // User explicitly sets electricity to ₹100
    const { status, data } = await api(
      `/residents/${residentId}/settlement-preview?electricityRupees=100&damageRupees=750`,
      { token: accountantToken }
    );

    assert.equal(status, 200);
    
    const calc = data.calculation;
    assert.equal(calc.unpaidElectricityPaise, 10000, "Should use provided electricityRupees ₹100 (10000 paise)");
    assert.equal(calc.damagePaise, 75000, "Should use provided damageRupees ₹750 (75000 paise)");
  });

  it("should calculate notice days from actual dates when not provided", async () => {
    // Don't provide noticeGivenDays in query
    const { status, data } = await api(
      `/residents/${residentId}/settlement-preview`,
      { token: accountantToken }
    );

    assert.equal(status, 200);
    
    // Notice given: Feb 10, Intended move-out: Mar 11 = 29 days
    assert.equal(data.noticeGivenDays, 29, "Should calculate 29 days from actual dates (Feb 10 to Mar 11)");
  });

  it("should use provided noticeGivenDays to override date calculation", async () => {
    // User explicitly provides 25 days (pretending notice was given earlier)
    const { status, data } = await api(
      `/residents/${residentId}/settlement-preview?noticeGivenDays=25`,
      { token: accountantToken }
    );

    assert.equal(status, 200);
    
    const calc = data.calculation;
    // With 25 days notice (5 days short)
    assert.equal(calc.noticeShortfallDays, 5, "Should calculate 5 days shortfall (25 given, 30 required)");
    
    const perDayPaise = Math.round(850000 / 30);
    const expectedShortfallPaise = perDayPaise * 5;
    assert.equal(calc.noticeShortfallPaise, expectedShortfallPaise, `Shortfall should be 5 days × per-day rate = ${expectedShortfallPaise} paise`);
  });

  it("should maintain consistency between preview and final move-out settlement", async () => {
    // Step 1: Load preview without overrides (auto-populate from inspection)
    const previewRes = await api(
      `/residents/${residentId}/settlement-preview`,
      { token: accountantToken }
    );
    
    assert.equal(previewRes.status, 200);
    const previewCalc = previewRes.data.calculation;
    
    // Step 2: Finalize move-out using same values
    const moveOutRes = await api(
      `/residents/${residentId}/move-out`,
      {
        method: "POST",
        token: accountantToken,
        body: {
          noticeGivenDays: previewRes.data.noticeGivenDays, // Use calculated value
          electricityRupees: 0, // No electricity
          damageRupees: 500, // Use inspection damage (500 paise / 100 = ₹5, should be 50000/100=₹500)
          inspectionNote: "Water stain on ceiling",
        },
      }
    );
    
    assert.equal(moveOutRes.status, 200, `Expected 200, got ${moveOutRes.status}`);
    const finalCalc = moveOutRes.data.settlement;
    
    // Verify calculations match
    assert.equal(finalCalc.damagePaise, previewCalc.damagePaise, "Damage should match preview");
    assert.equal(finalCalc.noticeShortfallPaise, previewCalc.noticeShortfallPaise, "Notice shortfall should match preview");
    assert.equal(finalCalc.refundPaise, previewCalc.refundPaise, "Refund should match preview");
  });

  it("should NOT modify unrelated features or existing data", async () => {
    // Verify resident data not corrupted
    const residentRes = await api(`/residents/${residentId}`, { token: accountantToken });
    assert.equal(residentRes.data.residents.length, 1, "Should retrieve resident");
    assert.equal(residentRes.data.residents[0].name, "Priya Sharma", "Resident name preserved");
  });
});
