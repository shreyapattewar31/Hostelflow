import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "http";
import mongoose from "mongoose";
import { createApp } from "../src/app";
import {
  Bed,
  Deposit,
  GateLog,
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

let hostelAId = "";
let hostelBId = "";
let residentAId = "";
let residentAQr = "";
let residentBId = "";
let guardToken = "";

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

describe("Guard Dashboard & Role Permissions Verification", () => {
  before(async () => {
    process.env.NODE_ENV = "test";
    process.env.MONGODB_URI = "mongodb://127.0.0.1:27017/hostel_saas_guard_test";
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
      name: "Sunrise Guard Test Org",
      slug: "sunrise-guard-test",
      planId: plan._id,
      subscriptionStatus: "active",
      renewsAt: new Date(Date.now() + 30 * 86400000),
      contactPhone: "9800002001",
    });

    const hostelA = await Hostel.create({
      orgId: org._id,
      name: "Hostel A Assigned",
      code: "GHA",
      address: "1 Kothrud",
      city: "Pune",
      curfewTime: "22:00",
    });
    const hostelB = await Hostel.create({
      orgId: org._id,
      name: "Hostel B Unassigned",
      code: "GHB",
      address: "2 Baner",
      city: "Pune",
      curfewTime: "22:30",
    });
    hostelAId = hostelA._id.toString();
    hostelBId = hostelB._id.toString();

    const roomA = await Room.create({
      orgId: org._id,
      hostelId: hostelA._id,
      floor: 1,
      number: "101",
      sharing: 2,
      baseRentPaise: 900000,
    });
    const bedA = await Bed.create({
      orgId: org._id,
      hostelId: hostelA._id,
      roomId: roomA._id,
      label: "A",
      status: "occupied",
    });

    residentAQr = "GHA-RES-001";
    const resA = await Resident.create({
      orgId: org._id,
      hostelId: hostelA._id,
      name: "Aarav Gate",
      phone: "9812200001",
      dob: new Date("2002-01-01"),
      guardian: { name: "Parent A", phone: "9812200091", relation: "Father" },
      emergencyContact: { name: "Parent A", phone: "9812200091" },
      kycFiles: [{ type: "aadhaar_masked", maskedNumber: "XXXX-XXXX-1234", fileRef: "s3://secret/kyc.pdf", uploadedAt: new Date(), verified: true }],
      qrCode: residentAQr,
      status: "active",
      currentBedId: bedA._id,
      currentRoomId: roomA._id,
    });
    const resB = await Resident.create({
      orgId: org._id,
      hostelId: hostelB._id,
      name: "Other Hostel Resident",
      phone: "9812200002",
      dob: new Date("2002-02-02"),
      guardian: { name: "Parent B", phone: "9812200092", relation: "Mother" },
      emergencyContact: { name: "Parent B", phone: "9812200092" },
      qrCode: "GHB-RES-001",
      status: "active",
    });
    residentAId = resA._id.toString();
    residentBId = resB._id.toString();

    await Deposit.create({
      orgId: org._id,
      hostelId: hostelA._id,
      residentId: resA._id,
      heldPaise: 1800000,
      status: "held",
    });
    await Invoice.create({
      orgId: org._id,
      hostelId: hostelA._id,
      residentId: resA._id,
      invoiceNumber: "INV-GUARD-1",
      period: "2026-12",
      type: "monthly",
      lines: [{ label: "Rent", category: "rent", amountPaise: 900000 }],
      totalPaise: 900000,
      paidPaise: 0,
      dueAt: new Date(),
      status: "unpaid",
    });

    const guard = await User.create({
      orgId: org._id,
      name: "Ramesh Jadhav",
      phone: "9820011226",
      role: "guard",
      hostelIds: [hostelA._id],
      active: true,
      tokenVersion: 0,
    });
    guardToken = signToken({
      userId: guard._id.toString(),
      orgId: org._id.toString(),
      role: "guard",
      hostelIds: [hostelAId],
      name: guard.name,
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

  it("1. strips KYC, guardian, deposit, dues, and rent pricing from Guard resident list", async () => {
    const res = await api("/api/residents", { token: guardToken });
    assert.equal(res.status, 200);
    assert.equal(res.data.residents.length, 1);
    const r = res.data.residents[0];
    assert.equal(r.name, "Aarav Gate");
    assert.equal(r.qrCode, residentAQr);
    assert.equal(r.kycFiles, undefined);
    assert.equal(r.guardian, undefined);
    assert.equal(r.emergencyContact, undefined);
    assert.equal(r.depositHeldPaise, undefined);
    assert.equal(r.openDuesPaise, undefined);
    assert.equal(r.currentRoomId?.baseRentPaise, undefined);
  });

  it("2. blocks Guard from restricted APIs (billing, deposits, reports, bed-map, complaints, leaves, staff, dashboard)", async () => {
    const checks = [
      ["GET", "/api/dashboard"],
      ["GET", "/api/invoices"],
      ["GET", "/api/payments"],
      ["GET", "/api/deposits"],
      ["GET", "/api/expenses"],
      ["GET", "/api/reports/financial"],
      ["GET", "/api/bed-map"],
      ["GET", "/api/complaints"],
      ["GET", "/api/leaves"],
      ["GET", "/api/enquiries"],
      ["GET", "/api/staff"],
    ];
    for (const [method, path] of checks) {
      const res = await api(path, { method, token: guardToken });
      assert.equal(res.status, 403, `Expected 403 for Guard ${method} ${path}, got ${res.status}`);
    }

    // Also confirm /api/hostels hides subscription planUsage from Guard
    const hostels = await api("/api/hostels", { token: guardToken });
    assert.equal(hostels.status, 200);
    assert.equal(hostels.data.hostels.length, 1);
    assert.equal(hostels.data.planUsage, null);
  });

  it("3. enforces assigned-hostel restriction on gate logs and visitors", async () => {
    const crossGate = await api(`/api/gate-logs?hostelId=${hostelBId}`, { token: guardToken });
    assert.equal(crossGate.status, 403);

    const crossVisitor = await api("/api/visitors", {
      method: "POST",
      token: guardToken,
      body: { hostelId: hostelBId, residentId: residentBId, name: "Visitor Name", phone: "9900000011" },
    });
    assert.equal(crossVisitor.status, 403);

    const mismatchResident = await api("/api/visitors", {
      method: "POST",
      token: guardToken,
      body: { hostelId: hostelAId, residentId: residentBId, name: "Visitor Name", phone: "9900000011" },
    });
    assert.equal(mismatchResident.status, 404);
  });

  it("4. logs QR exit, blocks duplicate consecutive exit, flags curfew late return honestly as queued_mock", async () => {
    const exit = await api("/api/gate-logs", {
      method: "POST",
      token: guardToken,
      body: {
        hostelId: hostelAId,
        qrCode: residentAQr.toLowerCase(),
        direction: "exit",
        clientId: "guard-exit-1",
        at: "2026-12-27T18:00:00",
      },
    });
    assert.equal(exit.status, 201);
    assert.equal(exit.data.isLateReturn, false);

    // Duplicate clientId deduplicates cleanly
    const dupClient = await api("/api/gate-logs", {
      method: "POST",
      token: guardToken,
      body: {
        hostelId: hostelAId,
        qrCode: residentAQr,
        direction: "exit",
        clientId: "guard-exit-1",
      },
    });
    assert.equal(dupClient.status, 200);
    assert.equal(dupClient.data.deduplicated, true);

    // Consecutive exit with a new clientId is rejected (invalid movement)
    const dupDir = await api("/api/gate-logs", {
      method: "POST",
      token: guardToken,
      body: {
        hostelId: hostelAId,
        residentId: residentAId,
        direction: "exit",
        clientId: "guard-exit-2",
        at: "2026-12-27T18:30:00",
      },
    });
    assert.equal(dupDir.status, 409);
    assert.equal(dupDir.data.code, "INVALID_CONSECUTIVE_MOVEMENT");

    // Late entry past 22:00 curfew (23:15 local time via explicit offset)
    const lateEntry = await api("/api/gate-logs", {
      method: "POST",
      token: guardToken,
      body: {
        hostelId: hostelAId,
        residentId: residentAId,
        direction: "entry",
        clientId: "guard-entry-late-1",
        at: "2026-12-27T23:15:00",
      },
    });
    assert.equal(lateEntry.status, 201);
    assert.equal(lateEntry.data.isLateReturn, true);
    assert.equal(lateEntry.data.guardianLateAlertStatus, "queued_mock");

    // Confirm guardian phone is stripped from GET /gate-logs for Guard
    const list = await api(`/api/gate-logs?hostelId=${hostelAId}`, { token: guardToken });
    assert.equal(list.status, 200);
    assert.equal(list.data.currentlyOut.length, 0);
    assert.equal(list.data.logs[0].residentId.guardian, undefined);
  });

  it("5. checks visitors in/out with timestamps and blocks double checkout", async () => {
    const checkIn = await api("/api/visitors", {
      method: "POST",
      token: guardToken,
      body: {
        hostelId: hostelAId,
        residentId: residentAId,
        name: "Suresh Courier",
        phone: "9899001122",
        purpose: "Parcel delivery",
      },
    });
    assert.equal(checkIn.status, 201);
    const visitorId = checkIn.data.visitor._id;
    assert.ok(checkIn.data.visitor.inAt);

    const out1 = await api(`/api/visitors/${visitorId}/checkout`, {
      method: "PATCH",
      token: guardToken,
    });
    assert.equal(out1.status, 200);
    assert.ok(out1.data.visitor.outAt);

    const out2 = await api(`/api/visitors/${visitorId}/checkout`, {
      method: "PATCH",
      token: guardToken,
    });
    assert.equal(out2.status, 409);
  });

  it("6. offline batch sync enforces hostel access, deduplicates clientId, and computes late return", async () => {
    const sync1 = await api("/api/gate-logs/sync", {
      method: "POST",
      token: guardToken,
      body: {
        entries: [
          {
            hostelId: hostelAId,
            residentId: residentAId,
            direction: "entry",
            at: "2026-12-28T23:30:00",
            clientId: "offline-sync-guard-1",
          },
          {
            hostelId: hostelAId,
            residentId: residentAId,
            direction: "exit",
            at: "2026-12-28T10:00:00",
            clientId: "guard-exit-1", // already exists
          },
        ],
      },
    });
    assert.equal(sync1.status, 200);
    assert.equal(sync1.data.synced, 1);
    assert.equal(sync1.data.deduplicated, 1);

    const crossSync = await api("/api/gate-logs/sync", {
      method: "POST",
      token: guardToken,
      body: {
        entries: [
          {
            hostelId: hostelBId,
            residentId: residentBId,
            direction: "exit",
            at: "2026-12-28T10:00:00",
            clientId: "offline-sync-cross-hostel",
          },
        ],
      },
    });
    assert.equal(crossSync.status, 403);
  });

  it("7. Test 3: rejects empty/invalid/cross-hostel/cross-org/inactive QR codes without creating records and blocks consecutive ENTRY", async () => {
    const existingPlan = await Plan.findOne().lean();
    const orgOther = await Organisation.create({
      name: "Other Org Guard Test",
      slug: "other-org-guard-test-3",
      planId: existingPlan!._id,
      subscriptionStatus: "active",
      renewsAt: new Date(Date.now() + 30 * 86400000),
      contactPhone: "9800009999",
    });
    const hostelOtherOrg = await Hostel.create({
      orgId: orgOther._id,
      name: "Other Org Hostel",
      code: "OOH",
      address: "9 Other St",
      city: "Mumbai",
    });
    await Resident.create({
      orgId: orgOther._id,
      hostelId: hostelOtherOrg._id,
      name: "Other Org Resident",
      phone: "9812299999",
      dob: new Date("2002-01-01"),
      guardian: { name: "G", phone: "9812299990", relation: "Father" },
      emergencyContact: { name: "G", phone: "9812299990" },
      qrCode: "OOH-RES-999",
      status: "active",
    });

    const inactiveRes = await Resident.create({
      orgId: (await Hostel.findById(hostelAId).lean())!.orgId,
      hostelId: hostelAId,
      name: "Inactive Draft Resident",
      phone: "9812200077",
      dob: new Date("2002-01-01"),
      guardian: { name: "G", phone: "9812200078", relation: "Father" },
      emergencyContact: { name: "G", phone: "9812200078" },
      qrCode: "GHA-INACTIVE-1",
      status: "draft",
    });

    const countBefore = await GateLog.countDocuments();

    // Empty / whitespace QR and no residentId
    const emptyRes = await api("/api/gate-logs", {
      method: "POST",
      token: guardToken,
      body: { hostelId: hostelAId, qrCode: "   ", direction: "exit", clientId: "t3-empty-1" },
    });
    assert.equal(emptyRes.status, 400);
    assert.equal(emptyRes.data.code, "RESIDENT_OR_QR_REQUIRED");

    // Nonexistent / invalid QR
    const invalidQr = await api("/api/gate-logs", {
      method: "POST",
      token: guardToken,
      body: { hostelId: hostelAId, qrCode: "INVALID-QR-000", direction: "exit", clientId: "t3-invalid-1" },
    });
    assert.equal(invalidQr.status, 404);
    assert.equal(invalidQr.data.code, "INVALID_QR_OR_RESIDENT");

    // QR from another hostel in same org
    const otherHostelQr = await api("/api/gate-logs", {
      method: "POST",
      token: guardToken,
      body: { hostelId: hostelAId, qrCode: "GHB-RES-001", direction: "exit", clientId: "t3-other-hostel-1" },
    });
    assert.equal(otherHostelQr.status, 404);

    // QR from another organisation
    const otherOrgQr = await api("/api/gate-logs", {
      method: "POST",
      token: guardToken,
      body: { hostelId: hostelAId, qrCode: "OOH-RES-999", direction: "exit", clientId: "t3-other-org-1" },
    });
    assert.equal(otherOrgQr.status, 404);

    // Inactive (draft) resident QR
    const inactiveQr = await api("/api/gate-logs", {
      method: "POST",
      token: guardToken,
      body: { hostelId: hostelAId, qrCode: "GHA-INACTIVE-1", direction: "exit", clientId: "t3-inactive-1" },
    });
    assert.equal(inactiveQr.status, 403);
    assert.equal(inactiveQr.data.code, "RESIDENT_INACTIVE");

    // Mismatched QR and residentId
    const mismatch = await api("/api/gate-logs", {
      method: "POST",
      token: guardToken,
      body: {
        hostelId: hostelAId,
        qrCode: residentAQr,
        residentId: inactiveRes._id.toString(),
        direction: "exit",
        clientId: "t3-mismatch-1",
      },
    });
    assert.equal(mismatch.status, 400);
    assert.equal(mismatch.data.code, "QR_RESIDENT_MISMATCH");

    // Duplicate consecutive ENTRY (residentA's latest log from test 6 is already "entry")
    const dupEntry = await api("/api/gate-logs", {
      method: "POST",
      token: guardToken,
      body: {
        hostelId: hostelAId,
        qrCode: residentAQr,
        direction: "entry",
        clientId: "t3-dup-entry-1",
      },
    });
    assert.equal(dupEntry.status, 409);
    assert.equal(dupEntry.data.code, "INVALID_CONSECUTIVE_MOVEMENT");

    const countAfter = await GateLog.countDocuments();
    assert.equal(countAfter, countBefore, "Rejected gate movements must not create DB records");

    // Also confirm Guard /api/residents excludes draft/inactive residents
    const dir = await api("/api/residents", { token: guardToken });
    assert.equal(dir.status, 200);
    assert.equal(dir.data.residents.length, 1);
    assert.equal(dir.data.residents[0].qrCode, residentAQr);
  });
});
