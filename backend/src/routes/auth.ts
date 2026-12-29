import { Router } from "express";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { Organisation, Plan, User, Hostel } from "../models";
import { requireAuth, signToken } from "../middleware/auth";
import { env } from "../config/env";
import { asyncHandler } from "../utils/helpers";
import { logAudit } from "../utils/audit";
import { getOtpService, resetOtpServiceForTests } from "../services/otpService";
import { normalizePhone } from "../services/otpService";
import { rateLimitMiddleware, extractClientIp } from "../services/rateLimiter";
import { createSmsProvider } from "../services/smsProvider";

const router = Router();

const phoneSchema = z
  .string()
  .trim()
  .regex(/^\+?[0-9]{10,15}$/, "Enter a valid mobile number (10-15 digits)");

const purposeSchema = z.enum(["login", "signup", "password_reset"]).default("login");

/* Disabled in production and unless ENABLE_DEMO_AUTH=true in dev/test */
router.get(
  "/demo-accounts",
  asyncHandler(async (_req, res) => {
    if (!env.enableDemoAuth) {
      res.status(404).json({ error: "Not found" });
      return;
    }
    const users = await User.find({ active: true })
      .populate("orgId", "name subscriptionStatus")
      .select("name phone role orgId")
      .sort({ role: 1 })
      .limit(20)
      .lean();
    res.json({ accounts: users });
  })
);

/* Per-phone and per-IP rate limiters for OTP request */
const otpRequestPerPhoneLimiter = rateLimitMiddleware(
  (req) => `phone:${normalizePhone((req.body as { phone?: string })?.phone ?? "")}`,
  5,
  15 * 60 * 1000,
  "Too many OTP requests for this mobile number. Please wait before trying again."
);

const otpRequestPerIpLimiter = rateLimitMiddleware(
  (req) => `ip:${extractClientIp(req)}`,
  30,
  15 * 60 * 1000,
  "Too many OTP requests from this IP. Please try again later."
);

/* Request OTP (IP rate-limited at app mount + per-phone and per-IP here) */
router.post(
  "/request-otp",
  otpRequestPerIpLimiter,
  otpRequestPerPhoneLimiter,
  asyncHandler(async (req, res) => {
    const schema = z.object({
      phone: phoneSchema,
      purpose: purposeSchema,
    });
    const { phone: rawPhone, purpose } = schema.parse(req.body);
    const phone = normalizePhone(rawPhone);

    const otpService = getOtpService();
    let result;
    try {
      result = await otpService.requestOtp(phone, purpose);
    } catch (error) {
      const err = error as Error & { code?: number };
      if (err.message.includes("wait before requesting") || err.message.includes("Too many OTP requests")) {
        res.status(429).json({ error: err.message, code: "RATE_LIMITED" });
        return;
      }
      if (err.message.includes("SMS delivery failed")) {
        res.status(502).json({ error: err.message, code: "SMS_DELIVERY_FAILED" });
        return;
      }
      throw error;
    }
    const { expiresInSeconds, delivered } = result;

    res.json({
      message: delivered ? "OTP sent via configured SMS provider." : "OTP challenge created.",
      phone,
      purpose,
      expiresInSeconds,
    });
  })
);

/* Per-phone and per-IP rate limiters for OTP verify */
const otpVerifyPerPhoneLimiter = rateLimitMiddleware(
  (req) => `phone:${normalizePhone((req.body as { phone?: string })?.phone ?? "")}`,
  5,
  15 * 60 * 1000,
  "Too many OTP verification attempts for this mobile number. Please wait."
);

const otpVerifyPerIpLimiter = rateLimitMiddleware(
  (req) => `ip:${extractClientIp(req)}`,
  50,
  15 * 60 * 1000,
  "Too many OTP verification attempts from this IP. Please try again later."
);

/* Verify OTP & Sign In — strictly no hardcoded OTP bypass */
/* Phase 1D: Support resident login via OTP */
router.post(
  "/verify-otp",
  otpVerifyPerIpLimiter,
  otpVerifyPerPhoneLimiter,
  asyncHandler(async (req, res) => {
    const schema = z.object({
      phone: phoneSchema,
      otp: z.string().regex(/^[0-9]{6}$/, "OTP must be a 6-digit code"),
      purpose: purposeSchema,
    });
    const { phone: rawPhone, otp, purpose } = schema.parse(req.body);
    const phone = normalizePhone(rawPhone);

    const otpService = getOtpService();
    const verification = await otpService.verifyOtp(phone, purpose, otp);
    if (!verification.ok) {
      const status = verification.code === "MAX_ATTEMPTS_EXCEEDED" ? 429 : 401;
      res.status(status).json({ error: verification.error, code: verification.code });
      return;
    }

    const user = await User.findOne({ phone, active: true }).lean();
    if (!user) {
      res.status(404).json({ error: "No active account found with this mobile number" });
      return;
    }

    // Phase 1D: For residents with linked resident profiles, verify they remain active (not moved_out)
    if (user.role === "resident" && user.residentId) {
      // Check resident status to enforce session revocation after move-out
      const { Resident } = await import("../models");
      const resident = await Resident.findById(user.residentId)
        .select("status hostelId orgId")
        .lean();
      if (!resident || resident.status === "moved_out") {
        res.status(403).json({
          error: "Resident account has been deactivated after move-out",
          code: "RESIDENT_DEACTIVATED",
        });
        return;
      }

      // Verify resident org/hostel consistency
      if (resident.orgId.toString() !== user.orgId?.toString()) {
        res.status(403).json({
          error: "Resident organisation mismatch",
          code: "TENANT_ISOLATION_VIOLATION",
        });
        return;
      }
    }

    const token = signToken({
      userId: user._id.toString(),
      orgId: user.orgId?.toString(),
      role: user.role,
      name: user.name,
      phone: user.phone,
      hostelIds: user.hostelIds.map((id) => id.toString()),
      residentId: user.residentId?.toString(),
      tokenVersion: user.tokenVersion ?? 0,
    });

    const org = user.orgId
      ? await Organisation.findById(user.orgId).populate("planId").lean()
      : null;

    res.json({
      token,
      user: {
        id: user._id,
        name: user.name,
        phone: user.phone,
        email: user.email,
        role: user.role,
        orgId: user.orgId,
        hostelIds: user.hostelIds,
        residentId: user.residentId,
      },
      organisation: org,
    });
  })
);

/* Password login (convenient for web console) */
router.post(
  "/login",
  asyncHandler(async (req, res) => {
    const schema = z.object({
      phone: phoneSchema,
      password: z.string().min(4),
    });
    const { phone: rawPhone, password } = schema.parse(req.body);
    const phone = normalizePhone(rawPhone);

    const user = await User.findOne({ phone, active: true });
    if (!user || !user.passwordHash) {
      res.status(401).json({ error: "Invalid credentials" });
      return;
    }

    const valid = await bcrypt.compare(password, user.passwordHash);
    if (!valid) {
      res.status(401).json({ error: "Invalid credentials" });
      return;
    }

    const token = signToken({
      userId: user._id.toString(),
      orgId: user.orgId?.toString(),
      role: user.role,
      name: user.name,
      phone: user.phone,
      hostelIds: user.hostelIds.map((id) => id.toString()),
      residentId: user.residentId?.toString(),
      tokenVersion: user.tokenVersion ?? 0,
    });

    const org = user.orgId
      ? await Organisation.findById(user.orgId).populate("planId").lean()
      : null;

    res.json({
      token,
      user: {
        id: user._id,
        name: user.name,
        phone: user.phone,
        email: user.email,
        role: user.role,
        orgId: user.orgId,
        hostelIds: user.hostelIds,
        residentId: user.residentId,
      },
      organisation: org,
    });
  })
);

/* Request OTP for owner registration */
router.post(
  "/signup/request-otp",
  otpRequestPerIpLimiter,
  otpRequestPerPhoneLimiter,
  asyncHandler(async (req, res) => {
    const schema = z.object({
      phone: phoneSchema,
    });
    const { phone: rawPhone } = schema.parse(req.body);
    const phone = normalizePhone(rawPhone);

    // Check if phone already has an owner account (avoid enumeration - generic message)
    const existing = await User.findOne({ phone }).lean();
    if (existing) {
      // Still proceed to avoid revealing registration status, but don't create duplicate challenge
      res.json({
        message: "If this number is not already registered, an OTP will be sent.",
        phone,
        purpose: "signup",
        expiresInSeconds: env.otpExpirySeconds,
      });
      return;
    }

    const otpService = getOtpService();
    let result;
    try {
      result = await otpService.requestOtp(phone, "signup");
    } catch (error) {
      const err = error as Error & { code?: number };
      if (err.message.includes("wait before requesting") || err.message.includes("Too many OTP requests")) {
        res.status(429).json({ error: err.message, code: "RATE_LIMITED" });
        return;
      }
      if (err.message.includes("SMS delivery failed")) {
        res.status(502).json({ error: err.message, code: "SMS_DELIVERY_FAILED" });
        return;
      }
      throw error;
    }
    const { expiresInSeconds, delivered } = result;

    res.json({
      message: delivered ? "OTP sent via configured SMS provider." : "OTP challenge created.",
      phone,
      purpose: "signup",
      expiresInSeconds,
    });
  })
);

/* Verify OTP for owner registration and issue short-lived verification proof */
router.post(
  "/signup/verify-otp",
  otpVerifyPerIpLimiter,
  otpVerifyPerPhoneLimiter,
  asyncHandler(async (req, res) => {
    const schema = z.object({
      phone: phoneSchema,
      otp: z.string().regex(/^[0-9]{6}$/, "OTP must be a 6-digit code"),
    });
    const { phone: rawPhone, otp } = schema.parse(req.body);
    const phone = normalizePhone(rawPhone);

    const otpService = getOtpService();
    const verification = await otpService.verifyOtp(phone, "signup", otp);
    if (!verification.ok) {
      const status = verification.code === "MAX_ATTEMPTS_EXCEEDED" ? 429 : 401;
      res.status(status).json({ error: verification.error, code: verification.code });
      return;
    }

    // Issue short-lived, single-use, purpose-bound registration verification proof
    const proof = await otpService.createVerificationProof(phone);

    res.json({
      message: "Mobile number verified.",
      proofId: proof.proofId,
      expiresInSeconds: Math.floor((proof.expiresAt - Date.now()) / 1000),
    });
  })
);

/* ORG-1: Self-serve Owner Sign-up & Free Trial — requires verified mobile proof */
router.post(
  "/signup",
  asyncHandler(async (req, res) => {
    const schema = z.object({
      orgName: z.string().min(2).max(100),
      ownerName: z.string().min(2).max(100),
      phone: phoneSchema,
      email: z.string().email().optional(),
      password: z.string().min(6),
      city: z.string().min(2).max(60),
      firstHostelName: z.string().min(2).max(100),
      proofId: z.string().min(1),
    });
    const data = schema.parse(req.body);
    const phone = normalizePhone(data.phone);

    // Consume the verification proof (single-use, atomic)
    const otpService = getOtpService();
    let proof: { phone: string; purpose: string };
    try {
      proof = await otpService.consumeVerificationProof(data.proofId);
    } catch (error) {
      const err = error as { code?: string; message: string };
      if (err.code === "PROOF_NOT_FOUND" || err.code === "PROOF_USED" || err.code === "PROOF_EXPIRED") {
        res.status(401).json({ error: err.message, code: err.code });
        return;
      }
      throw error;
    }

    // Reject modified phone numbers after verification
    if (proof.phone !== phone) {
      res.status(401).json({ error: "Mobile number does not match the verified number." });
      return;
    }

    // Check for existing owner account (avoid enumeration — generic conflict)
    const existing = await User.findOne({ phone });
    if (existing) {
      res.status(409).json({ error: "An account already exists with this mobile number." });
      return;
    }

    const trialPlan = await Plan.findOne({ code: "trial" });
    if (!trialPlan) {
      res.status(500).json({ error: "Trial plan not configured" });
      return;
    }

    const slug = `${data.orgName.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-${Date.now().toString(36)}`;
    const renewsAt = new Date(Date.now() + 14 * 86400000);

    const org = await Organisation.create({
      name: data.orgName,
      slug,
      planId: trialPlan._id,
      subscriptionStatus: "trial",
      renewsAt,
      contactPhone: phone,
      contactEmail: data.email,
      city: data.city,
    });

    let hostel;
    let owner;
    try {
      const hostelCode =
        data.firstHostelName
          .replace(/[^a-zA-Z0-9]/g, "")
          .slice(0, 3)
          .toUpperCase() || "HST";

      hostel = await Hostel.create({
        orgId: org._id,
        name: data.firstHostelName,
        code: hostelCode,
        address: `${data.city}`,
        city: data.city,
        type: "coed",
      });

      const passwordHash = await bcrypt.hash(data.password, 10);
      owner = await User.create({
        orgId: org._id,
        name: data.ownerName,
        phone,
        email: data.email,
        passwordHash,
        role: "owner",
        hostelIds: [hostel._id],
      });
    } catch (err) {
      if (hostel) await Hostel.findByIdAndDelete(hostel._id);
      await Organisation.findByIdAndDelete(org._id);
      throw err;
    }

    await logAudit({
      orgId: org._id,
      userId: owner._id,
      userName: owner.name,
      action: "ORG_SIGNUP_TRIAL",
      entity: "organisation",
      entityId: org._id.toString(),
      after: { name: org.name, plan: "trial" },
    });

    const token = signToken({
      userId: owner._id.toString(),
      orgId: org._id.toString(),
      role: "owner",
      name: owner.name,
      phone: owner.phone,
      hostelIds: [hostel._id.toString()],
      tokenVersion: owner.tokenVersion ?? 0,
    });

    res.status(201).json({
      token,
      user: {
        id: owner._id,
        name: owner.name,
        phone: owner.phone,
        role: owner.role,
        orgId: org._id,
        hostelIds: [hostel._id],
      },
      organisation: await Organisation.findById(org._id).populate("planId").lean(),
    });
  })
);

/* Logout — revokes active sessions by incrementing tokenVersion */
router.post(
  "/logout",
  requireAuth,
  asyncHandler(async (req, res) => {
    await User.findByIdAndUpdate(req.auth!.userId, { $inc: { tokenVersion: 1 } });
    res.json({ message: "Signed out and session revoked." });
  })
);

/* Current User Profile */
router.get(
  "/me",
  requireAuth,
  asyncHandler(async (req, res) => {
    const user = await User.findById(req.auth!.userId).select("-passwordHash -tokenVersion").lean();
    if (!user) {
      res.status(404).json({ error: "User not found" });
      return;
    }
    const org = user.orgId
      ? await Organisation.findById(user.orgId).populate("planId").lean()
      : null;
    res.json({ user, organisation: org });
  })
);

export default router;
export { normalizePhone };