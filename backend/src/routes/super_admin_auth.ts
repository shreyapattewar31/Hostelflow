import { Router } from "express";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { Types } from "mongoose";
import crypto from "crypto";
import { User } from "../models";
import { requireAuth, requireRoles, signToken } from "../middleware/auth";
import { asyncHandler } from "../utils/helpers";
import { logAudit } from "../utils/audit";
import { getOtpService } from "../services/otpService";
import { normalizePhone } from "../services/otpService";
import { createSmsProvider } from "../services/smsProvider";
import { rateLimitMiddleware, extractClientIp } from "../services/rateLimiter";

const router = Router();
const publicRouter = Router();

/* Per-IP rate limiter for super admin login */
const superAdminLoginLimiter = rateLimitMiddleware(
  (req) => `super-admin-login:${extractClientIp(req)}`,
  5,
  15 * 60 * 1000,
  "Too many super admin login attempts. Please try again later."
);

/* Per-phone rate limiter for 2FA OTP request */
const superAdmin2FaRequestLimiter = rateLimitMiddleware(
  (req) => `super-admin-2fa-request:${normalizePhone((req.body as { phone?: string })?.phone ?? "")}`,
  10,
  15 * 60 * 1000,
  "Too many 2FA OTP requests. Please wait before trying again."
);

/* Per-phone rate limiter for 2FA OTP verification */
const superAdmin2FaVerifyLimiter = rateLimitMiddleware(
  (req) => `super-admin-2fa-verify:${normalizePhone((req.body as { phone?: string })?.phone ?? "")}`,
  5,
  15 * 60 * 1000,
  "Too many 2FA verification attempts. Please wait before trying again."
);

/* ------------------------------------------------------------------ */
/* PUBLIC: Super Admin login with password (initiates 2FA)            */
/* ------------------------------------------------------------------ */

publicRouter.post(
  "/super-admin/login",
  superAdminLoginLimiter,
  asyncHandler(async (req, res) => {
    const schema = z.object({
      phone: z
        .string()
        .trim()
        .regex(/^\+?[0-9]{10,15}$/, "Enter a valid mobile number"),
      password: z.string().min(1, "Password is required"),
    });
    const { phone: rawPhone, password } = schema.parse(req.body);
    const phone = normalizePhone(rawPhone);

    const user = await User.findOne({
      phone,
      role: "super_admin",
      active: true,
    });
    if (!user) {
      res.status(401).json({ error: "Invalid credentials." });
      return;
    }

    if (!user.passwordHash) {
      res.status(403).json({
        error: "Password not configured for this account. Contact platform admin.",
      });
      return;
    }

    const isPasswordValid = await bcrypt.compare(password, user.passwordHash);
    if (!isPasswordValid) {
      res.status(401).json({ error: "Invalid credentials." });
      return;
    }

    // Password correct → Initiate 2FA OTP via SMS
    const otpService = getOtpService();
    try {
      const { expiresInSeconds } = await otpService.requestOtp(phone, "login");
      const sms = createSmsProvider();
      // Note: OTP is sent by otpService; we just notify user here
      res.json({
        message: "Password verified. 2FA OTP sent to your registered mobile number.",
        expiresInSeconds,
        requires2FA: true,
        phone: phone.replace(/\d(?=\d{2})/g, "*"), // mask phone in response
      });
    } catch (err) {
      res.status(502).json({
        error: "Failed to send 2FA OTP. Please try again later.",
      });
    }
  })
);

/* ------------------------------------------------------------------ */
/* PUBLIC: Verify 2FA OTP and issue session token                     */
/* ------------------------------------------------------------------ */

publicRouter.post(
  "/super-admin/verify-2fa",
  superAdmin2FaVerifyLimiter,
  asyncHandler(async (req, res) => {
    const schema = z.object({
      phone: z
        .string()
        .trim()
        .regex(/^\+?[0-9]{10,15}$/, "Enter a valid mobile number"),
      otp: z.string().regex(/^[0-9]{6}$/, "OTP must be a 6-digit code"),
    });
    const { phone: rawPhone, otp } = schema.parse(req.body);
    const phone = normalizePhone(rawPhone);

    const otpService = getOtpService();
    const verification = await otpService.verifyOtp(phone, "login", otp);
    if (!verification.ok) {
      const status = verification.code === "MAX_ATTEMPTS_EXCEEDED" ? 429 : 401;
      res.status(status).json({
        error: verification.error || "2FA verification failed.",
        code: verification.code,
      });
      return;
    }

    const user = await User.findOne({
      phone,
      role: "super_admin",
      active: true,
    });
    if (!user) {
      res.status(401).json({ error: "Super admin account not found or inactive." });
      return;
    }

    // 2FA successful → Issue JWT session token
    const token = signToken({
      userId: user._id.toString(),
      orgId: undefined,
      name: user.name,
      phone: user.phone,
      role: "super_admin",
      hostelIds: [],
      twoFactorVerified: true,
    });

    await logAudit({
      userId: user._id.toString(),
      userName: user.name,
      action: "SUPER_ADMIN_LOGIN",
      entity: "user",
      entityId: user._id.toString(),
      after: {
        role: "super_admin",
        loginMethod: "password_2fa",
      },
    });

    res.json({
      message: "2FA verified. Session established.",
      token,
      user: {
        id: user._id,
        name: user.name,
        phone: user.phone,
        role: "super_admin",
      },
    });
  })
);

/* ------------------------------------------------------------------ */
/* AUTHENTICATED: Super Admin logout (optional; JWT expiry handles)   */
/* ------------------------------------------------------------------ */

router.use(requireAuth);
router.use(requireRoles("super_admin"));

router.post(
  "/super-admin/logout",
  asyncHandler(async (req, res) => {
    const userId = req.auth!.userId;
    const user = await User.findById(userId);
    if (user) {
      user.tokenVersion = (user.tokenVersion ?? 0) + 1;
      await user.save();

      await logAudit({
        userId,
        userName: req.auth!.name,
        action: "SUPER_ADMIN_LOGOUT",
        entity: "user",
        entityId: userId,
      });
    }
    res.json({ message: "Logged out successfully." });
  })
);

/* ------------------------------------------------------------------ */
/* AUTHENTICATED: Get current super admin session info                */
/* ------------------------------------------------------------------ */

router.get(
  "/super-admin/me",
  asyncHandler(async (req, res) => {
    const userId = req.auth!.userId;
    const user = await User.findById(userId).select(
      "name phone role active twoFactorEnabled createdAt"
    );
    if (!user) {
      res.status(404).json({ error: "Super admin account not found." });
      return;
    }
    res.json({
      user: {
        id: user._id,
        name: user.name,
        phone: user.phone,
        role: user.role,
        active: user.active,
        twoFactorEnabled: user.twoFactorEnabled,
        createdAt: user.createdAt,
      },
    });
  })
);

/* ------------------------------------------------------------------ */
/* AUTHENTICATED: Update 2FA preference (enable/disable)              */
/* ------------------------------------------------------------------ */

router.patch(
  "/super-admin/2fa",
  asyncHandler(async (req, res) => {
    const schema = z.object({
      enabled: z.boolean(),
    });
    const { enabled } = schema.parse(req.body);
    const userId = req.auth!.userId;

    const user = await User.findByIdAndUpdate(
      userId,
      { twoFactorEnabled: enabled },
      { new: true }
    ).select("name phone twoFactorEnabled");

    if (!user) {
      res.status(404).json({ error: "Super admin account not found." });
      return;
    }

    await logAudit({
      userId,
      userName: req.auth!.name,
      action: "SUPER_ADMIN_2FA_UPDATED",
      entity: "user",
      entityId: userId,
      after: { twoFactorEnabled: enabled },
    });

    res.json({
      message: `2FA ${enabled ? "enabled" : "disabled"}.`,
      user: {
        id: user._id,
        twoFactorEnabled: user.twoFactorEnabled,
      },
    });
  })
);

export { router, publicRouter };
