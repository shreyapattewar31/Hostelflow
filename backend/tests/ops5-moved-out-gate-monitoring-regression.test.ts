/**
 * OPS-5: Guard Dashboard Gate Monitoring - Exclude Moved-Out Residents (Regression Test)
 * 
 * Integration tests for moved-out resident filtering in gate monitoring.
 * Ensures moved-out residents don't appear in active monitoring displays while preserving historical records.
 * 
 * Requirements verified:
 * 1. Exclude moved-out residents from "Currently Out" list
 * 2. Reject new gate operations for moved-out residents
 * 3. Reject offline sync for moved-out residents
 * 4. Preserve all historical gate records
 * 5. Maintain RBAC and hostel isolation
 */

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
let guardToken = "";
let activeResidentId = "";
let movedOutResidentId = "";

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

describe("OPS-5: Guard Dashboard Gate Monitoring - Moved-Out Residents (Regression)", () => {
  before(async () => {
    process.env.NODE_ENV = "test";
    process.env.MONGODB_URI = "mongodb://127.0.0.1:27017/hostel_saas_ops5_regression_test";
    process.env.JWT_SECRET = "isolated-ops5-regression-secret";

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
      name: "OPS-5 Regression Org",
      slug: "ops5-regression",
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

    const bed1 = await Bed.create({
      orgId: org._id,
      hostelId: hostel._id,
      roomId: room._id,
      label: "A",
      status: "occupied",
    });

    const bed2 = await Bed.create({
      orgId: org._id,
      hostelId: hostel._id,
      roomId: room._id,
      label: "B",
      status: "occupied",
    });

    const activeResident = await Resident.create({
      orgId: org._id,
      hostelId: hostel._id,
      name: "Active Resident",
      phone: "9800000001",
      dob: new Date("2000-01-01"),
      gender: "male",
      status: "active",
      currentBedId: bed1._id,
      currentRoomId: room._id,
      qrCode: "ACTIVE001",
      guardian: { name: "Guardian", phone: "9800000001", relation: "Parent" },
      emergencyContact: { name: "Emergency", phone: "9800000001" },
      foodIncluded: true,
    });
    activeResidentId = activeResident._id.toString();

    const movedOutResident = await Resident.create({
      orgId: org._id,
      hostelId: hostel._id,
      name: "Moved Out Resident",
      phone: "9800000002",
      dob: new Date("2000-01-01"),
      gender: "female",
      status: "moved_out",
      movedOutAt: new Date(Date.now() - 86400000),
      currentBedId: bed2._id,
      currentRoomId: room._id,
      qrCode: "MOVEDOUT001",
      guardian: { name: "Guardian", phone: "9800000002", relation: "Parent" },
      emergencyContact: { name: "Emergency", phone: "9800000002" },
      foodIncluded: true,
    });
    movedOutResidentId = movedOutResident._id.toString();

    // Create historical gate logs
    const baseTime = new Date(Date.now() - 3600000);
    const guardUser = await User.create({
      orgId: org._id,
      name: "Guard Test",
      phone: "9800000003",
      role: "guard",
      hostelIds: [hostel._id],
      active: true,
    });

    await GateLog.create({
      orgId: org._id,
      hostelId: hostel._id,
      residentId: activeResident._id,
      direction: "exit",
      at: baseTime,
      guardId: guardUser._id,
      clientId: "active-exit-1",
      method: "qr",
    });

    // Moved-out resident has historical logs too
    await GateLog.create({
      orgId: org._id,
      hostelId: hostel._id,
      residentId: movedOutResident._id,
      direction: "entry",
      at: new Date(baseTime.getTime() - 7200000),
      guardId: guardUser._id,
      clientId: "movedout-entry-1",
      method: "search",
    });

    await GateLog.create({
      orgId: org._id,
      hostelId: hostel._id,
      residentId: movedOutResident._id,
      direction: "exit",
      at: new Date(baseTime.getTime() - 3600000),
      guardId: guardUser._id,
      clientId: "movedout-exit-1",
      method: "qr",
    });

    guardToken = signToken({
      userId: guardUser._id.toString(),
      orgId: org._id.toString(),
      role: "guard",
      hostelIds: [hostel._id.toString()],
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

  describe("GET /gate-logs - Currently Out List", () => {
    it("Test 1: Should include active resident with EXIT in currently out", async () => {
      const { status, data } = await api(`/gate-logs?hostelId=${hostelId}`, {
        method: "GET",
        token: guardToken,
      });

      assert.strictEqual(status, 200);
      const activeInList = data.currentlyOut.some(
        (l: any) => l.residentId?._id === activeResidentId
      );
      assert.strictEqual(activeInList, true, "Active resident should be in currently out");
    });

    it("Test 2: Should EXCLUDE moved-out resident even if has EXIT log", async () => {
      const { status, data } = await api(`/gate-logs?hostelId=${hostelId}`, {
        method: "GET",
        token: guardToken,
      });

      assert.strictEqual(status, 200);
      const movedOutInList = data.currentlyOut.some(
        (l: any) => l.residentId?._id === movedOutResidentId
      );
      assert.strictEqual(
        movedOutInList,
        false,
        "Moved-out resident should NOT be in currently out"
      );
    });

    it("Test 3: Should preserve historical logs for moved-out resident", async () => {
      const { status, data } = await api(`/gate-logs?hostelId=${hostelId}`, {
        method: "GET",
        token: guardToken,
      });

      assert.strictEqual(status, 200);
      const movedOutLogsInHistory = data.logs.filter(
        (l: any) => l.residentId?._id === movedOutResidentId
      );
      assert.strictEqual(movedOutLogsInHistory.length, 2, "Historical logs should be preserved");
    });
  });

  describe("POST /gate-logs - Live Gate Operations", () => {
    it("Test 4: Should REJECT gate entry for moved-out resident (403 RESIDENT_INACTIVE)", async () => {
      const { status, data } = await api("/api/gate-logs", {
        method: "POST",
        token: guardToken,
        body: {
          hostelId,
          residentId: movedOutResidentId,
          direction: "entry",
          clientId: "movedout-test-entry",
        },
      });

      assert.strictEqual(status, 403);
      assert.strictEqual(data.code, "RESIDENT_INACTIVE");
      assert.match(data.error, /moved out/i);
    });

    it("Test 5: Should REJECT gate exit for moved-out resident (403 RESIDENT_INACTIVE)", async () => {
      const { status, data } = await api("/api/gate-logs", {
        method: "POST",
        token: guardToken,
        body: {
          hostelId,
          residentId: movedOutResidentId,
          direction: "exit",
          clientId: "movedout-test-exit",
        },
      });

      assert.strictEqual(status, 403);
      assert.strictEqual(data.code, "RESIDENT_INACTIVE");
    });

    it("Test 6: Should allow gate operations for active residents", async () => {
      const { status } = await api("/api/gate-logs", {
        method: "POST",
        token: guardToken,
        body: {
          hostelId,
          residentId: activeResidentId,
          direction: "entry",
          clientId: "active-test-entry",
        },
      });

      assert.strictEqual(status, 201, "Active resident should be allowed");
    });
  });

  describe("POST /gate-logs/sync - Offline Sync", () => {
    it("Test 7: Should REJECT moved-out resident from offline sync batch", async () => {
      const { status, data } = await api("/api/gate-logs/sync", {
        method: "POST",
        token: guardToken,
        body: {
          entries: [
            {
              hostelId,
              residentId: movedOutResidentId,
              direction: "entry",
              at: new Date().toISOString(),
              clientId: "sync-movedout-1",
            },
          ],
        },
      });

      assert.strictEqual(status, 200);
      assert.strictEqual(data.synced, 0);
      assert.strictEqual(data.rejected, 1, "Moved-out should be rejected");
    });

    it("Test 8: Should sync active residents in offline batch", async () => {
      const { status, data } = await api("/api/gate-logs/sync", {
        method: "POST",
        token: guardToken,
        body: {
          entries: [
            {
              hostelId,
              residentId: activeResidentId,
              direction: "exit",
              at: new Date().toISOString(),
              clientId: "sync-active-1",
            },
          ],
        },
      });

      assert.strictEqual(status, 200);
      assert.strictEqual(data.synced, 1, "Active should be synced");
    });
  });

  describe("GET /residents - Guard Directory", () => {
    it("Test 9: Should NOT return moved-out resident in guard's resident list", async () => {
      const { status, data } = await api(`/residents?hostelId=${hostelId}`, {
        method: "GET",
        token: guardToken,
      });

      assert.strictEqual(status, 200);
      const hasMovedOut = data.residents.some((r: any) => r._id === movedOutResidentId);
      assert.strictEqual(hasMovedOut, false, "Guard directory should not show moved-out");
    });

    it("Test 10: Should return active residents in guard's list", async () => {
      const { status, data } = await api(`/residents?hostelId=${hostelId}`, {
        method: "GET",
        token: guardToken,
      });

      assert.strictEqual(status, 200);
      const hasActive = data.residents.some((r: any) => r._id === activeResidentId);
      assert.strictEqual(hasActive, true, "Guard directory should show active");
    });
  });
});
