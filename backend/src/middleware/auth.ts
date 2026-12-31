import { Request, Response, NextFunction } from "express";
import jwt from "jsonwebtoken";
import { Types } from "mongoose";
import { env } from "../config/env";
import { Hostel, Organisation, Role, User } from "../models";

export interface AuthContext {
  userId: string;
  orgId?: string;
  role: Role;
  name: string;
  phone: string;
  hostelIds: string[];
  residentId?: string;
  tokenVersion?: number;
  twoFactorVerified?: boolean;
}

declare global {
  namespace Express {
    interface Request {
      auth?: AuthContext;
    }
  }
}

export function signToken(payload: AuthContext): string {
  if (!env.jwtSecret) {
    throw new Error("JWT_SECRET is not configured");
  }
  return jwt.sign(payload, env.jwtSecret, { expiresIn: env.jwtExpiresIn as jwt.SignOptions["expiresIn"] });
}

/**
 * Verifies JWT and attaches auth context (orgId NEVER comes from request body).
 * Enforces ORG-4: if an organisation is suspended or read_only, mutating requests are blocked.
 */
export async function requireAuth(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    if (!env.jwtSecret) {
      res.status(503).json({ error: "Authentication service is not configured" });
      return;
    }
    const header = req.headers.authorization;
    if (!header || !header.startsWith("Bearer ")) {
      res.status(401).json({ error: "Authentication required" });
      return;
    }
    const token = header.slice(7);
    const decoded = jwt.verify(token, env.jwtSecret) as AuthContext;

    // Live DB check: enforce account deactivation, session revocation (tokenVersion),
    // and reflect immediate role / hostel assignment changes.
    if (!decoded.userId || !Types.ObjectId.isValid(decoded.userId)) {
      res.status(401).json({ error: "Invalid token payload" });
      return;
    }

    const dbUser = await User.findById(decoded.userId)
      .select("active role orgId name phone hostelIds residentId tokenVersion")
      .lean();

    if (!dbUser || !dbUser.active) {
      res.status(401).json({
        error: "Account is deactivated or no longer exists",
        code: "ACCOUNT_DEACTIVATED",
      });
      return;
    }

    const currentVersion = dbUser.tokenVersion ?? 0;
    const tokenVersion = decoded.tokenVersion ?? 0;
    if (tokenVersion !== currentVersion) {
      res.status(401).json({
        error: "Session has been revoked. Please sign in again.",
        code: "SESSION_REVOKED",
      });
      return;
    }

    req.auth = {
      userId: dbUser._id.toString(),
      orgId: dbUser.orgId?.toString(),
      role: dbUser.role,
      name: dbUser.name,
      phone: dbUser.phone,
      hostelIds: (dbUser.hostelIds || []).map((id) => id.toString()),
      residentId: dbUser.residentId?.toString(),
      tokenVersion: currentVersion,
    };

    // If org user, check org status for suspension / read-only enforcement (ORG-4)
    if (req.auth.role !== "super_admin" && req.auth.orgId) {
      const org = await Organisation.findById(req.auth.orgId).select("subscriptionStatus").lean();
      if (!org) {
        res.status(401).json({ error: "Organisation not found" });
        return;
      }
      const isWrite = ["POST", "PUT", "PATCH", "DELETE"].includes(req.method);
      const isOwnerSubscriptionUpgrade =
        req.auth.role === "owner" &&
        org.subscriptionStatus === "read_only" &&
        req.originalUrl.startsWith("/api/subscription");
      if (
        isWrite &&
        !isOwnerSubscriptionUpgrade &&
        ["suspended", "read_only", "cancelled"].includes(org.subscriptionStatus)
      ) {
        res.status(403).json({
          error: `Organisation is ${org.subscriptionStatus.replace("_", " ")}. Data is preserved in read-only mode.`,
          code: "ORG_READ_ONLY",
        });
        return;
      }
    }

    next();
  } catch {
    res.status(401).json({ error: "Invalid or expired token" });
  }
}

export function requireRoles(...roles: Role[]) {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (!req.auth) {
      res.status(401).json({ error: "Authentication required" });
      return;
    }
    if (!roles.includes(req.auth.role)) {
      res.status(403).json({ error: `Access denied for role: ${req.auth.role}` });
      return;
    }
    next();
  };
}

/**
 * Returns a MongoDB filter scoped strictly to the signed-in user's organisation
 * and (for scoped staff/residents) strictly to their assigned hostelIds.
 * Empty hostelIds for warden/accountant/guard MUST deny access (never widen scope).
 */
export function getOrgFilter(req: Request, requestedHostelId?: string): Record<string, unknown> {
  if (!req.auth) throw Object.assign(new Error("Missing auth context"), { statusCode: 401 });
  const filter: Record<string, unknown> = {};

  if (req.auth.role !== "super_admin") {
    if (!req.auth.orgId || !Types.ObjectId.isValid(req.auth.orgId)) {
      throw Object.assign(new Error("Invalid organisation context"), { statusCode: 403 });
    }
    filter.orgId = new Types.ObjectId(req.auth.orgId);
  }

  const scopedRoles: Role[] = ["warden", "accountant", "guard"];
  if (scopedRoles.includes(req.auth.role)) {
    const assigned = Array.isArray(req.auth.hostelIds) ? req.auth.hostelIds.filter((id) => Types.ObjectId.isValid(id)) : [];
    if (assigned.length === 0) {
      throw Object.assign(new Error("No hostels assigned to this staff account"), { statusCode: 403 });
    }
    if (requestedHostelId) {
      if (!Types.ObjectId.isValid(requestedHostelId) || !assigned.includes(requestedHostelId)) {
        throw Object.assign(new Error("Access denied to this hostel"), { statusCode: 403 });
      }
      filter.hostelId = new Types.ObjectId(requestedHostelId);
    } else {
      filter.hostelId = { $in: assigned.map((id) => new Types.ObjectId(id)) };
    }
  } else if (requestedHostelId) {
    if (!Types.ObjectId.isValid(requestedHostelId)) {
      throw Object.assign(new Error("Invalid hostelId"), { statusCode: 400 });
    }
    filter.hostelId = new Types.ObjectId(requestedHostelId);
  }

  return filter;
}

/**
 * Verifies that a target hostelId exists, belongs to the authenticated user's organisation,
 * and (for scoped staff roles) is explicitly assigned to them.
 */
export async function assertHostelAccess(req: Request, hostelId: string): Promise<Types.ObjectId> {
  if (!req.auth) throw Object.assign(new Error("Authentication required"), { statusCode: 401 });
  if (!Types.ObjectId.isValid(hostelId)) {
    throw Object.assign(new Error("Invalid hostelId"), { statusCode: 400 });
  }
  const hId = new Types.ObjectId(hostelId);

  const query: Record<string, unknown> = { _id: hId, deleted: false };
  if (req.auth.role !== "super_admin") {
    if (!req.auth.orgId || !Types.ObjectId.isValid(req.auth.orgId)) {
      throw Object.assign(new Error("Invalid organisation context"), { statusCode: 403 });
    }
    query.orgId = new Types.ObjectId(req.auth.orgId);
  }

  const hostel = await Hostel.findOne(query).select("_id orgId").lean();
  if (!hostel) {
    throw Object.assign(new Error("Hostel not found or does not belong to your organisation"), { statusCode: 404 });
  }

  const scopedRoles: Role[] = ["warden", "accountant", "guard"];
  if (scopedRoles.includes(req.auth.role)) {
    const assigned = Array.isArray(req.auth.hostelIds) ? req.auth.hostelIds : [];
    if (!assigned.includes(hostelId)) {
      throw Object.assign(new Error("Access denied to this hostel"), { statusCode: 403 });
    }
  }

  return hostel._id;
}

/**
 * Validates that every hostelId in the array is a valid ObjectId and belongs to orgId.
 */
export async function validateOrgHostelIds(orgId: string, hostelIds: string[]): Promise<Types.ObjectId[]> {
  if (!Types.ObjectId.isValid(orgId)) {
    throw Object.assign(new Error("Invalid organisation context"), { statusCode: 403 });
  }
  const uniqueIds = Array.from(new Set(hostelIds));
  if (uniqueIds.length === 0) {
    throw Object.assign(new Error("At least one valid hostelId is required"), { statusCode: 400 });
  }
  for (const id of uniqueIds) {
    if (!Types.ObjectId.isValid(id)) {
      throw Object.assign(new Error(`Invalid hostelId: ${id}`), { statusCode: 400 });
    }
  }
  const objectIds = uniqueIds.map((id) => new Types.ObjectId(id));
  const found = await Hostel.find({
    _id: { $in: objectIds },
    orgId: new Types.ObjectId(orgId),
    deleted: false,
  })
    .select("_id")
    .lean();

  if (found.length !== objectIds.length) {
    throw Object.assign(new Error("One or more hostelIds do not exist or do not belong to your organisation"), {
      statusCode: 403,
    });
  }
  return objectIds;
}

export function canAccessHostel(req: Request, hostelId: string): boolean {
  if (!req.auth) return false;
  if (req.auth.role === "super_admin" || req.auth.role === "owner") return true;
  return Array.isArray(req.auth.hostelIds) && req.auth.hostelIds.includes(hostelId);
}
