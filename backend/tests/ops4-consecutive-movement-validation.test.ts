/**
 * OPS-4: Consecutive Gate Entry/Exit Validation
 * 
 * Integration tests for consecutive gate movement validation.
 * Tests both live submissions (POST /gate-logs) and offline batch sync (POST /gate-logs/sync).
 * 
 * Requirements verified:
 * 1. Prevent consecutive EXIT and consecutive ENTRY movements
 * 2. Validate in both normal and offline sync
 * 3. Process chronologically and handle delayed offline records
 * 4. Prevent duplicates using clientId
 * 5. Clear error messages
 * 6. Accurate sync counts
 * 7. Preserve historical records and RBAC
 */

import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "http";
import mongoose from "mongoose";
import { createApp } from "../src/app";
import {
  Bed,
  GateLog,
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
let residentName = "";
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

describe("OPS-4: Consecutive Gate Movement Validation", () => {
  before(async () => {
    process.env.NODE_ENV = "test";
    process.env.MONGODB_URI = "mongodb://127.0.0.1:27017/hostel_saas_ops4_test";
    process.env.JWT_SECRET = "isolated-ops4-test-secret";

    await mongoose.connect(process.env.MONGODB_URI);
    await mongoose.connection.dropDatabase();

    // Create test data
    const plan = await Plan.create({
      code: "growth",
      name: "Growth",
      priceMonthlyPaise: 199900,
      bedLimit: 50,
      hostelLimit: 3,
      features: ["All"],
    });

    const org = await Organisation.create({
      name: "OPS-4 Test Org",
      slug: "ops4-test",
      planId: plan._id,
      subscriptionStatus: "active",
      renewsAt: new Date(Date.now() + 30 * 86400000),
      contactPhone: "9800000001",
    });
    orgId = org._id.toString();

    const hostel = await Hostel.create({
      orgId: org._id,
      name: "Test Hostel",
      code: "TH01",
      address: "Test Address",
      city: "Test City",
      curfewTime: "22:00",
    });
    hostelId = hostel._id.toString();

    const room = await Room.create({
      orgId: org._id,
      hostelId: hostel._id,
      floor: 1,
      number: "101",
      sharing: 2,
      baseRentPaise: 900000,
    });

    const bed = await Bed.create({
      orgId: org._id,
      hostelId: hostel._id,
      roomId: room._id,
      label: "A",
      status: "occupied",
    });

    const activeResident = await Resident.create({
      orgId: org._id,
      hostelId: hostel._id,
      name: "Test Resident OPS4",
      phone: "9800000001",
      dob: new Date("2000-01-01"),
      gender: "male",
      status: "active",
      currentBedId: bed._id,
      currentRoomId: room._id,
      qrCode: "OPS4TEST001",
      guardian: { name: "Guardian", phone: "9800000001", relation: "Parent" },
      emergencyContact: { name: "Emergency", phone: "9800000001" },
      foodIncluded: true,
    });
    residentId = activeResident._id.toString();
    residentName = activeResident.name;

    const guardUser = await User.create({
      orgId: org._id,
      name: "Guard Test",
      phone: "9800000002",
      role: "guard",
      hostelIds: [hostel._id],
      active: true,
    });
    guardToken = signToken({
      userId: guardUser._id.toString(),
      orgId: org._id.toString(),
      role: "guard",
      hostelIds: [hostelId],
      name: guardUser.name,
      tokenVersion: 0,
    });

    // Start server
    const app = createApp();
    server = app.listen(0);
    baseUrl = `http://127.0.0.1:${(server.address() as any).port}`;
  });

  after(async () => {
    if (server) await new Promise((r) => server.close(r));
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  });

  describe("POST /gate-logs - Live Movement Validation", () => {
    it("Test 1: Should allow first ENTRY movement (no prior log)", async () => {
      const { status, data } = await api("/api/gate-logs", {
        method: "POST",
        token: guardToken,
        body: {
          hostelId,
          residentId,
          direction: "entry",
          clientId: "test-entry-1",
        },
      });
      assert.strictEqual(status, 201, `Expected 201, got ${status}`);
      assert.strictEqual(data.log?.direction, "entry");
    });

    it("Test 2: Should allow EXIT after ENTRY (alternating)", async () => {
      const { status, data } = await api("/api/gate-logs", {
        method: "POST",
        token: guardToken,
        body: {
          hostelId,
          residentId,
          direction: "exit",
          clientId: "test-exit-1",
        },
      });
      assert.strictEqual(status, 201, `Expected 201, got ${status}`);
      assert.strictEqual(data.log?.direction, "exit");
    });

    it("Test 3: Should REJECT consecutive EXIT (409 INVALID_CONSECUTIVE_MOVEMENT)", async () => {
      const { status, data } = await api("/api/gate-logs", {
        method: "POST",
        token: guardToken,
        body: {
          hostelId,
          residentId,
          direction: "exit",
          clientId: "test-exit-2",
        },
      });
      assert.strictEqual(status, 409, `Expected 409, got ${status}`);
      assert.strictEqual(data.code, "INVALID_CONSECUTIVE_MOVEMENT");
      assert.match(data.error, /already marked as OUT/);
    });

    it("Test 4: Should allow ENTRY after EXIT (alternating)", async () => {
      const { status } = await api("/api/gate-logs", {
        method: "POST",
        token: guardToken,
        body: {
          hostelId,
          residentId,
          direction: "entry",
          clientId: "test-entry-2",
        },
      });
      assert.strictEqual(status, 201, `Expected 201, got ${status}`);
    });

    it("Test 5: Should REJECT consecutive ENTRY (409 INVALID_CONSECUTIVE_MOVEMENT)", async () => {
      const { status, data } = await api("/api/gate-logs", {
        method: "POST",
        token: guardToken,
        body: {
          hostelId,
          residentId,
          direction: "entry",
          clientId: "test-entry-3",
        },
      });
      assert.strictEqual(status, 409, `Expected 409, got ${status}`);
      assert.strictEqual(data.code, "INVALID_CONSECUTIVE_MOVEMENT");
      assert.match(data.error, /already marked as IN/);
    });

    it("Test 6: Should handle delayed offline record (uses recorded timestamp)", async () => {
      // Record entry at 10:00 with current time
      const earlyTime = new Date(Date.now() - 3600000).toISOString();
      const { status } = await api("/api/gate-logs", {
        method: "POST",
        token: guardToken,
        body: {
          hostelId,
          residentId,
          direction: "exit",
          at: earlyTime,
          clientId: "test-delayed-exit",
        },
      });
      // Should be allowed because recorded time is in the past
      assert.strictEqual(status, 201, `Expected 201 for delayed record, got ${status}`);
    });

    it("Test 7: Should prevent duplicate with same clientId (idempotency)", async () => {
      const clientId = "test-idempotent-123";
      
      // First submission
      const res1 = await api("/api/gate-logs", {
        method: "POST",
        token: guardToken,
        body: {
          hostelId,
          residentId,
          direction: "entry",
          clientId,
        },
      });
      assert.strictEqual(res1.status, 201);

      // Second submission with same clientId
      const res2 = await api("/api/gate-logs", {
        method: "POST",
        token: guardToken,
        body: {
          hostelId,
          residentId,
          direction: "entry",
          clientId,
        },
      });
      assert.strictEqual(res2.status, 200, "Duplicate should return 200 (deduped)");
      assert.strictEqual(res2.data.deduplicated, true);
    });
  });

  describe("POST /gate-logs/sync - Offline Batch Validation", () => {
    it("Test 8: Should sync alternating movements in correct chronological order", async () => {
      // Create new resident for clean batch testing
      const room2 = await Room.create({
        orgId,
        hostelId,
        floor: 2,
        number: "201",
        sharing: 2,
        baseRentPaise: 900000,
      });
      const bed2 = await Bed.create({
        orgId,
        hostelId,
        roomId: room2._id,
        label: "A",
        status: "occupied",
      });
      const resident2 = await Resident.create({
        orgId,
        hostelId,
        name: "Resident 2",
        phone: "9800000003",
        dob: new Date("2000-01-01"),
        gender: "male",
        status: "active",
        currentBedId: bed2._id,
        currentRoomId: room2._id,
        qrCode: "OPS4TEST002",
        guardian: { name: "Guardian", phone: "9800000003", relation: "Parent" },
        emergencyContact: { name: "Emergency", phone: "9800000003" },
        foodIncluded: true,
      });

      const baseTime = new Date("2024-01-01T10:00:00Z");
      const entries = [
        {
          hostelId,
          residentId: resident2._id.toString(),
          direction: "exit",
          at: new Date(baseTime.getTime() + 1800000).toISOString(), // 10:30
          clientId: "batch-exit-2",
        },
        {
          hostelId,
          residentId: resident2._id.toString(),
          direction: "entry",
          at: baseTime.toISOString(), // 10:00
          clientId: "batch-entry-1",
        },
        {
          hostelId,
          residentId: resident2._id.toString(),
          direction: "exit",
          at: new Date(baseTime.getTime() + 900000).toISOString(), // 10:15
          clientId: "batch-exit-1",
        },
      ];

      const { status, data } = await api("/api/gate-logs/sync", {
        method: "POST",
        token: guardToken,
        body: { entries },
      });

      assert.strictEqual(status, 200, `Expected 200, got ${status}`);
      // Should process chronologically: ENTRY(10:00) ✓, EXIT(10:15) ✓, EXIT(10:30) ✗
      assert.strictEqual(data.synced, 2, `Expected 2 synced, got ${data.synced}`);
      assert.strictEqual(data.rejected, 1, `Expected 1 rejected, got ${data.rejected}`);
      assert.strictEqual(data.deduplicated, 0);
    });

    it("Test 9: Should reject consecutive movements even when out of order", async () => {
      const room3 = await Room.create({
        orgId,
        hostelId,
        floor: 3,
        number: "301",
        sharing: 2,
        baseRentPaise: 900000,
      });
      const bed3 = await Bed.create({
        orgId,
        hostelId,
        roomId: room3._id,
        label: "A",
        status: "occupied",
      });
      const resident3 = await Resident.create({
        orgId,
        hostelId,
        name: "Resident 3",
        phone: "9800000004",
        dob: new Date("2000-01-01"),
        gender: "male",
        status: "active",
        currentBedId: bed3._id,
        currentRoomId: room3._id,
        qrCode: "OPS4TEST003",
        guardian: { name: "Guardian", phone: "9800000004", relation: "Parent" },
        emergencyContact: { name: "Emergency", phone: "9800000004" },
        foodIncluded: true,
      });

      const baseTime = new Date("2024-01-02T10:00:00Z");
      const entries = [
        {
          hostelId,
          residentId: resident3._id.toString(),
          direction: "exit",
          at: new Date(baseTime.getTime() + 600000).toISOString(), // 10:10
          clientId: "batch-exit-3",
        },
        {
          hostelId,
          residentId: resident3._id.toString(),
          direction: "exit",
          at: baseTime.toISOString(), // 10:00 (but submitted after 10:10)
          clientId: "batch-exit-4",
        },
      ];

      const { status, data } = await api("/api/gate-logs/sync", {
        method: "POST",
        token: guardToken,
        body: { entries },
      });

      assert.strictEqual(status, 200);
      // After sorting: EXIT(10:00) ✓, EXIT(10:10) ✗
      assert.strictEqual(data.synced, 1);
      assert.strictEqual(data.rejected, 1);
    });

    it("Test 10: Should deduplicate entries with same clientId during sync", async () => {
      const room4 = await Room.create({
        orgId,
        hostelId,
        floor: 4,
        number: "401",
        sharing: 2,
        baseRentPaise: 900000,
      });
      const bed4 = await Bed.create({
        orgId,
        hostelId,
        roomId: room4._id,
        label: "A",
        status: "occupied",
      });
      const resident4 = await Resident.create({
        orgId,
        hostelId,
        name: "Resident 4",
        phone: "9800000005",
        dob: new Date("2000-01-01"),
        gender: "male",
        status: "active",
        currentBedId: bed4._id,
        currentRoomId: room4._id,
        qrCode: "OPS4TEST004",
        guardian: { name: "Guardian", phone: "9800000005", relation: "Parent" },
        emergencyContact: { name: "Emergency", phone: "9800000005" },
        foodIncluded: true,
      });

      const clientId = "batch-dedup-123";
      
      // First sync
      const sync1 = await api("/api/gate-logs/sync", {
        method: "POST",
        token: guardToken,
        body: {
          entries: [
            {
              hostelId,
              residentId: resident4._id.toString(),
              direction: "entry",
              at: new Date().toISOString(),
              clientId,
            },
          ],
        },
      });
      assert.strictEqual(sync1.status, 200);
      assert.strictEqual(sync1.data.synced, 1);

      // Second sync with same clientId
      const sync2 = await api("/api/gate-logs/sync", {
        method: "POST",
        token: guardToken,
        body: {
          entries: [
            {
              hostelId,
              residentId: resident4._id.toString(),
              direction: "entry",
              at: new Date().toISOString(),
              clientId,
            },
          ],
        },
      });
      assert.strictEqual(sync2.status, 200);
      assert.strictEqual(sync2.data.deduplicated, 1, "Should be deduplicated");
      assert.strictEqual(sync2.data.synced, 0);
    });

    it("Test 11: Should return accurate sync counts for mixed batch", async () => {
      const room5 = await Room.create({
        orgId,
        hostelId,
        floor: 5,
        number: "501",
        sharing: 2,
        baseRentPaise: 900000,
      });
      const bed5 = await Bed.create({
        orgId,
        hostelId,
        roomId: room5._id,
        label: "A",
        status: "occupied",
      });
      const resident5 = await Resident.create({
        orgId,
        hostelId,
        name: "Resident 5",
        phone: "9800000006",
        dob: new Date("2000-01-01"),
        gender: "male",
        status: "active",
        currentBedId: bed5._id,
        currentRoomId: room5._id,
        qrCode: "OPS4TEST005",
        guardian: { name: "Guardian", phone: "9800000006", relation: "Parent" },
        emergencyContact: { name: "Emergency", phone: "9800000006" },
        foodIncluded: true,
      });

      const baseTime = new Date();
      const knownGoodClientId = "batch-known-good";
      
      // Pre-sync this one to deduplicate it
      await api("/api/gate-logs/sync", {
        method: "POST",
        token: guardToken,
        body: {
          entries: [
            {
              hostelId,
              residentId: resident5._id.toString(),
              direction: "entry",
              at: baseTime.toISOString(),
              clientId: knownGoodClientId,
            },
          ],
        },
      });

      // Now sync a batch with:
      // - 1 entry (will be synced)
      // - 1 exit (will be synced - valid alternation)
      // - 1 exit (will be rejected - consecutive)
      // - 1 duplicate (will be deduped - same clientId)
      const { status, data } = await api("/api/gate-logs/sync", {
        method: "POST",
        token: guardToken,
        body: {
          entries: [
            {
              hostelId,
              residentId: resident5._id.toString(),
              direction: "entry",
              at: new Date(baseTime.getTime() + 60000).toISOString(),
              clientId: "batch-mix-1",
            },
            {
              hostelId,
              residentId: resident5._id.toString(),
              direction: "exit",
              at: new Date(baseTime.getTime() + 120000).toISOString(),
              clientId: "batch-mix-2",
            },
            {
              hostelId,
              residentId: resident5._id.toString(),
              direction: "exit",
              at: new Date(baseTime.getTime() + 180000).toISOString(),
              clientId: "batch-mix-3",
            },
            {
              hostelId,
              residentId: resident5._id.toString(),
              direction: "entry",
              at: baseTime.toISOString(),
              clientId: knownGoodClientId, // Duplicate
            },
          ],
        },
      });

      assert.strictEqual(status, 200);
      assert.strictEqual(data.synced + data.deduplicated + data.rejected, data.total, "Counts must sum to total");
      assert.strictEqual(data.deduplicated, 1, "Expected 1 deduplicated");
      assert.strictEqual(data.rejected, 1, "Expected 1 rejected");
    });

    it("Test 12: Should validate across DB and in-batch state together", async () => {
      const room6 = await Room.create({
        orgId,
        hostelId,
        floor: 6,
        number: "601",
        sharing: 2,
        baseRentPaise: 900000,
      });
      const bed6 = await Bed.create({
        orgId,
        hostelId,
        roomId: room6._id,
        label: "A",
        status: "occupied",
      });
      const resident6 = await Resident.create({
        orgId,
        hostelId,
        name: "Resident 6",
        phone: "9800000007",
        dob: new Date("2000-01-01"),
        gender: "male",
        status: "active",
        currentBedId: bed6._id,
        currentRoomId: room6._id,
        qrCode: "OPS4TEST006",
        guardian: { name: "Guardian", phone: "9800000007", relation: "Parent" },
        emergencyContact: { name: "Emergency", phone: "9800000007" },
        foodIncluded: true,
      });

      // Create a DB log: EXIT at time T
      const dbTime = new Date("2024-01-03T10:00:00Z");
      await GateLog.create({
        orgId,
        hostelId,
        residentId: resident6._id,
        direction: "exit",
        at: dbTime,
        guardId: (await User.findOne({ role: "guard" }))!._id,
        clientId: "db-exit-1",
        method: "qr",
      });

      // Now sync batch with ENTRY then EXIT
      // ENTRY should be synced (different from DB EXIT)
      // EXIT should be rejected (same as DB EXIT)
      const batchTime = new Date(dbTime.getTime() + 60000);
      const { status, data } = await api("/api/gate-logs/sync", {
        method: "POST",
        token: guardToken,
        body: {
          entries: [
            {
              hostelId,
              residentId: resident6._id.toString(),
              direction: "entry",
              at: new Date(batchTime.getTime() + 60000).toISOString(),
              clientId: "batch-db-test-1",
            },
            {
              hostelId,
              residentId: resident6._id.toString(),
              direction: "exit",
              at: new Date(batchTime.getTime() + 120000).toISOString(),
              clientId: "batch-db-test-2",
            },
          ],
        },
      });

      assert.strictEqual(status, 200);
      assert.strictEqual(data.synced, 1, "ENTRY should sync, EXIT should reject");
      assert.strictEqual(data.rejected, 1);
    });
  });

  describe("Hostel Isolation & RBAC", () => {
    it("Test 13: Should maintain hostel isolation in validation", async () => {
      // Create second hostel and resident
      const hostel2 = await Hostel.create({
        orgId,
        name: "Test Hostel 2",
        code: "TH02",
        address: "Test Address 2",
        city: "Test City 2",
        curfewTime: "23:00",
      });

      const room7 = await Room.create({
        orgId,
        hostelId: hostel2._id,
        floor: 1,
        number: "101",
        sharing: 2,
        baseRentPaise: 900000,
      });
      const bed7 = await Bed.create({
        orgId,
        hostelId: hostel2._id,
        roomId: room7._id,
        label: "A",
        status: "occupied",
      });
      const resident7 = await Resident.create({
        orgId,
        hostelId: hostel2._id,
        name: "Resident 7",
        phone: "9800000008",
        dob: new Date("2000-01-01"),
        gender: "male",
        status: "active",
        currentBedId: bed7._id,
        currentRoomId: room7._id,
        qrCode: "OPS4TEST007",
        guardian: { name: "Guardian", phone: "9800000008", relation: "Parent" },
        emergencyContact: { name: "Emergency", phone: "9800000008" },
        foodIncluded: true,
      });

      // Try to record gate for hostel2 resident using hostel1 ID - should fail
      const { status } = await api("/api/gate-logs", {
        method: "POST",
        token: guardToken,
        body: {
          hostelId, // Wrong hostel
          residentId: resident7._id.toString(),
          direction: "entry",
          clientId: "isolation-test",
        },
      });

      assert.ok(status !== 201, "Should reject resident from different hostel");
    });
  });

  describe("Historical Records & State Preservation", () => {
    it("Test 14: Should preserve all historical gate logs despite validation rejections", async () => {
      const room8 = await Room.create({
        orgId,
        hostelId,
        floor: 8,
        number: "801",
        sharing: 2,
        baseRentPaise: 900000,
      });
      const bed8 = await Bed.create({
        orgId,
        hostelId,
        roomId: room8._id,
        label: "A",
        status: "occupied",
      });
      const resident8 = await Resident.create({
        orgId,
        hostelId,
        name: "Resident 8",
        phone: "9800000009",
        dob: new Date("2000-01-01"),
        gender: "male",
        status: "active",
        currentBedId: bed8._id,
        currentRoomId: room8._id,
        qrCode: "OPS4TEST008",
        guardian: { name: "Guardian", phone: "9800000009", relation: "Parent" },
        emergencyContact: { name: "Emergency", phone: "9800000009" },
        foodIncluded: true,
      });

      // Record entry
      await api("/api/gate-logs", {
        method: "POST",
        token: guardToken,
        body: {
          hostelId,
          residentId: resident8._id.toString(),
          direction: "entry",
          clientId: "hist-entry",
        },
      });

      // Record exit (valid)
      await api("/api/gate-logs", {
        method: "POST",
        token: guardToken,
        body: {
          hostelId,
          residentId: resident8._id.toString(),
          direction: "exit",
          clientId: "hist-exit",
        },
      });

      // Try invalid consecutive exit (rejected)
      await api("/api/gate-logs", {
        method: "POST",
        token: guardToken,
        body: {
          hostelId,
          residentId: resident8._id.toString(),
          direction: "exit",
          clientId: "hist-invalid",
        },
      });

      // Check all logs exist
      const logs = await GateLog.find({ residentId: resident8._id }).lean();
      assert.strictEqual(logs.length, 2, "Should have 2 valid logs (rejected not created)");
      assert.deepStrictEqual(
        logs.map((l) => l.direction).sort(),
        ["entry", "exit"],
        "Should have one entry and one exit"
      );
    });
  });
});


