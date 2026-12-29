import dotenv from "dotenv";
dotenv.config();

// Process REDIS_URL from .env: strip "redis-cli -u " prefix
let redisUrl = process.env.REDIS_URL || "";
if (redisUrl) {
  redisUrl = redisUrl.replace(/^redis-cli\s+-u\s+/i, "");
}

import { describe, it, before, after, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import http from "http";
import mongoose, { Types } from "mongoose";
import { createApp } from "../src/app";
import { hashInviteToken } from "../src/routes/staff";
import { Plan, Organisation, Hostel, User, StaffInvitation, Room, Bed } from "../src/models";
import { signToken } from "../src/middleware/auth";
import { getCapturedEmailInvitationLinks, resetCapturedEmailInvitationLinks } from "../src/services/emailService";
import { connectRedis, disconnectRedis, isRedisReady } from "../src/config/redis";
import { getOtpService, resetOtpServiceForTests } from "../src/services/otpService";
import Redis from "ioredis";

let server: http.Server;
let baseUrl = "";
let redisClient: Redis | null = null;

let orgAId = "";
let orgBId = "";
let hostelAId = "";
let hostelBId = "";
let ownerAId = "";
let ownerAToken = "";
let persistedInviteToken = "";

function tokenFromInviteLink(link: string): string {
  const url = new URL(link);
  const token = url.searchParams.get("token");
  assert.ok(token, "Invitation link must contain a token");
  return token;
}

async function api(
  path: string,
  options: { method?: string; token?: string; body?: unknown; headers?: Record<string, string> } = {}
) {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...(options.headers || {}),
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

describe("Phase 1C – Hostel Management, Staff Invitation and RBAC", () => {
  before(async () => {
    process.env.NODE_ENV = "test";
    process.env.MONGODB_URI = "mongodb://127.0.0.1:27017/hostel_saas_phase1c_test";
    process.env.JWT_SECRET = "isolated-phase1c-test-jwt-secret";
    process.env.REDIS_URL = redisUrl;
    process.env.OTP_HMAC_SECRET = "test-only-otp-hmac-secret-32chars-min";
    process.env.OTP_EXPIRY_SECONDS = "300";
    process.env.OTP_MAX_ATTEMPTS = "5";
    process.env.OTP_RESEND_COOLDOWN_SECONDS = "60";
    process.env.SMS_PROVIDER = "mock";
    process.env.MSG91_AUTH_KEY = "";
    process.env.MSG91_TEMPLATE_ID = "";
    process.env.MSG91_SENDER_ID = "";

    await mongoose.connect(process.env.MONGODB_URI!);
    await mongoose.connection.dropDatabase();

    redisClient = new Redis(redisUrl);
    await connectRedis();
    if (!isRedisReady()) {
      throw new Error("Redis is not ready for tests");
    }

    const plan = await Plan.create({
      code: "trial",
      name: "Trial",
      priceMonthlyPaise: 0,
      bedLimit: 50,
      hostelLimit: 1,
      features: ["All"],
    });

    const orgA = await Organisation.create({
      name: "Org A Phase1C",
      slug: "org-a-phase1c-test",
      planId: plan._id,
      subscriptionStatus: "trial",
      renewsAt: new Date(Date.now() + 14 * 86400000),
      contactPhone: "9100000001",
    });
    const orgB = await Organisation.create({
      name: "Org B Phase1C",
      slug: "org-b-phase1c-test",
      planId: plan._id,
      subscriptionStatus: "active",
      renewsAt: new Date(Date.now() + 30 * 86400000),
      contactPhone: "9200000001",
    });
    orgAId = orgA._id.toString();
    orgBId = orgB._id.toString();

    const hostelA = await Hostel.create({
      orgId: orgA._id,
      name: "Hostel A",
      code: "HA1",
      address: "Addr A",
      city: "Pune",
    });
    const hostelB = await Hostel.create({
      orgId: orgB._id,
      name: "Hostel B",
      code: "HB1",
      address: "Addr B",
      city: "Mumbai",
    });
    hostelAId = hostelA._id.toString();
    hostelBId = hostelB._id.toString();

    const ownerA = await User.create({
      orgId: orgA._id,
      name: "Owner A",
      phone: "9100000001",
      role: "owner",
      hostelIds: [hostelA._id],
      active: true,
    });

    ownerAId = ownerA._id.toString();
    ownerAToken = signToken({
      userId: ownerA._id.toString(),
      orgId: orgAId,
      role: "owner",
      name: "Owner A",
      phone: ownerA.phone,
      hostelIds: [hostelAId],
      tokenVersion: 0,
    });

    const app = createApp();
    server = app.listen(0);
    const addr = server.address() as { port: number };
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  after(async () => {
    if (server) server.close();
    if (redisClient) {
      await redisClient.flushdb();
      await redisClient.quit();
    }
    await disconnectRedis();
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
    resetOtpServiceForTests();
  });

  beforeEach(() => {
    resetCapturedEmailInvitationLinks();
  });

  afterEach(async () => {
    if (redisClient) {
      const keys = await redisClient.keys("hms:otp:*");
      if (keys.length > 0) await redisClient.del(...keys);
    }
  });

  /* ==================== Hostel Management ==================== */

  it("1. lists hostels scoped to the caller's organisation", async () => {
    const res = await api("/api/hostels", { token: ownerAToken });
    assert.equal(res.status, 200);
    assert.ok(Array.isArray(res.data.hostels));
    assert.equal(res.data.hostels.length, 1);
    assert.equal(res.data.hostels[0].orgId, orgAId);
  });

  it("2. creates a hostel (Owner only)", async () => {
    // Create a growth-plan org that allows multiple hostels
    const growthPlan = await Plan.create({
      code: "growth-phase1c",
      name: "Growth",
      priceMonthlyPaise: 149900,
      bedLimit: 200,
      hostelLimit: 5,
      features: ["All"],
      active: true,
    });
    const growthOrg = await Organisation.create({
      name: "Growth Org Phase1C",
      slug: "growth-org-phase1c-test",
      planId: growthPlan._id,
      subscriptionStatus: "active",
      renewsAt: new Date(Date.now() + 30 * 86400000),
      contactPhone: "9300000001",
    });
    const growthOrgOwner = await User.create({
      orgId: growthOrg._id,
      name: "Growth Owner",
      phone: "9300000002",
      role: "owner",
      hostelIds: [],
      active: true,
    });
    const growthToken = signToken({
      userId: growthOrgOwner._id.toString(),
      orgId: growthOrg._id.toString(),
      role: "owner",
      name: "Growth Owner",
      phone: growthOrgOwner.phone,
      hostelIds: [],
    });

    const res = await api(
      "/api/hostels",
      {
        method: "POST",
        token: growthToken,
        body: {
          name: "New Hostel",
          code: "NH2",
          address: "123 Street",
          city: "Delhi",
          type: "coed",
        },
      }
    );
    assert.equal(res.status, 201);
    assert.equal(res.data.hostel.name, "New Hostel");
    assert.equal(res.data.hostel.code, "NH2");
    assert.equal(res.data.hostel.orgId, growthOrg._id.toString());
  });

  it("3. rejects hostel creation when at plan hostel limit", async () => {
    // Org A is on trial with hostelLimit=1, already has Hostel A
    const res = await api(
      "/api/hostels",
      {
        method: "POST",
        token: ownerAToken,
        body: {
          name: "Third Hostel",
          code: "NH3",
          address: "456 Street",
          city: "Bangalore",
          type: "coed",
        },
      }
    );
    assert.equal(res.status, 403);
    assert.ok(res.data.error.includes("limit"));
  });

  it("4. updates hostel details (Owner only)", async () => {
    const hostel = await Hostel.create({
      orgId: new Types.ObjectId(orgAId),
      name: "Updatable Hostel",
      code: "UPD1",
      address: "Old Address",
      city: "Pune",
    });

    const res = await api(
      `/api/hostels/${hostel._id}`,
      {
        method: "PATCH",
        token: ownerAToken,
        body: { name: "Updated Hostel Name", city: "Mumbai" },
      }
    );
    assert.equal(res.status, 200);
    assert.equal(res.data.hostel.name, "Updated Hostel Name");
    assert.equal(res.data.hostel.city, "Mumbai");
  });

  it("5. rejects hostel update from another organisation", async () => {
    const hostel = await Hostel.create({
      orgId: new Types.ObjectId(orgBId),
      name: "Org B Hostel",
      code: "ORGB1",
      address: "Addr",
      city: "Mumbai",
    });

    const res = await api(
      `/api/hostels/${hostel._id}`,
      {
        method: "PATCH",
        token: ownerAToken,
        body: { name: "Hacked Name" },
      }
    );
    assert.equal(res.status, 404);
  });

  it("6. deactivates (soft deletes) a hostel with no occupied beds", async () => {
    const hostel = await Hostel.create({
      orgId: new Types.ObjectId(orgAId),
      name: "Deletable Hostel",
      code: "DEL1",
      address: "Addr",
      city: "Pune",
    });

    const res = await api(`/api/hostels/${hostel._id}`, {
      method: "DELETE",
      token: ownerAToken,
    });
    assert.equal(res.status, 200);
    assert.equal(res.data.message, "Hostel deactivated.");

    const deleted = await Hostel.findById(hostel._id);
    assert.ok(deleted!.deleted);
  });

  it("7. rejects deactivation of hostel with occupied beds", async () => {
    const hostel = await Hostel.create({
      orgId: new Types.ObjectId(orgAId),
      name: "Occupied Hostel",
      code: "OCC1",
      address: "Addr",
      city: "Pune",
    });
    // Create an occupied bed
    const room = await new (require("../src/models").Room)({
      orgId: new Types.ObjectId(orgAId),
      hostelId: hostel._id,
      floor: 1,
      number: "101",
      sharing: 2,
      baseRentPaise: 500000,
    }).save();
    await new (require("../src/models").Bed)({
      orgId: new Types.ObjectId(orgAId),
      hostelId: hostel._id,
      roomId: room._id,
      label: "A",
      status: "occupied",
      currentResidentId: new Types.ObjectId(),
    }).save();

    const res = await api(`/api/hostels/${hostel._id}`, {
      method: "DELETE",
      token: ownerAToken,
    });
    assert.equal(res.status, 409);
  });

  /* ==================== Staff Invitation ==================== */

  it("8. invites staff (Owner only) by email and persists the emailed token hash", async () => {
    const res = await api(
      "/api/staff/invite",
      {
        method: "POST",
        token: ownerAToken,
        body: {
          name: "Warden Jane",
          email: "jane@example.com",
          phone: "9100000010",
          role: "warden",
          hostelIds: [hostelAId],
        },
      }
    );
    assert.equal(res.status, 201);
    assert.ok(res.data.invitation.id);
    assert.equal(res.data.invitation.email, "jane@example.com");
    assert.equal(res.data.invitation.role, "warden");

    const links = getCapturedEmailInvitationLinks();
    assert.equal(links.length, 1, "Expected exactly one invitation email");
    const invitedToken = tokenFromInviteLink(links[0]);
    persistedInviteToken = invitedToken;

    const invitation = await StaffInvitation.findById(res.data.invitation.id);
    assert.ok(invitation);
    assert.equal(invitation.tokenHash, hashInviteToken(invitedToken));
    assert.equal(invitation.deliveryChannels?.email?.sent, true);
    assert.ok(invitation.deliveryChannels?.email?.messageId);
    assert.ok(invitation.expiresAt > new Date());
  });

  it("8b. verifies invitation metadata publicly without exposing hashes", async () => {
    const res = await api(`/api/staff/invite/verify?token=${encodeURIComponent(persistedInviteToken)}`);
    assert.equal(res.status, 200);
    assert.equal(res.data.invitation.email, "jane@example.com");
    assert.equal(res.data.invitation.role, "warden");
    assert.equal(res.data.invitation.organisationName, "Org A Phase1C");
    assert.equal(res.data.invitation.tokenHash, undefined);
  });

  it("9. rejects duplicate pending invitation for same email", async () => {
    const res = await api(
      "/api/staff/invite",
      {
        method: "POST",
        token: ownerAToken,
        body: {
          name: "Warden Jane Duplicate",
          email: "jane@example.com",
          phone: "9100000011",
          role: "warden",
          hostelIds: [hostelAId],
        },
      }
    );
    assert.equal(res.status, 409);
  });

  it("10. lists pending invitations (Owner only)", async () => {
    const res = await api("/api/staff/invitations", { token: ownerAToken });
    assert.equal(res.status, 200);
    assert.ok(Array.isArray(res.data.invitations));
    assert.ok(res.data.invitations.length >= 1);
    assert.equal(res.data.invitations[0].email, "jane@example.com");
    assert.equal(res.data.invitations[0].token, undefined);
    assert.equal(res.data.invitations[0].tokenHash, undefined);
    assert.equal(res.data.invitations[0].deliveryChannels?.email?.sent, true);
    assert.ok(res.data.invitations[0].deliveryChannels?.email?.messageId);
  });

  it("11. accepts invitation (public endpoint, no auth)", async () => {
    const res = await api(
      "/api/staff/invite/accept",
      {
        method: "POST",
        body: { token: persistedInviteToken, password: "SecurePass123" },
      }
    );
    assert.equal(res.status, 201);
    assert.equal(res.data.user.role, "warden");
    assert.equal(res.data.user.phone, "9100000010");

    // Invitation should be marked accepted (looked up by SHA-256 hash)
    const invitation = await StaffInvitation.findOne({ tokenHash: hashInviteToken(persistedInviteToken) });
    assert.ok(invitation!.accepted);
    assert.ok(invitation!.usedAt);
  });

  it("12. rejects expired invitation", async () => {
    // Create an expired invitation directly using hashed token
    await StaffInvitation.create({
      orgId: new Types.ObjectId(orgAId),
      hostelIds: [new Types.ObjectId(hostelAId)],
      email: "expired@example.com",
      phone: "9100000012",
      name: "Expired User",
      role: "guard",
      tokenHash: hashInviteToken("expired-token-123"),
      accepted: false,
      expiresAt: new Date(Date.now() - 86400000), // 1 day ago
    });

    const verifyRes = await api("/api/staff/invite/verify?token=expired-token-123");
    assert.equal(verifyRes.status, 410);

    const res = await api(
      "/api/staff/invite/accept",
      {
        method: "POST",
        body: { token: "expired-token-123", password: "SecurePass123" },
      }
    );
    assert.equal(res.status, 410);
    assert.ok(res.data.error.includes("expired"));
  });

  it("12b. allows re-inviting an email whose previous invitation expired", async () => {
    const res = await api("/api/staff/invite", {
      method: "POST",
      token: ownerAToken,
      body: {
        name: "Expired User Retry",
        email: "expired@example.com",
        phone: "9100000099",
        role: "guard",
        hostelIds: [hostelAId],
      },
    });
    assert.equal(res.status, 201);
  });

  it("13. rejects reuse of already accepted invitation", async () => {
    const res = await api(
      "/api/staff/invite/accept",
      {
        method: "POST",
        body: { token: persistedInviteToken, password: "SecurePass123" },
      }
    );
    assert.equal(res.status, 404);
  });

  it("14. resend rotates token, invalidates the old link and accepts the new emailed link (Accountant login)", async () => {
    const oldToken = "resend-token-123";
    const newInvite = await StaffInvitation.create({
      orgId: new Types.ObjectId(orgAId),
      hostelIds: [new Types.ObjectId(hostelAId)],
      email: "resend@example.com",
      phone: "9100000013",
      name: "Resend User",
      role: "accountant",
      tokenHash: hashInviteToken(oldToken),
      accepted: false,
      expiresAt: new Date(Date.now() + 7 * 86400000),
      selectedChannels: ["email"],
      deliveryChannels: {
        email: { sent: true, sentAt: new Date() },
      },
    });

    const oldVerifyBefore = await api(`/api/staff/invite/verify?token=${encodeURIComponent(oldToken)}`);
    assert.equal(oldVerifyBefore.status, 200);

    const res = await api(
      `/api/staff/invitations/${newInvite._id}/resend`,
      {
        method: "POST",
        token: ownerAToken,
      }
    );
    assert.equal(res.status, 200);
    assert.ok(res.data.message.includes("re-sent"));
    assert.ok(res.data.deliveryChannels.email.success);

    const links = getCapturedEmailInvitationLinks();
    assert.ok(links.length >= 1, "Expected a resend email");
    const newToken = tokenFromInviteLink(links[links.length - 1]);
    assert.notEqual(newToken, oldToken);

    const updated = await StaffInvitation.findById(newInvite._id);
    assert.ok(updated!.deliveryChannels?.email?.sent);
    assert.equal(updated!.tokenHash, hashInviteToken(newToken));

    const oldVerifyAfter = await api(`/api/staff/invite/verify?token=${encodeURIComponent(oldToken)}`);
    assert.equal(oldVerifyAfter.status, 404);
    assert.equal(oldVerifyAfter.data.code, "INVITATION_NOT_FOUND");

    const newVerify = await api(`/api/staff/invite/verify?token=${encodeURIComponent(newToken)}`);
    assert.equal(newVerify.status, 200);
    assert.equal(newVerify.data.invitation.email, "resend@example.com");

    const oldAccept = await api("/api/staff/invite/accept", {
      method: "POST",
      body: { token: oldToken, password: "ResendPass123" },
    });
    assert.equal(oldAccept.status, 404);
    assert.equal(oldAccept.data.code, "INVITATION_NOT_FOUND");

    const newAccept = await api("/api/staff/invite/accept", {
      method: "POST",
      body: { token: newToken, password: "ResendPass123" },
    });
    assert.equal(newAccept.status, 201);
    assert.equal(newAccept.data.user.role, "accountant");
    assert.equal(newAccept.data.user.phone, "9100000013");

    const accepted = await StaffInvitation.findById(newInvite._id);
    assert.ok(accepted!.accepted);
    assert.ok(accepted!.usedAt);

    const loginRes = await api("/api/auth/login", {
      method: "POST",
      body: { phone: "9100000013", password: "ResendPass123" },
    });
    assert.equal(loginRes.status, 200);
    assert.equal(loginRes.data.user.role, "accountant");
  });

  it("15. revokes invitation (Owner only) and rejects invalid/cross-org IDs", async () => {
    const badRes = await api("/api/staff/invitations/not-an-object-id", {
      method: "DELETE",
      token: ownerAToken,
    });
    assert.equal(badRes.status, 400);

    const orgBInvite = await StaffInvitation.create({
      orgId: new Types.ObjectId(orgBId),
      hostelIds: [new Types.ObjectId(hostelBId)],
      email: "orgb-inv@example.com",
      phone: "9200000099",
      name: "Org B Invitee",
      role: "guard",
      tokenHash: hashInviteToken("orgb-invite-token"),
      accepted: false,
      expiresAt: new Date(Date.now() + 7 * 86400000),
    });
    const crossRes = await api(`/api/staff/invitations/${orgBInvite._id}`, {
      method: "DELETE",
      token: ownerAToken,
    });
    assert.equal(crossRes.status, 404);

    const toRevoke = await StaffInvitation.create({
      orgId: new Types.ObjectId(orgAId),
      hostelIds: [new Types.ObjectId(hostelAId)],
      email: "revoke@example.com",
      phone: "9100000014",
      name: "Revoke User",
      role: "guard",
      tokenHash: hashInviteToken("revoke-token-123"),
      accepted: false,
      expiresAt: new Date(Date.now() + 7 * 86400000),
    });

    const res = await api(`/api/staff/invitations/${toRevoke._id}`, {
      method: "DELETE",
      token: ownerAToken,
    });
    assert.equal(res.status, 200);

    const gone = await StaffInvitation.findById(toRevoke._id);
    assert.ok(!gone);
  });

  /* ==================== Staff Management ==================== */

  it("16. lists staff (Owner, Warden, Accountant)", async () => {
    // Create a staff user directly for listing
    await User.create({
      orgId: new Types.ObjectId(orgAId),
      name: "Listed Staff",
      phone: "9100000015",
      role: "accountant",
      hostelIds: [new Types.ObjectId(hostelAId)],
      active: true,
    });

    const res = await api("/api/staff", { token: ownerAToken });
    assert.equal(res.status, 200);
    assert.ok(Array.isArray(res.data.staff));
    assert.ok(res.data.staff.length >= 1);
  });

  it("17. updates staff role and hostels (Owner only)", async () => {
    const staff = await User.create({
      orgId: new Types.ObjectId(orgAId),
      name: "Editable Staff",
      phone: "9100000016",
      role: "guard",
      hostelIds: [new Types.ObjectId(hostelAId)],
      active: true,
    });

    const res = await api(
      `/api/staff/${staff._id}`,
      {
        method: "PATCH",
        token: ownerAToken,
        body: { role: "accountant", active: true },
      }
    );
    assert.equal(res.status, 200);
    assert.equal(res.data.staff.role, "accountant");
  });

  it("18. deactivates staff (Owner only)", async () => {
    const staff = await User.create({
      orgId: new Types.ObjectId(orgAId),
      name: "To Deactivate",
      phone: "9100000017",
      role: "guard",
      hostelIds: [new Types.ObjectId(hostelAId)],
      active: true,
    });

    const res = await api(
      `/api/staff/${staff._id}/deactivate`,
      {
        method: "POST",
        token: ownerAToken,
      }
    );
    assert.equal(res.status, 200);

    const deactivated = await User.findById(staff._id);
    assert.ok(!deactivated!.active);
  });

  it("19. reactivates staff (Owner only)", async () => {
    const staff = await User.create({
      orgId: new Types.ObjectId(orgAId),
      name: "To Reactivate",
      phone: "9100000018",
      role: "guard",
      hostelIds: [new Types.ObjectId(hostelAId)],
      active: false,
    });

    const res = await api(
      `/api/staff/${staff._id}/reactivate`,
      {
        method: "POST",
        token: ownerAToken,
      }
    );
    assert.equal(res.status, 200);

    const reactivated = await User.findById(staff._id);
    assert.ok(reactivated!.active);
  });

  it("20. rejects deactivating or demoting the only owner", async () => {
    const secondOwner = await User.create({
      orgId: new Types.ObjectId(orgAId),
      name: "Second Owner",
      phone: "9100000019",
      role: "owner",
      hostelIds: [new Types.ObjectId(hostelAId)],
      active: true,
    });

    const res2 = await api(
      `/api/staff/${secondOwner._id}/deactivate`,
      {
        method: "POST",
        token: ownerAToken,
      }
    );
    assert.equal(res2.status, 200);

    // Deactivating the sole remaining owner must return 403
    const res3 = await api(
      `/api/staff/${ownerAId}/deactivate`,
      {
        method: "POST",
        token: ownerAToken,
      }
    );
    assert.equal(res3.status, 403);

    // Demoting the sole remaining owner must return 403
    const res4 = await api(
      `/api/staff/${ownerAId}`,
      {
        method: "PATCH",
        token: ownerAToken,
        body: { role: "guard" },
      }
    );
    assert.equal(res4.status, 403);
  });

  /* ==================== RBAC & Tenant Isolation ==================== */

  it("21. rejects non-owner from creating staff invitation", async () => {
    const warden = await User.create({
      orgId: new Types.ObjectId(orgAId),
      name: "Warden Test",
      phone: "9100000020",
      role: "warden",
      hostelIds: [new Types.ObjectId(hostelAId)],
      active: true,
    });
    const wardenToken = signToken({
      userId: warden._id.toString(),
      orgId: orgAId,
      role: "warden",
      name: "Warden Test",
      phone: warden.phone,
      hostelIds: [hostelAId],
    });

    const res = await api(
      "/api/staff/invite",
      {
        method: "POST",
        token: wardenToken,
        body: {
          name: "Hacker",
          email: "hacker@example.com",
          phone: "9100000021",
          role: "guard",
          hostelIds: [hostelAId],
        },
      }
    );
    assert.equal(res.status, 403);
  });

  it("22. rejects staff from another org accessing hostel data", async () => {
    const orgBOwner = await User.create({
      orgId: new Types.ObjectId(orgBId),
      name: "Org B Owner",
      phone: "9200000002",
      role: "owner",
      hostelIds: [new Types.ObjectId(hostelBId)],
      active: true,
    });
    const orgBToken = signToken({
      userId: orgBOwner._id.toString(),
      orgId: orgBId,
      role: "owner",
      name: "Org B Owner",
      phone: orgBOwner.phone,
      hostelIds: [hostelBId],
    });

    const res = await api(`/api/hostels/${hostelAId}`, {
      method: "GET",
      token: orgBToken,
    });
    assert.equal(res.status, 404);
  });

  it("23. rejects empty hostelIds for scoped roles", async () => {
    const guardNoHostels = await User.create({
      orgId: new Types.ObjectId(orgAId),
      name: "Guard No Hostels",
      phone: "9100000022",
      role: "guard",
      hostelIds: [],
      active: true,
    });
    const guardToken = signToken({
      userId: guardNoHostels._id.toString(),
      orgId: orgAId,
      role: "guard",
      name: "Guard No Hostels",
      phone: guardNoHostels.phone,
      hostelIds: [],
    });

    const res = await api("/api/bed-map", {
      method: "GET",
      token: guardToken,
    });
    assert.equal(res.status, 403);
  });

  /* ==================== Authentication ==================== */

  it("24. rejects login for deactivated staff", async () => {
    await User.create({
      orgId: new Types.ObjectId(orgAId),
      name: "Deactivated User",
      phone: "9100000023",
      role: "guard",
      hostelIds: [new Types.ObjectId(hostelAId)],
      active: false,
      passwordHash: await (await import("bcryptjs")).default.hash("password123", 10),
    });

    const res = await api("/api/auth/login", {
      method: "POST",
      body: { phone: "9100000023", password: "password123" },
    });
    assert.equal(res.status, 401);
  });

  it("25. immediately revokes active JWTs on deactivation and keeps them revoked after reactivation", async () => {
    const bcrypt = (await import("bcryptjs")).default;
    const staff = await User.create({
      orgId: new Types.ObjectId(orgAId),
      name: "Session Test Guard",
      phone: "9100000030",
      role: "guard",
      hostelIds: [new Types.ObjectId(hostelAId)],
      active: true,
      tokenVersion: 0,
      passwordHash: await bcrypt.hash("StrongPass99", 10),
    });

    const loginRes = await api("/api/auth/login", {
      method: "POST",
      body: { phone: "9100000030", password: "StrongPass99" },
    });
    assert.equal(loginRes.status, 200);
    const oldToken = loginRes.data.token;

    // Works before deactivation
    const before = await api("/api/hostels", { token: oldToken });
    assert.equal(before.status, 200);

    // Deactivate
    const deact = await api(`/api/staff/${staff._id}/deactivate`, { method: "POST", token: ownerAToken });
    assert.equal(deact.status, 200);

    // Existing JWT is immediately rejected
    const afterDeact = await api("/api/hostels", { token: oldToken });
    assert.equal(afterDeact.status, 401);
    assert.equal(afterDeact.data.code, "ACCOUNT_DEACTIVATED");

    // Reactivate — old pre-deactivation JWT MUST remain revoked
    const react = await api(`/api/staff/${staff._id}/reactivate`, { method: "POST", token: ownerAToken });
    assert.equal(react.status, 200);

    const afterReact = await api("/api/hostels", { token: oldToken });
    assert.equal(afterReact.status, 401);
    assert.equal(afterReact.data.code, "SESSION_REVOKED");

    // Fresh login succeeds with updated tokenVersion
    const freshLogin = await api("/api/auth/login", {
      method: "POST",
      body: { phone: "9100000030", password: "StrongPass99" },
    });
    assert.equal(freshLogin.status, 200);
    const afterFresh = await api("/api/hostels", { token: freshLogin.data.token });
    assert.equal(afterFresh.status, 200);
  });

  it("26. revokes active JWTs on role change and enforces logout revocation", async () => {
    const bcrypt = (await import("bcryptjs")).default;
    const staff = await User.create({
      orgId: new Types.ObjectId(orgAId),
      name: "Role Change Staff",
      phone: "9100000031",
      role: "warden",
      hostelIds: [new Types.ObjectId(hostelAId)],
      active: true,
      tokenVersion: 0,
      passwordHash: await bcrypt.hash("StrongPass99", 10),
    });

    const loginRes = await api("/api/auth/login", {
      method: "POST",
      body: { phone: "9100000031", password: "StrongPass99" },
    });
    const oldToken = loginRes.data.token;

    // Owner demotes warden -> guard
    const patchRes = await api(`/api/staff/${staff._id}`, {
      method: "PATCH",
      token: ownerAToken,
      body: { role: "guard" },
    });
    assert.equal(patchRes.status, 200);

    // Old JWT is immediately invalidated
    const revoked = await api("/api/hostels", { token: oldToken });
    assert.equal(revoked.status, 401);
    assert.equal(revoked.data.code, "SESSION_REVOKED");

    // Fresh login + logout invalidates session
    const login2 = await api("/api/auth/login", {
      method: "POST",
      body: { phone: "9100000031", password: "StrongPass99" },
    });
    const token2 = login2.data.token;
    const logoutRes = await api("/api/auth/logout", { method: "POST", token: token2 });
    assert.equal(logoutRes.status, 200);
    const afterLogout = await api("/api/hostels", { token: token2 });
    assert.equal(afterLogout.status, 401);
  });

  it("27. GET /api/hostels/:id enforces org and staff assignment boundaries", async () => {
    const own = await api(`/api/hostels/${hostelAId}`, { token: ownerAToken });
    assert.equal(own.status, 200);
    assert.equal(own.data.hostel._id, hostelAId);
    assert.ok(own.data.hostel.bedStats);

    const invalid = await api("/api/hostels/not-valid-id", { token: ownerAToken });
    assert.equal(invalid.status, 400);

    const otherHostelA = await Hostel.create({
      orgId: new Types.ObjectId(orgAId),
      name: "Unassigned A Hostel",
      code: "UNA1",
      address: "Addr",
      city: "Pune",
    });
    const scopedWarden = await User.create({
      orgId: new Types.ObjectId(orgAId),
      name: "Scoped Warden",
      phone: "9100000032",
      role: "warden",
      hostelIds: [new Types.ObjectId(hostelAId)],
      active: true,
    });
    const scopedToken = signToken({
      userId: scopedWarden._id.toString(),
      orgId: orgAId,
      role: "warden",
      name: scopedWarden.name,
      phone: scopedWarden.phone,
      hostelIds: [hostelAId],
      tokenVersion: 0,
    });

    const denied = await api(`/api/hostels/${otherHostelA._id}`, { token: scopedToken });
    assert.equal(denied.status, 403);

    // Scoped warden cannot see staff assigned only to otherHostelA
    await User.create({
      orgId: new Types.ObjectId(orgAId),
      name: "Other Hostel Guard",
      phone: "9100000033",
      role: "guard",
      hostelIds: [otherHostelA._id],
      active: true,
    });
    const listRes = await api("/api/staff", { token: scopedToken });
    assert.equal(listRes.status, 200);
    assert.ok(!listRes.data.staff.some((s: { phone: string }) => s.phone === "9100000033"));
  });

  it("28. rejects deactivating hostel with reserved or on-notice beds", async () => {
    const hostel = await Hostel.create({
      orgId: new Types.ObjectId(orgAId),
      name: "Reserved Bed Hostel",
      code: "RSV1",
      address: "Addr",
      city: "Pune",
    });
    const room = await Room.create({
      orgId: new Types.ObjectId(orgAId),
      hostelId: hostel._id,
      floor: 1,
      number: "R1",
      sharing: 1,
      baseRentPaise: 500000,
    });
    await Bed.create({
      orgId: new Types.ObjectId(orgAId),
      hostelId: hostel._id,
      roomId: room._id,
      label: "A",
      status: "reserved",
    });
    const res = await api(`/api/hostels/${hostel._id}`, {
      method: "DELETE",
      token: ownerAToken,
    });
    assert.equal(res.status, 409);
  });

  it("29. blocks accepting invitation on a suspended organisation", async () => {
    const plan = await Plan.findOne({ code: "trial" });
    const suspOrg = await Organisation.create({
      name: "Suspended Org",
      slug: "suspended-org-phase1c",
      planId: plan!._id,
      subscriptionStatus: "suspended",
      renewsAt: new Date(Date.now() + 86400000),
      contactPhone: "9400000001",
    });
    const suspHostel = await Hostel.create({
      orgId: suspOrg._id,
      name: "Susp Hostel",
      code: "SH1",
      address: "Addr",
      city: "Pune",
    });
    await StaffInvitation.create({
      orgId: suspOrg._id,
      hostelIds: [suspHostel._id],
      email: "susp@example.com",
      phone: "9400000002",
      name: "Susp Invitee",
      role: "guard",
      tokenHash: hashInviteToken("suspended-org-token"),
      accepted: false,
      expiresAt: new Date(Date.now() + 86400000),
    });

    const acceptRes = await api("/api/staff/invite/accept", {
      method: "POST",
      body: { token: "suspended-org-token", password: "ValidPassword123" },
    });
    assert.equal(acceptRes.status, 403);
  });

  it("30. concurrent hostel creation enforces plan hostel limit atomically", async () => {
    const singlePlan = await Plan.findOne({ code: "trial" });
    const raceOrg = await Organisation.create({
      name: "Race Org",
      slug: "race-org-phase1c",
      planId: singlePlan!._id,
      subscriptionStatus: "trial",
      renewsAt: new Date(Date.now() + 14 * 86400000),
      contactPhone: "9500000001",
    });
    const raceOwner = await User.create({
      orgId: raceOrg._id,
      name: "Race Owner",
      phone: "9500000002",
      role: "owner",
      hostelIds: [],
      active: true,
    });
    const raceToken = signToken({
      userId: raceOwner._id.toString(),
      orgId: raceOrg._id.toString(),
      role: "owner",
      name: raceOwner.name,
      phone: raceOwner.phone,
      hostelIds: [],
      tokenVersion: 0,
    });

    const results = await Promise.all(
      Array.from({ length: 5 }).map((_, i) =>
        api("/api/hostels", {
          method: "POST",
          token: raceToken,
          body: {
            name: `Race Hostel ${i + 1}`,
            code: `RH${i + 1}`,
            address: "Addr",
            city: "Pune",
          },
        })
      )
    );
    const created = results.filter((r) => r.status === 201);
    const rejected = results.filter((r) => r.status === 403);
    assert.equal(created.length, 1);
    assert.equal(rejected.length, 4);
    const dbCount = await Hostel.countDocuments({ orgId: raceOrg._id, deleted: false });
    assert.equal(dbCount, 1);
  });

  it("31. persists failed delivery channels with errors and reports them as not sent", async () => {
    const failed = await StaffInvitation.create({
      orgId: new Types.ObjectId(orgAId),
      hostelIds: [new Types.ObjectId(hostelAId)],
      email: "failed-delivery@example.com",
      phone: "9100000040",
      name: "Failed Delivery User",
      role: "guard",
      tokenHash: hashInviteToken("failed-delivery-token"),
      accepted: false,
      expiresAt: new Date(Date.now() + 7 * 86400000),
      selectedChannels: ["email", "whatsapp"],
      deliveryChannels: {
        email: { sent: false, error: "SMTP not configured" },
        whatsapp: { sent: false, error: "WhatsApp credentials not configured" },
      },
    });

    const res = await api("/api/staff/invitations", { token: ownerAToken });
    assert.equal(res.status, 200);
    const listed = res.data.invitations.find((i: any) => i._id === failed._id.toString());
    assert.ok(listed, "Failed invitation should be listed");
    assert.equal(listed.deliveryChannels.email.sent, false);
    assert.equal(listed.deliveryChannels.email.error, "SMTP not configured");
    assert.equal(listed.deliveryChannels.whatsapp.sent, false);
    assert.equal(listed.deliveryChannels.whatsapp.error, "WhatsApp credentials not configured");
    assert.equal(listed.token, undefined);
    assert.equal(listed.tokenHash, undefined);
  });

  it("32. rejects a stale token after resend with a distinct code and creates no user", async () => {
    const staleToken = "stale-token-123";
    const invitation = await StaffInvitation.create({
      orgId: new Types.ObjectId(orgAId),
      hostelIds: [new Types.ObjectId(hostelAId)],
      email: "stale-link@example.com",
      phone: "9100000041",
      name: "Stale Link User",
      role: "guard",
      tokenHash: hashInviteToken(staleToken),
      accepted: false,
      expiresAt: new Date(Date.now() + 7 * 86400000),
      selectedChannels: ["email"],
      deliveryChannels: {
        email: { sent: true, sentAt: new Date() },
      },
    });

    const resend = await api(`/api/staff/invitations/${invitation._id}/resend`, {
      method: "POST",
      token: ownerAToken,
    });
    assert.equal(resend.status, 200);

    const accept = await api("/api/staff/invite/accept", {
      method: "POST",
      body: { token: staleToken, password: "StalePass123" },
    });
    assert.equal(accept.status, 404);
    assert.equal(accept.data.code, "INVITATION_NOT_FOUND");
    assert.equal(await User.countDocuments({ phone: "9100000041" }), 0);
  });
});
