import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "http";
import mongoose from "mongoose";
import { createApp } from "../src/app";
import {
  Allotment,
  AuditLog,
  Bed,
  Complaint,
  Deposit,
  Enquiry,
  Hostel,
  Leave,
  MealOptOut,
  Organisation,
  Plan,
  Resident,
  Room,
  User,
} from "../src/models";
import { signToken } from "../src/middleware/auth";

let server: http.Server;
let baseUrl = "";

let orgAId = "";
let hostelAId = "";
let hostelBId = "";
let roomAId = "";
let bedVacantId = "";
let bedReservedId = "";
let bedMaintId = "";
let bedOtherHostelId = "";
let residentAId = "";
let residentOnNoticeId = "";
let wardenToken = "";
let ownerToken = "";
let accountantToken = "";
let guardToken = "";
let residentToken = "";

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

describe("Warden Dashboard & Role Permissions Verification", () => {
  before(async () => {
    process.env.NODE_ENV = "test";
    process.env.MONGODB_URI = "mongodb://127.0.0.1:27017/hostel_saas_warden_test";
    process.env.JWT_SECRET = "isolated-phase1a-test-jwt-secret";
    process.env.SMS_PROVIDER = "mock";

    await mongoose.connect(process.env.MONGODB_URI);
    await mongoose.connection.dropDatabase();

    const plan = await Plan.create({
      code: "growth",
      name: "Growth",
      priceMonthlyPaise: 199900,
      bedLimit: 50,
      hostelLimit: 3,
      features: ["All"],
    });

    const orgA = await Organisation.create({
      name: "Sunrise Warden Test Org",
      slug: "sunrise-warden-test",
      planId: plan._id,
      subscriptionStatus: "active",
      renewsAt: new Date(Date.now() + 30 * 86400000),
      contactPhone: "9800001001",
    });
    orgAId = orgA._id.toString();

    const hostelA = await Hostel.create({
      orgId: orgA._id,
      name: "Hostel A Assigned",
      code: "WHA",
      address: "1 Kothrud",
      city: "Pune",
    });
    const hostelB = await Hostel.create({
      orgId: orgA._id,
      name: "Hostel B Unassigned",
      code: "WHB",
      address: "2 Baner",
      city: "Pune",
    });
    hostelAId = hostelA._id.toString();
    hostelBId = hostelB._id.toString();

    const roomA = await Room.create({
      orgId: orgA._id,
      hostelId: hostelA._id,
      floor: 1,
      number: "101",
      sharing: 5,
      baseRentPaise: 900000,
      hasAc: false,
      amenities: ["WiFi"],
    });
    roomAId = roomA._id.toString();

    const bedOcc = await Bed.create({
      orgId: orgA._id,
      hostelId: hostelA._id,
      roomId: roomA._id,
      label: "A",
      status: "occupied",
    });
    const bedNotice = await Bed.create({
      orgId: orgA._id,
      hostelId: hostelA._id,
      roomId: roomA._id,
      label: "B",
      status: "on_notice",
    });
    const bedVacant = await Bed.create({
      orgId: orgA._id,
      hostelId: hostelA._id,
      roomId: roomA._id,
      label: "C",
      status: "vacant",
    });
    const bedReserved = await Bed.create({
      orgId: orgA._id,
      hostelId: hostelA._id,
      roomId: roomA._id,
      label: "D",
      status: "reserved",
      reservedForName: "Hold Lead",
    });
    const bedMaint = await Bed.create({
      orgId: orgA._id,
      hostelId: hostelA._id,
      roomId: roomA._id,
      label: "E",
      status: "maintenance",
    });
    bedVacantId = bedVacant._id.toString();
    bedReservedId = bedReserved._id.toString();
    bedMaintId = bedMaint._id.toString();

    const roomB = await Room.create({
      orgId: orgA._id,
      hostelId: hostelB._id,
      floor: 1,
      number: "201",
      sharing: 1,
      baseRentPaise: 1000000,
    });
    const bedOther = await Bed.create({
      orgId: orgA._id,
      hostelId: hostelB._id,
      roomId: roomB._id,
      label: "A",
      status: "vacant",
    });
    bedOtherHostelId = bedOther._id.toString();

    const resA = await Resident.create({
      orgId: orgA._id,
      hostelId: hostelA._id,
      name: "Active Resident",
      phone: "9811100001",
      dob: new Date("2002-05-01"),
      guardian: { name: "Parent A", phone: "9811100091", relation: "Father" },
      emergencyContact: { name: "Parent A", phone: "9811100091" },
      qrCode: "WHA-RES-001",
      status: "active",
      currentBedId: bedOcc._id,
      currentRoomId: roomA._id,
    });
    const resNotice = await Resident.create({
      orgId: orgA._id,
      hostelId: hostelA._id,
      name: "Notice Resident",
      phone: "9811100002",
      dob: new Date("2001-06-01"),
      guardian: { name: "Parent B", phone: "9811100092", relation: "Mother" },
      emergencyContact: { name: "Parent B", phone: "9811100092" },
      qrCode: "WHA-RES-002",
      status: "on_notice",
      noticeGivenAt: new Date(Date.now() - 10 * 86400000),
      intendedMoveOutAt: new Date(Date.now() + 20 * 86400000),
      currentBedId: bedNotice._id,
      currentRoomId: roomA._id,
    });
    residentAId = resA._id.toString();
    residentOnNoticeId = resNotice._id.toString();

    await Allotment.create([
      {
        orgId: orgA._id,
        hostelId: hostelA._id,
        residentId: resA._id,
        bedId: bedOcc._id,
        roomId: roomA._id,
        rentPaise: 900000,
        from: new Date("2026-01-01"),
        status: "active",
      },
      {
        orgId: orgA._id,
        hostelId: hostelA._id,
        residentId: resNotice._id,
        bedId: bedNotice._id,
        roomId: roomA._id,
        rentPaise: 900000,
        from: new Date("2026-01-01"),
        status: "active",
      },
    ]);

    await Deposit.create({
      orgId: orgA._id,
      hostelId: hostelA._id,
      residentId: resNotice._id,
      heldPaise: 1800000,
      status: "held",
    });

    const owner = await User.create({
      orgId: orgA._id,
      name: "Owner User",
      phone: "9800001001",
      role: "owner",
      hostelIds: [hostelA._id, hostelB._id],
      active: true,
      tokenVersion: 0,
    });
    const warden = await User.create({
      orgId: orgA._id,
      name: "Suresh Patil",
      phone: "9800001002",
      role: "warden",
      hostelIds: [hostelA._id],
      active: true,
      tokenVersion: 0,
    });
    const accountant = await User.create({
      orgId: orgA._id,
      name: "Accountant User",
      phone: "9800001003",
      role: "accountant",
      hostelIds: [hostelA._id],
      active: true,
      tokenVersion: 0,
    });
    const guard = await User.create({
      orgId: orgA._id,
      name: "Guard User",
      phone: "9800001004",
      role: "guard",
      hostelIds: [hostelA._id],
      active: true,
      tokenVersion: 0,
    });
    const residentUser = await User.create({
      orgId: orgA._id,
      name: "Active Resident",
      phone: "9811100001",
      role: "resident",
      hostelIds: [hostelA._id],
      residentId: resA._id,
      active: true,
      tokenVersion: 0,
    });

    ownerToken = signToken({
      userId: owner._id.toString(),
      orgId: orgAId,
      role: "owner",
      hostelIds: [hostelAId, hostelBId],
      name: owner.name,
      tokenVersion: 0,
    });
    wardenToken = signToken({
      userId: warden._id.toString(),
      orgId: orgAId,
      role: "warden",
      hostelIds: [hostelAId],
      name: warden.name,
      tokenVersion: 0,
    });
    accountantToken = signToken({
      userId: accountant._id.toString(),
      orgId: orgAId,
      role: "accountant",
      hostelIds: [hostelAId],
      name: accountant.name,
      tokenVersion: 0,
    });
    guardToken = signToken({
      userId: guard._id.toString(),
      orgId: orgAId,
      role: "guard",
      hostelIds: [hostelAId],
      name: guard.name,
      tokenVersion: 0,
    });
    residentToken = signToken({
      userId: residentUser._id.toString(),
      orgId: orgAId,
      role: "resident",
      hostelIds: [hostelAId],
      residentId: residentAId,
      name: residentUser.name,
      tokenVersion: 0,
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

  it("1. reports disjoint occupancy counts (no double counting) including maintenance", async () => {
    const dash = await api(`/api/dashboard?hostelId=${hostelAId}`, { token: wardenToken });
    assert.equal(dash.status, 200);
    const occ = dash.data.occupancy;
    assert.equal(occ.totalBeds, 5);
    assert.equal(occ.occupiedBeds, 1);
    assert.equal(occ.onNoticeBeds, 1);
    assert.equal(occ.vacantBeds, 1);
    assert.equal(occ.reservedBeds, 1);
    assert.equal(occ.maintenanceBeds, 1);
    assert.equal(
      occ.occupiedBeds + occ.onNoticeBeds + occ.vacantBeds + occ.reservedBeds + occ.maintenanceBeds,
      occ.totalBeds
    );
    // Physically filled = occupied + on_notice = 2 / 5 = 40%
    assert.equal(occ.occupancyRate, 40);
  });

  it("2. blocks Warden from creating rooms (Owner-only) and changing room rent pricing", async () => {
    const bulkCreate = await api("/api/rooms/bulk", {
      method: "POST",
      token: wardenToken,
      body: {
        hostelId: hostelAId,
        rooms: [{ floor: 2, number: "202", sharing: 2, baseRentRupees: 8000 }],
      },
    });
    assert.equal(bulkCreate.status, 403);

    const rentUpdate = await api(`/api/rooms/${roomAId}`, {
      method: "PATCH",
      token: wardenToken,
      body: { baseRentRupees: 5000 },
    });
    assert.equal(rentUpdate.status, 403);

    // Warden can update non-pricing room attributes
    const amenityUpdate = await api(`/api/rooms/${roomAId}`, {
      method: "PATCH",
      token: wardenToken,
      body: { hasAc: true, amenities: ["WiFi", "AC"] },
    });
    assert.equal(amenityUpdate.status, 200);
    assert.equal(amenityUpdate.data.room.baseRentPaise, 900000);
    assert.equal(amenityUpdate.data.room.hasAc, true);

    // Owner can still update rent pricing
    const ownerRentUpdate = await api(`/api/rooms/${roomAId}`, {
      method: "PATCH",
      token: ownerToken,
      body: { baseRentRupees: 9500 },
    });
    assert.equal(ownerRentUpdate.status, 200);
    assert.equal(ownerRentUpdate.data.room.baseRentPaise, 950000);
  });

  it("3. enforces move-out separation: Warden records inspection; settlement/refund is Accountant/Owner only", async () => {
    const inspection = await api(`/api/residents/${residentOnNoticeId}/inspection`, {
      method: "POST",
      token: wardenToken,
      body: { damageRupees: 750, inspectionNote: "Broken latch" },
    });
    assert.equal(inspection.status, 200);
    assert.equal(inspection.data.resident.inspectionDamagePaise, 75000);

    const audit = await AuditLog.findOne({
      action: "RESIDENT_INSPECTED",
      entityId: residentOnNoticeId,
    }).lean();
    assert.ok(audit);

    // Warden blocked from settlement preview & move-out financial settlement
    const previewWarden = await api(`/api/residents/${residentOnNoticeId}/settlement-preview`, {
      token: wardenToken,
    });
    assert.equal(previewWarden.status, 403);

    const settleWarden = await api(`/api/residents/${residentOnNoticeId}/move-out`, {
      method: "POST",
      token: wardenToken,
      body: { noticeGivenDays: 20, electricityRupees: 0, damageRupees: 750 },
    });
    assert.equal(settleWarden.status, 403);

    // Accountant can preview and settle
    const previewAcc = await api(`/api/residents/${residentOnNoticeId}/settlement-preview`, {
      token: accountantToken,
    });
    assert.equal(previewAcc.status, 200);
    assert.equal(previewAcc.data.calculation.damagePaise, 75000);

    const settleAcc = await api(`/api/residents/${residentOnNoticeId}/move-out`, {
      method: "POST",
      token: accountantToken,
      body: { noticeGivenDays: 20, electricityRupees: 0, damageRupees: 750, inspectionNote: "Broken latch" },
    });
    assert.equal(settleAcc.status, 200);
    assert.equal(settleAcc.data.deposit.status, "settled");
  });

  it("4. blocks Warden from accessing financial reports (/api/reports/financial) and unassigned hostel", async () => {
    const finReport = await api("/api/reports/financial", { token: wardenToken });
    assert.equal(finReport.status, 403);

    const unassignedDash = await api(`/api/dashboard?hostelId=${hostelBId}`, { token: wardenToken });
    assert.equal(unassignedDash.status, 403);
  });

  it("5. marks leave guardian notification honestly as queued_mock (guardianNotified: false)", async () => {
    const leave = await Leave.create({
      orgId: orgAId,
      hostelId: hostelAId,
      residentId: residentAId,
      from: new Date("2026-12-28"),
      to: new Date("2026-12-30"),
      reason: "Family function",
      status: "pending",
    });

    const decision = await api(`/api/leaves/${leave._id}/decision`, {
      method: "PATCH",
      token: wardenToken,
      body: { status: "approved" },
    });
    assert.equal(decision.status, 200);
    assert.equal(decision.data.leave.status, "approved");
    assert.equal(decision.data.leave.guardianNotified, false);
    assert.equal(decision.data.guardianNotificationStatus, "queued_mock");
  });

  it("6. prevents cross-hostel bed reservation on enquiries", async () => {
    const enquiry = await Enquiry.create({
      orgId: orgAId,
      hostelId: hostelAId,
      name: "Walk-in Lead",
      phone: "9822200011",
      source: "walk_in",
      status: "new",
    });

    const crossHostelReserve = await api(`/api/enquiries/${enquiry._id}/reserve`, {
      method: "POST",
      token: wardenToken,
      body: { bedId: bedOtherHostelId, bookingAmountRupees: 2000, holdDays: 3 },
    });
    assert.equal(crossHostelReserve.status, 404);
  });

  it("7. allows Warden to handle complaints, maintenance toggle, notices, menu, and view opt-outs", async () => {
    // Toggle maintenance -> vacant
    const toggle = await api(`/api/beds/${bedMaintId}/status`, {
      method: "PATCH",
      token: wardenToken,
      body: { status: "vacant" },
    });
    assert.equal(toggle.status, 200);
    assert.equal(toggle.data.bed.status, "vacant");

    // Resolve complaint
    const complaint = await Complaint.create({
      orgId: orgAId,
      hostelId: hostelAId,
      residentId: residentAId,
      category: "plumbing",
      title: "Leaking tap",
      description: "Tap in bathroom drips",
      priority: "medium",
      status: "open",
      dueAt: new Date(Date.now() + 24 * 3600000),
      history: [{ status: "open", note: "Created", byName: "Resident", at: new Date() }],
    });
    const compRes = await api(`/api/complaints/${complaint._id}/status`, {
      method: "PATCH",
      token: wardenToken,
      body: { status: "resolved", note: "Washer replaced" },
    });
    assert.equal(compRes.status, 200);
    assert.equal(compRes.data.complaint.status, "resolved");

    // Publish notice
    const noticeRes = await api("/api/notices", {
      method: "POST",
      token: wardenToken,
      body: { hostelId: hostelAId, title: "Water Tank Cleaning", body: "No water 10am-12pm", audienceType: "hostel" },
    });
    assert.equal(noticeRes.status, 201);

    // Publish weekly menu & confirm resident opt-out visible
    const menuRes = await api("/api/menu", {
      method: "POST",
      token: wardenToken,
      body: {
        hostelId: hostelAId,
        weekStart: "2026-12-28",
        days: ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"].map((day) => ({
          day,
          breakfast: "Poha",
          lunch: "Dal Rice",
          dinner: "Roti Sabzi",
        })),
      },
    });
    assert.equal(menuRes.status, 201);

    await MealOptOut.create({
      orgId: orgAId,
      hostelId: hostelAId,
      residentId: residentAId,
      date: "2026-12-28",
      meal: "lunch",
    });

    const getMenu = await api(`/api/menu?hostelId=${hostelAId}`, { token: wardenToken });
    assert.equal(getMenu.status, 200);
    assert.equal(getMenu.data.optOuts.length, 1);

    // Confirm minor without consent is blocked on check-in (RES-4)
    const minorBlock = await api("/api/residents/check-in", {
      method: "POST",
      token: wardenToken,
      body: {
        hostelId: hostelAId,
        bedId: bedVacantId,
        name: "Minor Test",
        phone: "9833300011",
        dob: new Date(Date.now() - 16 * 365 * 86400000).toISOString().slice(0, 10),
        guardianName: "Guardian M",
        guardianPhone: "9833300099",
        emergencyName: "Guardian M",
        emergencyPhone: "9833300099",
        guardianConsentRecorded: false,
      },
    });
    assert.equal(minorBlock.status, 400);
    assert.equal(minorBlock.data.code, "GUARDIAN_CONSENT_REQUIRED");

    // Confirm Guard can log gate & visitors, while Resident cannot access gate logs
    const guardGate = await api("/api/gate-logs", {
      method: "POST",
      token: guardToken,
      body: {
        hostelId: hostelAId,
        residentId: residentAId,
        direction: "exit",
        clientId: "warden-test-gate-1",
      },
    });
    assert.equal(guardGate.status, 201);

    const resGate = await api("/api/gate-logs", { token: residentToken });
    assert.equal(resGate.status, 403);
  });
});
