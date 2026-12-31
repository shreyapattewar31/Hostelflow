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
  Invoice,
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
let wardenToken = "";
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

describe("RES-5: Deposit Settlement Flow", () => {
  before(async () => {
    process.env.NODE_ENV = "test";
    process.env.MONGODB_URI = "mongodb://127.0.0.1:27017/hostel_saas_res5_settlement_test";
    process.env.JWT_SECRET = "res5-test-jwt-secret";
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

    // Setup: Create org, hostel, rooms, beds
    const plan = await Plan.create({
      code: "growth",
      name: "Growth",
      priceMonthlyPaise: 149900,
      bedLimit: 200,
      hostelLimit: 3,
      features: ["All"],
    });

    const org = await Organisation.create({
      name: "RES-5 Settlement Test",
      slug: "res5-settlement-test",
      planId: plan._id,
      subscriptionStatus: "active",
      renewsAt: new Date(Date.now() + 30 * 86400000),
      contactPhone: "9800005001",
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
      baseRentPaise: 900000, // ₹9,000/month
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
      phone: "9800005002",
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

    // Create Warden user
    const warden = await User.create({
      orgId: org._id,
      name: "Warden",
      phone: "9800005003",
      role: "warden",
      hostelIds: [hostel._id],
      active: true,
      tokenVersion: 0,
      twoFactorEnabled: false,
    });
    wardenToken = signToken({
      userId: warden._id.toString(),
      orgId: org._id.toString(),
      name: "Warden",
      role: "warden",
      hostelIds: [hostel._id.toString()],
    });

    // Check-in resident
    const joinedAt = new Date("2026-01-12");
    const resident = await Resident.create({
      orgId: org._id,
      hostelId: hostel._id,
      name: "Test Resident",
      phone: "9800005004",
      dob: new Date("2003-05-14"),
      guardian: { name: "Parent", phone: "9800005005", relation: "Parent" },
      emergencyContact: { name: "Parent", phone: "9800005005" },
      qrCode: "TH-TEST-001",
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
      rentPaise: 900000,
      from: joinedAt,
      status: "active",
    });

    // Mark bed occupied
    await Bed.findByIdAndUpdate(bed._id, { status: "occupied", currentResidentId: resident._id });

    // Create deposit (2 months' rent as per document)
    await Deposit.create({
      orgId: org._id,
      hostelId: hostel._id,
      residentId: resident._id,
      heldPaise: 1800000, // 2 × ₹9,000
      status: "held",
    });
  });

  after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  });

  it("should give notice and transition resident to on_notice status with bed status updated", async () => {
    const intendedMoveOutAt = new Date(Date.now() + 30 * 86400000).toISOString().split("T")[0];
    const { status, data } = await api(`/residents/${residentId}/notice`, {
      method: "POST",
      token: wardenToken,
      body: { intendedMoveOutAt },
    });

    assert.equal(status, 200, `Expected 200, got ${status}`);
    assert.equal(data.resident.status, "on_notice", "Resident status should be on_notice");
    assert(data.resident.noticeGivenAt, "noticeGivenAt should be set");
    assert(data.resident.intendedMoveOutAt, "intendedMoveOutAt should be set");

    // Verify bed is marked on_notice
    const bed = await Bed.findById(bedId).lean();
    assert.equal(bed?.status, "on_notice", "Bed should be marked on_notice");
  });

  it("should record inspection with damage and inspection note", async () => {
    const { status, data } = await api(`/residents/${residentId}/inspection`, {
      method: "POST",
      token: wardenToken,
      body: {
        damageRupees: 1200,
        inspectionNote: "Cracked mirror, water damage on wall",
      },
    });

    assert.equal(status, 200, `Expected 200, got ${status}`);
    assert.equal(data.resident.inspectionDamagePaise, 120000, "Damage should be 120000 paise");
    assert.equal(data.resident.inspectionNote, "Cracked mirror, water damage on wall", "Note should match");
  });

  it("should load settlement preview with correct notice day calculation from actual dates", async () => {
    // Resident: notice given ~30 days ago, moveout today
    // Actual notice period: 30 days
    // Expected shortfall: 0 days
    const resident = await Resident.findById(residentId).lean();
    assert(resident?.noticeGivenAt, "noticeGivenAt must be set");
    assert(resident?.intendedMoveOutAt, "intendedMoveOutAt must be set");

    const { status, data } = await api(
      `/residents/${residentId}/settlement-preview?moveOutDate=${resident.intendedMoveOutAt?.toISOString().split("T")[0]}`,
      { token: accountantToken }
    );

    assert.equal(status, 200, `Expected 200, got ${status}`);
    assert(data.calculation, "Calculation should be present");
    assert.equal(data.calculation.depositHeldPaise, 1800000, "Deposit held should be 1800000");
    assert.equal(data.calculation.noticeShortfallDays, 0, "Notice shortfall days should be 0 (30 days given)");
    assert.equal(data.calculation.noticeShortfallPaise, 0, "Notice shortfall should be 0");
    assert.equal(data.calculation.damagePaise, 120000, "Damage should be populated from inspection");
  });

  it("should calculate notice shortfall when notice period is insufficient (Page 6 example)", async () => {
    // Simulate: notice given 20 days before move-out (10 days short)
    const resident = await Resident.findById(residentId).lean();
    assert(resident?.noticeGivenAt, "noticeGivenAt must be set");
    assert(resident?.intendedMoveOutAt, "intendedMoveOutAt must be set");

    // Override noticeGivenDays in preview query to simulate 20-day notice
    const { status, data } = await api(
      `/residents/${residentId}/settlement-preview?noticeGivenDays=20&moveOutDate=${resident.intendedMoveOutAt?.toISOString().split("T")[0]}`,
      { token: accountantToken }
    );

    assert.equal(status, 200);
    assert.equal(data.calculation.noticeShortfallDays, 10, "Should have 10 days shortfall (30 required - 20 given)");
    // Per-day rate: ₹9,000 / 30 = ₹300
    assert.equal(data.calculation.perDayNoticeRatePaise, 30000, "Per-day notice rate should be 300 (900000 / 30 = 30000 paise)");
    assert.equal(data.calculation.noticeShortfallPaise, 300000, "Shortfall should be 10 × ₹300 = ₹3,000 (300000 paise)");
  });

  it("should finalize move-out with correct settlement calculation and release bed", async () => {
    const { status, data } = await api(`/residents/${residentId}/move-out`, {
      method: "POST",
      token: accountantToken,
      body: {
        noticeGivenDays: 30,
        electricityRupees: 640,
        damageRupees: 1200,
        inspectionNote: "Move-out settled",
      },
    });

    assert.equal(status, 200, `Expected 200, got ${status}`);
    assert.equal(data.settlement.refundPaise, 1456000, "Refund: 1800000 - 640*100 - 1200*100 = 1456000 paise");
    assert(data.settlement, "Settlement data should be present");

    // Verify resident is marked moved_out
    const resident = await Resident.findById(residentId).lean();
    assert.equal(resident?.status, "moved_out", "Resident should be moved_out");
    assert(resident?.movedOutAt, "movedOutAt should be set");

    // Verify bed is released back to vacant
    const bed = await Bed.findById(bedId).lean();
    assert.equal(bed?.status, "vacant", "Bed should be vacant");
    assert(!bed?.currentResidentId, "currentResidentId should be cleared");

    // Verify deposit is settled
    const deposit = await Deposit.findOne({ residentId }).lean();
    assert.equal(deposit?.status, "settled", "Deposit should be settled");
    assert.equal(deposit?.refundedPaise, 1456000, "Refunded amount should match calculation");
    assert(deposit?.deductions.length > 0, "Deductions should be recorded");
  });

  it("should prevent double settlement of same resident", async () => {
    const { status, data } = await api(`/residents/${residentId}/move-out`, {
      method: "POST",
      token: accountantToken,
      body: {
        noticeGivenDays: 30,
        electricityRupees: 0,
        damageRupees: 0,
      },
    });

    assert.equal(status, 409, `Expected 409, got ${status}`);
    assert(data.error, "Should return error");
  });

  it("should maintain data isolation: accountant cannot settle resident from different org", async () => {
    // Create second org
    const plan = await Plan.findOne({ code: "growth" }).lean();
    const org2 = await Organisation.create({
      name: "Different Org",
      slug: "different-org",
      planId: plan?._id,
      subscriptionStatus: "active",
      renewsAt: new Date(Date.now() + 30 * 86400000),
      contactPhone: "9800005010",
    });

    // Create accountant for org2
    const accountant2 = await User.create({
      orgId: org2._id,
      name: "Accountant 2",
      phone: "9800005011",
      role: "accountant",
      hostelIds: [],
      active: true,
      tokenVersion: 0,
      twoFactorEnabled: false,
    });

    const token2 = signToken({
      userId: accountant2._id.toString(),
      orgId: org2._id.toString(),
      name: "Accountant 2",
      role: "accountant",
      hostelIds: [],
    });

    // Org2 accountant tries to settle resident from org1
    const { status } = await api(`/residents/${residentId}/move-out`, {
      method: "POST",
      token: token2,
      body: { noticeGivenDays: 30 },
    });

    assert.equal(status, 404, "Org2 accountant should not see org1 resident");
  });

  it("should correctly parse actual notice and move-out dates from resident record", async () => {
    // Create new resident for clean date test
    const room = await Room.findById(roomId).lean();
    const bed = await Bed.create({
      orgId: new mongoose.Types.ObjectId(orgId),
      hostelId: new mongoose.Types.ObjectId(hostelId),
      roomId: new mongoose.Types.ObjectId(roomId),
      label: "B",
      status: "vacant",
    });

    const joinedAt = new Date("2026-01-15");
    const resident2 = await Resident.create({
      orgId: new mongoose.Types.ObjectId(orgId),
      hostelId: new mongoose.Types.ObjectId(hostelId),
      name: "Test Resident 2",
      phone: "9800005020",
      dob: new Date("2003-05-14"),
      guardian: { name: "Parent", phone: "9800005021", relation: "Parent" },
      emergencyContact: { name: "Parent", phone: "9800005021" },
      qrCode: "TH-TEST-002",
      status: "active",
      currentRoomId: new mongoose.Types.ObjectId(roomId),
      currentBedId: bed._id,
      joinedAt,
      noticeGivenAt: new Date("2026-02-10"),
      intendedMoveOutAt: new Date("2026-03-15"), // 33 days notice (3 days over minimum)
    });

    await Allotment.create({
      orgId: new mongoose.Types.ObjectId(orgId),
      hostelId: new mongoose.Types.ObjectId(hostelId),
      residentId: resident2._id,
      bedId: bed._id,
      roomId: new mongoose.Types.ObjectId(roomId),
      rentPaise: 900000,
      from: joinedAt,
      status: "active",
    });

    await Deposit.create({
      orgId: new mongoose.Types.ObjectId(orgId),
      hostelId: new mongoose.Types.ObjectId(hostelId),
      residentId: resident2._id,
      heldPaise: 1800000,
      status: "held",
    });

    // Load preview and verify date calculations
    const moveOutStr = "2026-03-15";
    const { status, data } = await api(
      `/residents/${resident2._id.toString()}/settlement-preview?moveOutDate=${moveOutStr}`,
      { token: accountantToken }
    );

    assert.equal(status, 200);
    // noticeGivenDate: 2026-02-10, moveOutDate: 2026-03-15 = 33 days
    // Required: 30 days, so shortfall = 0
    assert.equal(data.noticeGivenDays, 33, "Calculated notice days should be 33");
    assert.equal(data.calculation.noticeShortfallDays, 0, "No shortfall for 33-day notice");
  });
});
