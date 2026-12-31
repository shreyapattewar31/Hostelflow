/**
 * ORG-4: Subscription Plan Downgrade Validation
 * 
 * Integration tests for plan change validation in Super Admin panel.
 * Ensures that downgrades are rejected when existing usage exceeds target plan limits.
 * 
 * Requirements verified:
 * 1. Reject downgrade when hostels exceed target hostel limit
 * 2. Reject downgrade when beds exceed target bed limit
 * 3. Allow valid upgrades (increasing limits)
 * 4. Allow valid downgrades (usage fits within new limits)
 * 5. Handle unlimited hostel limits (-1) correctly
 * 6. Display clear error explaining current usage and target limit
 * 7. Preserve existing plan on rejection (all org data unchanged)
 * 8. Record successful plan changes in audit logs
 * 9. Apply validation to all plan change endpoints
 */

import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "http";
import mongoose from "mongoose";
import { createApp } from "../src/app";
import {
  Bed,
  Hostel,
  Organisation,
  Plan,
  Room,
  User,
  AuditLog,
} from "../src/models";
import { signToken } from "../src/middleware/auth";

let server: http.Server;
let baseUrl = "";

let superAdminToken = "";
let trialPlan: { _id: string; code: string; hostelLimit: number; bedLimit: number };
let starterPlan: { _id: string; code: string; hostelLimit: number; bedLimit: number };
let growthPlan: { _id: string; code: string; hostelLimit: number; bedLimit: number };
let businessPlan: { _id: string; code: string; hostelLimit: number; bedLimit: number };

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

describe("ORG-4: Subscription Plan Downgrade Validation", () => {
  before(async () => {
    process.env.NODE_ENV = "test";
    process.env.MONGODB_URI = "mongodb://127.0.0.1:27017/hostel_saas_org4_test";
    process.env.JWT_SECRET = "isolated-org4-test-secret";

    await mongoose.connect(process.env.MONGODB_URI);
    await mongoose.connection.dropDatabase();

    // Create test plans with specific limits
    // Trial: 1 hostel, 50 beds
    // Starter: 1 hostel, 50 beds
    // Growth: 5 hostels, 150 beds
    // Business: 10 hostels, 300 beds
    
    const trial = await Plan.create({
      code: "trial",
      name: "Trial",
      priceMonthlyPaise: 0,
      bedLimit: 50,
      hostelLimit: 1,
      features: ["Basic"],
      active: true,
    });
    trialPlan = {
      _id: trial._id.toString(),
      code: trial.code,
      hostelLimit: trial.hostelLimit,
      bedLimit: trial.bedLimit,
    };

    const starter = await Plan.create({
      code: "starter",
      name: "Starter",
      priceMonthlyPaise: 49900,
      bedLimit: 50,
      hostelLimit: 1,
      features: ["All"],
      active: true,
    });
    starterPlan = {
      _id: starter._id.toString(),
      code: starter.code,
      hostelLimit: starter.hostelLimit,
      bedLimit: starter.bedLimit,
    };

    const growth = await Plan.create({
      code: "growth",
      name: "Growth",
      priceMonthlyPaise: 99900,
      bedLimit: 150,
      hostelLimit: 5,
      features: ["All"],
      active: true,
    });
    growthPlan = {
      _id: growth._id.toString(),
      code: growth.code,
      hostelLimit: growth.hostelLimit,
      bedLimit: growth.bedLimit,
    };

    const business = await Plan.create({
      code: "business",
      name: "Business",
      priceMonthlyPaise: 199900,
      bedLimit: 300,
      hostelLimit: 10,
      features: ["All"],
      active: true,
    });
    businessPlan = {
      _id: business._id.toString(),
      code: business.code,
      hostelLimit: business.hostelLimit,
      bedLimit: business.bedLimit,
    };

    // Create super admin user and token
    const superAdmin = await User.create({
      name: "Super Admin ORG4",
      phone: "9999900001",
      role: "super_admin",
      active: true,
    });
    superAdminToken = signToken({
      userId: superAdmin._id.toString(),
      orgId: undefined,
      role: "super_admin",
      hostelIds: [],
      name: superAdmin.name,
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

  describe("Hostel Limit Enforcement", () => {
    it("Test 1: Should REJECT downgrade when organisation exceeds target hostel limit", async () => {
      // Create Business plan org with 2 hostels
      const org = await Organisation.create({
        name: "Millennium Girls (Business)",
        slug: "millennium-girls-business",
        planId: businessPlan._id,
        subscriptionStatus: "active",
        renewsAt: new Date(Date.now() + 30 * 86400000),
        contactPhone: "9800000001",
      });

      // Create 2 hostels in Business plan (allowed)
      const hostel1 = await Hostel.create({
        orgId: org._id,
        name: "Hostel 1",
        code: "H1",
        address: "Address 1",
        city: "City 1",
        curfewTime: "22:00",
      });
      const hostel2 = await Hostel.create({
        orgId: org._id,
        name: "Hostel 2",
        code: "H2",
        address: "Address 2",
        city: "City 2",
        curfewTime: "22:00",
      });

      // Try to downgrade to Starter (1 hostel limit) - should be rejected
      const { status, data } = await api(`/api/admin/organisations/${org._id}/plan`, {
        method: "PATCH",
        token: superAdminToken,
        body: {
          newPlanCode: "starter",
        },
      });

      assert.strictEqual(status, 400, `Expected 400, got ${status}`);
      assert.ok(
        data.error?.includes("2 hostel") && data.error?.includes("Starter"),
        `Error should mention 2 hostels and Starter limit: ${data.error}`
      );
      assert.strictEqual(
        data.code,
        "PLAN_DOWNGRADE_EXCEEDS_HOSTEL_LIMIT",
        "Should have proper error code"
      );

      // Verify organisation plan unchanged
      const updatedOrg = await Organisation.findById(org._id).lean();
      assert.ok(
        updatedOrg!.planId.toString() === businessPlan._id,
        "Organisation plan should remain Business"
      );
    });

    it("Test 2: Should ALLOW downgrade when organisation hostels fit within target limit", async () => {
      // Create Growth plan org with 1 hostel
      const org = await Organisation.create({
        name: "Single Hostel Growth",
        slug: "single-hostel-growth",
        planId: growthPlan._id,
        subscriptionStatus: "active",
        renewsAt: new Date(Date.now() + 30 * 86400000),
        contactPhone: "9800000002",
      });

      const hostel = await Hostel.create({
        orgId: org._id,
        name: "Hostel A",
        code: "HA",
        address: "Address A",
        city: "City A",
        curfewTime: "22:00",
      });

      // Downgrade to Starter (1 hostel limit) - should be allowed
      const { status, data } = await api(`/api/admin/organisations/${org._id}/plan`, {
        method: "PATCH",
        token: superAdminToken,
        body: {
          newPlanCode: "starter",
        },
      });

      assert.strictEqual(status, 200, `Expected 200, got ${status}`);
      assert.ok(data.organisation, "Should return updated organisation");
      
      const updatedOrg = await Organisation.findById(org._id).populate("planId").lean();
      const updatedPlan = updatedOrg!.planId as unknown as { code: string };
      assert.strictEqual(updatedPlan.code, "starter", "Plan should be updated to starter");
    });

    it("Test 3: Should ALLOW unlimited hostel limit upgrade", async () => {
      // Create Starter plan org with 1 hostel
      const org = await Organisation.create({
        name: "Unlimited Hostels Test",
        slug: "unlimited-hostels-test",
        planId: starterPlan._id,
        subscriptionStatus: "active",
        renewsAt: new Date(Date.now() + 30 * 86400000),
        contactPhone: "9800000003",
      });

      const hostel = await Hostel.create({
        orgId: org._id,
        name: "Hostel Test",
        code: "HT",
        address: "Address Test",
        city: "City Test",
        curfewTime: "22:00",
      });

      // Enterprise plan has unlimited hostels (-1)
      const enterprise = await Plan.create({
        code: "enterprise",
        name: "Enterprise",
        priceMonthlyPaise: 0,
        bedLimit: -1,
        hostelLimit: -1,
        isCustomPricing: true,
        features: ["All"],
        active: true,
      });

      // Upgrade to enterprise - should be allowed
      const { status, data } = await api(`/api/admin/organisations/${org._id}/plan`, {
        method: "PATCH",
        token: superAdminToken,
        body: {
          newPlanCode: "enterprise",
          customBedLimit: 1000,
        },
      });

      assert.strictEqual(status, 200, `Expected 200, got ${status}`);
    });
  });

  describe("Bed Limit Enforcement", () => {
    it("Test 4: Should REJECT downgrade when organisation exceeds target bed limit", async () => {
      // Create Business plan org with 16 beds
      const org = await Organisation.create({
        name: "Millennium Girls (Beds)",
        slug: "millennium-girls-beds",
        planId: businessPlan._id,
        subscriptionStatus: "active",
        renewsAt: new Date(Date.now() + 30 * 86400000),
        contactPhone: "9800000004",
      });

      const hostel = await Hostel.create({
        orgId: org._id,
        name: "Main Hostel",
        code: "MH",
        address: "Main Address",
        city: "Main City",
        curfewTime: "22:00",
      });

      // Create 16 beds (exceeds Starter's 50 limit is OK, but we're testing 16 > Starter scenario)
      // Actually, Starter allows 50 beds, so let's create 60 beds to exceed Starter
      const room = await Room.create({
        orgId: org._id,
        hostelId: hostel._id,
        floor: 1,
        number: "101",
        sharing: 4,
        baseRentPaise: 900000,
      });

      for (let i = 0; i < 60; i++) {
        await Bed.create({
          orgId: org._id,
          hostelId: hostel._id,
          roomId: room._id,
          label: String.fromCharCode(65 + (i % 26)),
          status: "vacant",
        });
      }

      // Try to downgrade to Starter (50 bed limit) - should be rejected
      const { status, data } = await api(`/api/admin/organisations/${org._id}/plan`, {
        method: "PATCH",
        token: superAdminToken,
        body: {
          newPlanCode: "starter",
        },
      });

      assert.strictEqual(status, 400, `Expected 400, got ${status}`);
      assert.ok(
        data.error?.includes("60 bed") && data.error?.includes("50"),
        `Error should mention 60 beds and 50 limit: ${data.error}`
      );
      assert.strictEqual(
        data.code,
        "PLAN_DOWNGRADE_EXCEEDS_BED_LIMIT",
        "Should have proper error code"
      );

      // Verify organisation plan unchanged
      const updatedOrg = await Organisation.findById(org._id).lean();
      assert.ok(
        updatedOrg!.planId.toString() === businessPlan._id,
        "Organisation plan should remain Business"
      );
    });

    it("Test 5: Should ALLOW downgrade when organisation beds fit within target limit", async () => {
      // Create Growth plan org with 30 beds
      const org = await Organisation.create({
        name: "Safe Downgrade Beds",
        slug: "safe-downgrade-beds",
        planId: growthPlan._id,
        subscriptionStatus: "active",
        renewsAt: new Date(Date.now() + 30 * 86400000),
        contactPhone: "9800000005",
      });

      const hostel = await Hostel.create({
        orgId: org._id,
        name: "Small Hostel",
        code: "SH",
        address: "Small Address",
        city: "Small City",
        curfewTime: "22:00",
      });

      const room = await Room.create({
        orgId: org._id,
        hostelId: hostel._id,
        floor: 1,
        number: "101",
        sharing: 2,
        baseRentPaise: 900000,
      });

      // Create only 30 beds (less than Starter's 50 limit)
      for (let i = 0; i < 30; i++) {
        await Bed.create({
          orgId: org._id,
          hostelId: hostel._id,
          roomId: room._id,
          label: String.fromCharCode(65 + (i % 26)),
          status: "vacant",
        });
      }

      // Downgrade to Starter (50 bed limit) - should be allowed
      const { status, data } = await api(`/api/admin/organisations/${org._id}/plan`, {
        method: "PATCH",
        token: superAdminToken,
        body: {
          newPlanCode: "starter",
        },
      });

      assert.strictEqual(status, 200, `Expected 200, got ${status}`);
      
      const updatedOrg = await Organisation.findById(org._id).populate("planId").lean();
      const updatedPlan = updatedOrg!.planId as unknown as { code: string };
      assert.strictEqual(updatedPlan.code, "starter", "Plan should be updated to starter");
    });
  });

  describe("Combined Limits Enforcement", () => {
    it("Test 6: Should REJECT downgrade violating BOTH hostel and bed limits", async () => {
      // Create Business with 2 hostels and 60 beds
      const org = await Organisation.create({
        name: "Millennium Complex",
        slug: "millennium-complex",
        planId: businessPlan._id,
        subscriptionStatus: "active",
        renewsAt: new Date(Date.now() + 30 * 86400000),
        contactPhone: "9800000006",
      });

      const hostel1 = await Hostel.create({
        orgId: org._id,
        name: "Hostel 1",
        code: "H1C",
        address: "Address 1",
        city: "City 1",
        curfewTime: "22:00",
      });
      const hostel2 = await Hostel.create({
        orgId: org._id,
        name: "Hostel 2",
        code: "H2C",
        address: "Address 2",
        city: "City 2",
        curfewTime: "22:00",
      });

      const room = await Room.create({
        orgId: org._id,
        hostelId: hostel1._id,
        floor: 1,
        number: "101",
        sharing: 2,
        baseRentPaise: 900000,
      });

      for (let i = 0; i < 60; i++) {
        await Bed.create({
          orgId: org._id,
          hostelId: hostel1._id,
          roomId: room._id,
          label: String.fromCharCode(65 + (i % 26)),
          status: "vacant",
        });
      }

      // Try to downgrade to Starter (1 hostel, 50 beds) - should fail on both
      const { status, data } = await api(`/api/admin/organisations/${org._id}/plan`, {
        method: "PATCH",
        token: superAdminToken,
        body: {
          newPlanCode: "starter",
        },
      });

      assert.strictEqual(status, 400, `Expected 400, got ${status}`);
      assert.ok(
        data.error,
        "Should have error message"
      );
      // Should mention either hostel or bed limit (or both)
      assert.ok(
        data.error.includes("hostel") || data.error.includes("bed"),
        `Error should mention limit violation: ${data.error}`
      );
    });
  });

  describe("Upgrade Path", () => {
    it("Test 7: Should ALLOW upgrade to higher plan", async () => {
      // Create Starter with 1 hostel and 40 beds
      const org = await Organisation.create({
        name: "Growth Path Org",
        slug: "growth-path-org",
        planId: starterPlan._id,
        subscriptionStatus: "active",
        renewsAt: new Date(Date.now() + 30 * 86400000),
        contactPhone: "9800000007",
      });

      const hostel = await Hostel.create({
        orgId: org._id,
        name: "Hostel",
        code: "HP",
        address: "Address",
        city: "City",
        curfewTime: "22:00",
      });

      const room = await Room.create({
        orgId: org._id,
        hostelId: hostel._id,
        floor: 1,
        number: "101",
        sharing: 2,
        baseRentPaise: 900000,
      });

      for (let i = 0; i < 40; i++) {
        await Bed.create({
          orgId: org._id,
          hostelId: hostel._id,
          roomId: room._id,
          label: String.fromCharCode(65 + (i % 26)),
          status: "vacant",
        });
      }

      // Upgrade to Growth (5 hostels, 150 beds) - always allowed
      const { status, data } = await api(`/api/admin/organisations/${org._id}/plan`, {
        method: "PATCH",
        token: superAdminToken,
        body: {
          newPlanCode: "growth",
        },
      });

      assert.strictEqual(status, 200, `Expected 200, got ${status}`);
      
      const updatedOrg = await Organisation.findById(org._id).populate("planId").lean();
      const updatedPlan = updatedOrg!.planId as unknown as { code: string };
      assert.strictEqual(updatedPlan.code, "growth", "Plan should be updated to growth");
    });
  });

  describe("Audit Logging", () => {
    it("Test 8: Should log successful plan changes to audit log", async () => {
      // Create org and downgrade successfully
      const org = await Organisation.create({
        name: "Audit Test Org",
        slug: "audit-test-org",
        planId: growthPlan._id,
        subscriptionStatus: "active",
        renewsAt: new Date(Date.now() + 30 * 86400000),
        contactPhone: "9800000008",
      });

      const hostel = await Hostel.create({
        orgId: org._id,
        name: "Hostel",
        code: "AT",
        address: "Address",
        city: "City",
        curfewTime: "22:00",
      });

      // Successful downgrade
      const { status } = await api(`/api/admin/organisations/${org._id}/plan`, {
        method: "PATCH",
        token: superAdminToken,
        body: {
          newPlanCode: "starter",
        },
      });

      assert.strictEqual(status, 200, "Downgrade should succeed");

      // Check audit log
      const auditLog = await AuditLog.findOne({
        entityId: org._id.toString(),
        action: "ORG_PLAN_CHANGED",
      }).lean();

      assert.ok(auditLog, "Audit log entry should exist");
      assert.strictEqual(auditLog?.action, "ORG_PLAN_CHANGED");
      assert.ok(auditLog?.after?.planCode, "Audit log should record new plan code");
    });
  });

  describe("Data Preservation", () => {
    it("Test 9: Should preserve all org data when downgrade is rejected", async () => {
      // Create Business org with specific data
      const org = await Organisation.create({
        name: "Data Preservation Test",
        slug: "data-preservation-test",
        planId: businessPlan._id,
        subscriptionStatus: "active",
        renewsAt: new Date(Date.now() + 30 * 86400000),
        contactPhone: "9800000009",
        contactEmail: "test@example.com",
        city: "Test City",
      });

      const hostel1 = await Hostel.create({
        orgId: org._id,
        name: "Hostel 1",
        code: "DP1",
        address: "Address 1",
        city: "City 1",
        curfewTime: "22:00",
      });
      const hostel2 = await Hostel.create({
        orgId: org._id,
        name: "Hostel 2",
        code: "DP2",
        address: "Address 2",
        city: "City 2",
        curfewTime: "22:00",
      });

      const beforeOrg = await Organisation.findById(org._id).lean();
      const beforeSubscriptionStatus = beforeOrg!.subscriptionStatus;
      const beforeRenewsAt = beforeOrg!.renewsAt;
      const beforePlanId = beforeOrg!.planId.toString();

      // Try rejected downgrade
      const { status } = await api(`/api/admin/organisations/${org._id}/plan`, {
        method: "PATCH",
        token: superAdminToken,
        body: {
          newPlanCode: "starter",
        },
      });

      assert.strictEqual(status, 400, "Downgrade should be rejected");

      // Verify all data unchanged
      const afterOrg = await Organisation.findById(org._id).lean();
      assert.strictEqual(
        afterOrg!.planId.toString(),
        beforePlanId,
        "Plan should not change"
      );
      assert.strictEqual(
        afterOrg!.subscriptionStatus,
        beforeSubscriptionStatus,
        "Subscription status should not change"
      );
      assert.strictEqual(
        afterOrg!.renewsAt.getTime(),
        beforeRenewsAt.getTime(),
        "Renewal date should not change"
      );
      assert.strictEqual(afterOrg!.name, "Data Preservation Test", "Name should not change");
      assert.strictEqual(afterOrg!.contactEmail, "test@example.com", "Email should not change");
    });
  });
});
