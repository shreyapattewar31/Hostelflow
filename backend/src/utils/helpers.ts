import crypto from "crypto";
import { Request, Response, NextFunction } from "express";

/** Compute age in completed years from DOB */
export function calculateAgeYears(dob: Date, asOf: Date = new Date()): number {
  let age = asOf.getFullYear() - dob.getFullYear();
  const m = asOf.getMonth() - dob.getMonth();
  if (m < 0 || (m === 0 && asOf.getDate() < dob.getDate())) {
    age--;
  }
  return age;
}

/** Generate a unique QR pass code for a resident */
export function generateResidentQrCode(prefix = "RES"): string {
  return `${prefix}-${crypto.randomBytes(4).toString("hex").toUpperCase()}`;
}

/** Generate sequential-looking receipt/invoice numbers */
export function generateDocNumber(prefix: string, date: Date = new Date()): string {
  const ym = `${date.getFullYear()}${String(date.getMonth() + 1).padStart(2, "0")}`;
  const rand = crypto.randomInt(1000, 9999);
  return `${prefix}-${ym}-${rand}`;
}

/** Async route wrapper so unhandled rejections go to Express error handler */
export function asyncHandler(
  fn: (req: Request, res: Response, next: NextFunction) => Promise<unknown>
) {
  return (req: Request, res: Response, next: NextFunction) => {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
}

/** Mask Aadhaar number (never store full 12-digit Aadhaar) */
export function maskAadhaar(input?: string): string | undefined {
  if (!input) return undefined;
  const digits = input.replace(/\D/g, "");
  if (digits.length < 4) return input;
  const last4 = digits.slice(-4);
  return `XXXX-XXXX-${last4}`;
}

/** Check if two date ranges overlap */
export function rangesOverlap(aStart: Date, aEnd: Date, bStart: Date, bEnd: Date): boolean {
  return aStart <= bEnd && bStart <= aEnd;
}

/** Determine if a time string (HH:mm) is past curfew */
export function isPastCurfew(at: Date, curfewTime = "22:30"): boolean {
  const [ch, cm] = curfewTime.split(":").map(Number);
  const mins = at.getHours() * 60 + at.getMinutes();
  const curfewMins = (ch || 22) * 60 + (cm || 30);
  // Treat 00:00-04:59 as late return too
  return mins > curfewMins || mins < 5 * 60;
}
