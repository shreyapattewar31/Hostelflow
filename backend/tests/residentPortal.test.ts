import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "http";
import mongoose from "mongoose";
import { createApp } from "../src/app";
import {
  Bed,
  Deposit,
  Hostel,
  Invoice,
  Leave,
  MealOptOut,
  Notice,
  Organisation,
  Payment,
  Plan,
  Resident,
  Room,
  User,
  WeeklyMenu,
} from "../src/models";
import { signToken } from "../src/middleware/auth";

let server: http.Server;
let baseUrl = "";

let orgId = "";
let hostelAId = "";
let hostelBId = "";
let resident1Id = "";
let resident2Id = "";
let resident1Token = "";
let resident2Token = "";
let wardenToken = "";
let otherHostelNoticeId = "";
let receipt2Id = "";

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

function futureDateStr(daysAhead: number): string {
  const now = new Date();
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + daysAhead);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

describe("Resident Portal Verification & Security Regression Suite", () => {
  before(async () => {
    process.env.NODE_ENV = "test";
    process.env.MONGODB_URI = "mongodb://127.0.0.1:27017/hostel_saas_resident_portal_test";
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

    const org = await Organisation.create({
      name: "Sunrise Resident Portal Test",
      slug: "sunrise-resident-portal-test",
      planId: plan._id,
      subscriptionStatus: "active",
      renewsAt: new Date(Date.now() + 30 * 86400000),
      contactPhone: "9800003001",
    });
    orgId = org._id.toString();

    const hostelA = await Hostel.create({
      orgId: org._id,
      name: "Hostel A",
      code: "RHA",
      address: "1 Kothrud",
      city: "Pune",
      curfewTime: "22:30",
      mealOptOutCutoffHour: 20,
    });
    const hostelB = await Hostel.create({
      orgId: org._id,
      name: "Hostel B",
      code: "RHB",
      address: "2 Baner",
      city: "Pune",
      curfewTime: "22:00",
    });
    hostelAId = hostelA._id.toString();
    hostelBId = hostelB._id.toString();

    const room1 = await Room.create({
      orgId: org._id,
      hostelId: hostelA._id,
      floor: 1,
      number: "101",
      sharing: 2,
      baseRentPaise: 900000,
    });
    const room2 = await Room.create({
      orgId: org._id,
      hostelId: hostelA._id,
      floor: 2,
      number: "202",
      sharing: 2,
      baseRentPaise: 950000,
    });
    const bed1 = await Bed.create({ orgId: org._id, hostelId: hostelA._id, roomId: room1._id, label: "A", status: "occupied" });
    const bed2 = await Bed.create({ orgId: org._id, hostelId: hostelA._id, roomId: room2._id, label: "A", status: "occupied" });

    const r1 = await Resident.create({
      orgId: org._id,
      hostelId: hostelA._id,
      name: "Aarav Portal",
      phone: "9890113301",
      dob: new Date("2002-05-14"),
      guardian: { name: "Vinod", phone: "9890110001", relation: "Father" },
      emergencyContact: { name: "Vinod", phone: "9890110001" },
      qrCode: "RHA-AARAV-001",
      status: "active",
      currentRoomId: room1._id,
      currentBedId: bed1._id,
    });
    const r2 = await Resident.create({
      orgId: org._id,
      hostelId: hostelA._id,
      name: "Rohan Other",
      phone: "9890113302",
      dob: new Date("2002-06-15"),
      guardian: { name: "Sanjay", phone: "9890110002", relation: "Father" },
      emergencyContact: { name: "Sanjay", phone: "9890110002" },
      qrCode: "RHA-ROHAN-002",
      status: "active",
      currentRoomId: room2._id,
      currentBedId: bed2._id,
    });
    resident1Id = r1._id.toString();
    resident2Id = r2._id.toString();

    await Deposit.create({ orgId: org._id, hostelId: hostelA._id, residentId: r1._id, heldPaise: 1800000, status: "held" });
    await Invoice.create({
      orgId: org._id,
      hostelId: hostelA._id,
      residentId: r1._id,
      invoiceNumber: "INV-RP-001",
      period: "2026-12",
      type: "monthly",
      lines: [{ label: "Rent", category: "rent", amountPaise: 900000 }],
      totalPaise: 900000,
      lateFeePaise: 10000,
      paidPaise: 200000,
      dueAt: new Date("2026-12-05"),
      status: "partial",
    });

    const p2 = await Payment.create({
      orgId: org._id,
      hostelId: hostelA._id,
      residentId: r2._id,
      receiptNumber: "RCP-OTHER-002",
      amountPaise: 500000,
      mode: "upi",
      status: "captured",
      paidAt: new Date(),
      allocations: [],
    });
    receipt2Id = p2._id.toString();

    const u1 = await User.create({
      orgId: org._id,
      name: r1.name,
      phone: r1.phone,
      role: "resident",
      hostelIds: [hostelA._id],
      residentId: r1._id,
      active: true,
      tokenVersion: 0,
    });
    const u2 = await User.create({
      orgId: org._id,
      name: r2.name,
      phone: r2.phone,
      role: "resident",
      hostelIds: [hostelA._id],
      residentId: r2._id,
      active: true,
      tokenVersion: 0,
    });
    const warden = await User.create({
      orgId: org._id,
      name: "Warden Test",
      phone: "9890113399",
      role: "warden",
      hostelIds: [hostelA._id],
      active: true,
      tokenVersion: 0,
    });

    resident1Token = signToken({
      userId: u1._id.toString(),
      orgId,
      role: "resident",
      hostelIds: [hostelAId],
      residentId: resident1Id,
      name: u1.name,
      tokenVersion: 0,
    });
    resident2Token = signToken({
      userId: u2._id.toString(),
      orgId,
      role: "resident",
      hostelIds: [hostelAId],
      residentId: resident2Id,
      name: u2.name,
      tokenVersion: 0,
    });
    wardenToken = signToken({
      userId: warden._id.toString(),
      orgId,
      role: "warden",
      hostelIds: [hostelAId],
      name: warden.name,
      tokenVersion: 0,
    });

    await WeeklyMenu.create({
      orgId: org._id,
      hostelId: hostelA._id,
      weekStart: "2026-12-21",
      days: ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"].map((day) => ({
        day,
        breakfast: "Poha",
        lunch: "Dal Rice",
        dinner: "Roti Sabzi",
      })),
    });

    const otherHostelNotice = await Notice.create({
      orgId: org._id,
      hostelId: hostelB._id,
      title: "Hostel B Only",
      body: "Secret",
      audienceType: "hostel",
      pinned: false,
      readBy: [],
    });
    otherHostelNoticeId = otherHostelNotice._id.toString();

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

  it("1. returns own hostel, room, bed, rent, QR code, deposit, and open dues (including late fee)", async () => {
    const res = await api("/api/residents", { token: resident1Token });
    assert.equal(res.status, 200);
    assert.equal(res.data.residents.length, 1);
    const p = res.data.residents[0];
    assert.equal(p.qrCode, "RHA-AARAV-001");
    assert.equal(p.hostelId.name, "Hostel A");
    assert.equal(p.currentRoomId.number, "101");
    assert.equal(p.currentRoomId.baseRentPaise, 900000);
    assert.equal(p.currentBedId.label, "A");
    assert.equal(p.depositHeldPaise, 1800000);
    // 900000 + 10000 late - 200000 paid = 710000
    assert.equal(p.openDuesPaise, 710000);
  });

  it("2. validates complaint photoUrl securely, blocks cross-hostel complaints, and records status history", async () => {
    const badPhoto = await api("/api/complaints", {
      method: "POST",
      token: resident1Token,
      body: {
        hostelId: hostelAId,
        category: "wifi",
        title: "XSS test",
        description: "Test",
        photoUrl: "javascript:alert(1)",
      },
    });
    assert.equal(badPhoto.status, 400);
    assert.equal(badPhoto.data.code, "INVALID_PHOTO_URL");

    const crossHostel = await api("/api/complaints", {
      method: "POST",
      token: resident1Token,
      body: {
        hostelId: hostelBId,
        category: "wifi",
        title: "Cross hostel",
        description: "Test",
      },
    });
    assert.equal(crossHostel.status, 403);

    const validDataImg = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
    const ok = await api("/api/complaints", {
      method: "POST",
      token: resident1Token,
      body: {
        hostelId: hostelAId,
        category: "electrical",
        title: "Light flickering",
        description: "Tube light flickers",
        photoUrl: validDataImg,
      },
    });
    assert.equal(ok.status, 201);
    assert.equal(ok.data.complaint.history.length, 1);
    assert.equal(ok.data.complaint.roomNumber, "101");

    // Warden updates status -> appended to history
    const upd = await api(`/api/complaints/${ok.data.complaint._id}/status`, {
      method: "PATCH",
      token: wardenToken,
      body: { status: "in_progress", note: "Electrician assigned" },
    });
    assert.equal(upd.status, 200);
    assert.equal(upd.data.complaint.history.length, 2);
  });

  it("3. validates leave dates and blocks cross-hostel & overlapping approved leaves", async () => {
    const badDates = await api("/api/leaves", {
      method: "POST",
      token: resident1Token,
      body: { hostelId: hostelAId, from: "2026-12-30", to: "2026-12-28", reason: "Home" },
    });
    assert.equal(badDates.status, 400);

    const invalidDate = await api("/api/leaves", {
      method: "POST",
      token: resident1Token,
      body: { hostelId: hostelAId, from: "not-a-date", to: "2026-12-30", reason: "Home" },
    });
    assert.equal(invalidDate.status, 400);

    const crossHostel = await api("/api/leaves", {
      method: "POST",
      token: resident1Token,
      body: { hostelId: hostelBId, from: "2027-01-10", to: "2027-01-12", reason: "Home" },
    });
    assert.equal(crossHostel.status, 403);

    await Leave.create({
      orgId,
      hostelId: hostelAId,
      residentId: resident1Id,
      from: new Date("2027-01-05"),
      to: new Date("2027-01-10"),
      reason: "Approved trip",
      status: "approved",
    });

    const overlap = await api("/api/leaves", {
      method: "POST",
      token: resident1Token,
      body: { hostelId: hostelAId, from: "2027-01-08", to: "2027-01-12", reason: "Overlap" },
    });
    assert.equal(overlap.status, 409);
  });

  it("4. filters notices by hostel/floor/room audience and tracks read acknowledgements", async () => {
    const nHostel = await Notice.create({ orgId, hostelId: hostelAId, title: "All Hostel", body: "B", audienceType: "hostel", readBy: [] });
    await Notice.create({ orgId, hostelId: hostelAId, title: "Floor 1", body: "B", audienceType: "floor", audienceValue: "1", readBy: [] });
    await Notice.create({ orgId, hostelId: hostelAId, title: "Floor 2 Only", body: "B", audienceType: "floor", audienceValue: "2", readBy: [] });
    await Notice.create({ orgId, hostelId: hostelAId, title: "Room 101 Only", body: "B", audienceType: "room", audienceValue: "101", readBy: [] });
    await Notice.create({ orgId, hostelId: hostelAId, title: "Room 202 Only", body: "B", audienceType: "room", audienceValue: "202", readBy: [] });

    const list = await api("/api/notices", { token: resident1Token });
    assert.equal(list.status, 200);
    const titles = list.data.notices.map((n: { title: string }) => n.title);
    assert.ok(titles.includes("All Hostel"));
    assert.ok(titles.includes("Floor 1"));
    assert.ok(titles.includes("Room 101 Only"));
    assert.ok(!titles.includes("Floor 2 Only"));
    assert.ok(!titles.includes("Room 202 Only"));
    assert.ok(!titles.includes("Hostel B Only"));

    const ack = await api(`/api/notices/${nHostel._id}/read`, { method: "POST", token: resident1Token });
    assert.equal(ack.status, 200);
    assert.equal(ack.data.acknowledged, true);

    const crossAck = await api(`/api/notices/${otherHostelNoticeId}/read`, { method: "POST", token: resident1Token });
    assert.equal(crossAck.status, 404);
  });

  it("5. serves weekly menu with cutoffHour, hides other residents' opt-outs, and prevents duplicates", async () => {
    const targetDate = futureDateStr(3);
    const pastDate = futureDateStr(-2);

    // Other resident opts out
    await MealOptOut.create({
      orgId,
      hostelId: hostelAId,
      residentId: resident2Id,
      date: targetDate,
      meal: "lunch",
    });

    // Past date rejected
    const past = await api("/api/menu/opt-out", {
      method: "POST",
      token: resident1Token,
      body: { hostelId: hostelAId, date: pastDate, meal: "lunch" },
    });
    assert.equal(past.status, 400);
    assert.equal(past.data.code, "PAST_MEAL_DATE");

    // First opt-out succeeds
    const ok1 = await api("/api/menu/opt-out", {
      method: "POST",
      token: resident1Token,
      body: { hostelId: hostelAId, date: targetDate, meal: "lunch" },
    });
    assert.equal(ok1.status, 201);

    // Duplicate opt-out rejected with 409
    const dup = await api("/api/menu/opt-out", {
      method: "POST",
      token: resident1Token,
      body: { hostelId: hostelAId, date: targetDate, meal: "lunch" },
    });
    assert.equal(dup.status, 409);
    assert.equal(dup.data.code, "DUPLICATE_OPT_OUT");

    // Resident GET /menu sees cutoffHour and ONLY their own opt-out (1, not 2)
    const rMenu = await api("/api/menu", { token: resident1Token });
    assert.equal(rMenu.status, 200);
    assert.ok(rMenu.data.menu);
    assert.equal(rMenu.data.cutoffHour, 20);
    assert.equal(rMenu.data.optOuts.length, 1);
    assert.equal(rMenu.data.optOuts[0].residentId, resident1Id);

    // Warden sees BOTH opt-outs for accurate mess count
    const wMenu = await api(`/api/menu?hostelId=${hostelAId}`, { token: wardenToken });
    assert.equal(wMenu.status, 200);
    assert.equal(wMenu.data.optOuts.length, 2);

    // Resident can cancel their own opt-out
    const del = await api(`/api/menu/opt-out/${ok1.data.optOut._id}`, {
      method: "DELETE",
      token: resident1Token,
    });
    assert.equal(del.status, 200);
  });

  it("6. enforces resident data isolation & RBAC across restricted APIs", async () => {
    const otherReceipt = await api(`/api/payments/${receipt2Id}/receipt`, { token: resident1Token });
    assert.equal(otherReceipt.status, 404);

    const blocked = [
      ["GET", "/api/dashboard"],
      ["GET", "/api/deposits"],
      ["GET", "/api/expenses"],
      ["GET", "/api/reports/financial"],
      ["GET", "/api/bed-map"],
      ["GET", "/api/gate-logs"],
      ["GET", "/api/visitors"],
      ["GET", "/api/staff"],
    ];
    for (const [method, path] of blocked) {
      const res = await api(path, { method, token: resident1Token });
      assert.equal(res.status, 403, `Expected 403 for Resident ${method} ${path}, got ${res.status}`);
    }
  });
});
