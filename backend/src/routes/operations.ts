import { Router } from "express";
import { Types } from "mongoose";
import { z } from "zod";
import {
  AuditLog,
  Bed,
  Complaint,
  Deposit,
  Expense,
  GateLog,
  Hostel,
  Invoice,
  Leave,
  MealOptOut,
  Notice,
  Payment,
  Resident,
  Visitor,
  WeeklyMenu,
} from "../models";
import { assertHostelAccess, getOrgFilter, requireAuth, requireRoles } from "../middleware/auth";
import { asyncHandler, isPastCurfew, rangesOverlap } from "../utils/helpers";
import { logAudit } from "../utils/audit";
import { escapeCsvCell } from "../utils/signedLinks";
import { createWhatsAppService } from "../services/whatsappService";

const router = Router();
router.use(requireAuth);

const SLA_HOURS: Record<string, number> = {
  electrical: 12,
  plumbing: 24,
  security: 4,
  wifi: 24,
  cleaning: 24,
  food: 12,
  other: 48,
};

/* OPS-1 & OPS-2: Complaints with SLA & overdue escalation */
router.get(
  "/complaints",
  requireRoles("owner", "warden", "resident"),
  asyncHandler(async (req, res) => {
    const hostelId = req.query.hostelId as string | undefined;
    const filter = getOrgFilter(req, hostelId);
    if (req.auth!.role === "resident") {
      if (!req.auth!.residentId || !Types.ObjectId.isValid(req.auth!.residentId)) {
        res.status(403).json({ error: "Resident profile is not linked to this account" });
        return;
      }
      filter.residentId = new Types.ObjectId(req.auth!.residentId);
    }

    const complaints = await Complaint.find(filter)
      .populate("residentId", "name phone")
      .populate("hostelId", "name code")
      .sort({ createdAt: -1 })
      .lean();

    const now = Date.now();
    const enriched = complaints.map((c) => ({
      ...c,
      isOverdue: !["resolved", "closed"].includes(c.status) && new Date(c.dueAt).getTime() < now,
    }));
    res.json({ complaints: enriched });
  })
);

router.post(
  "/complaints",
  requireRoles("owner", "warden", "resident"),
  asyncHandler(async (req, res) => {
    const schema = z.object({
      hostelId: z.string(),
      residentId: z.string().optional(),
      roomNumber: z.string().optional(),
      category: z.enum(["plumbing", "electrical", "wifi", "cleaning", "food", "security", "other"]),
      title: z.string().min(3),
      description: z.string().min(3),
      priority: z.enum(["low", "medium", "high"]).default("medium"),
      photoUrl: z.string().optional(),
    });
    const data = schema.parse(req.body);
    const residentId = req.auth!.role === "resident" ? req.auth!.residentId! : data.residentId;
    if (!residentId || !Types.ObjectId.isValid(residentId)) {
      res.status(400).json({ error: "Valid residentId is required" });
      return;
    }

    let safePhotoUrl: string | undefined;
    if (data.photoUrl && data.photoUrl.trim()) {
      const trimmed = data.photoUrl.trim();
      const isHttp = /^https?:\/\//i.test(trimmed);
      const isSafeDataImage = /^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=]+$/i.test(trimmed);
      if (!isHttp && !isSafeDataImage) {
        res.status(400).json({
          error: "Invalid complaint photo. Upload a PNG, JPEG, or WebP image or a valid http(s) URL.",
          code: "INVALID_PHOTO_URL",
        });
        return;
      }
      if (isSafeDataImage && trimmed.length > 1_500_000) {
        res.status(400).json({
          error: "Complaint photo is too large. Please keep images under 1 MB.",
          code: "PHOTO_TOO_LARGE",
        });
        return;
      }
      safePhotoUrl = trimmed;
    }

    const orgId = new Types.ObjectId(req.auth!.orgId!);
    let targetHostelId: Types.ObjectId;
    let roomNumber = data.roomNumber;
    if (req.auth!.role === "resident") {
      const resident = await Resident.findOne({ _id: residentId, orgId })
        .populate("currentRoomId", "number")
        .lean();
      if (!resident) {
        res.status(403).json({ error: "Resident profile is not linked to this account" });
        return;
      }
      if (data.hostelId && data.hostelId !== resident.hostelId.toString()) {
        res.status(403).json({ error: "You can only raise complaints for your own hostel." });
        return;
      }
      targetHostelId = resident.hostelId;
      roomNumber = (resident.currentRoomId as unknown as { number?: string })?.number || roomNumber;
    } else {
      targetHostelId = await assertHostelAccess(req, data.hostelId);
    }

    const slaHours = SLA_HOURS[data.category] ?? 24;
    const dueAt = new Date(Date.now() + slaHours * 3600000);

    const complaint = await Complaint.create({
      orgId,
      hostelId: targetHostelId,
      residentId: new Types.ObjectId(residentId),
      roomNumber,
      category: data.category,
      title: data.title,
      description: data.description,
      priority: data.priority,
      photoUrl: safePhotoUrl,
      status: "open",
      dueAt,
      history: [{ status: "open", note: "Complaint raised", byName: req.auth!.name, at: new Date() }],
    });
    res.status(201).json({ complaint });
  })
);

router.patch(
  "/complaints/:id/status",
  requireRoles("owner", "warden"),
  asyncHandler(async (req, res) => {
    const schema = z.object({
      status: z.enum(["open", "in_progress", "resolved", "closed"]),
      note: z.string().min(2),
    });
    const { status, note } = schema.parse(req.body);
    const filter = getOrgFilter(req);
    const complaint = await Complaint.findOne({ _id: req.params.id, ...filter });
    if (!complaint) {
      res.status(404).json({ error: "Complaint not found" });
      return;
    }

    complaint.status = status;
    complaint.history.push({ status, note, byName: req.auth!.name, at: new Date() });
    await complaint.save();
    res.json({ complaint });
  })
);

/* OPS-3: Leave requests (no overlapping approved leave; guardian alert flag) */
router.get(
  "/leaves",
  requireRoles("owner", "warden", "resident"),
  asyncHandler(async (req, res) => {
    const hostelId = req.query.hostelId as string | undefined;
    const filter = getOrgFilter(req, hostelId);
    if (req.auth!.role === "resident") {
      if (!req.auth!.residentId || !Types.ObjectId.isValid(req.auth!.residentId)) {
        res.status(403).json({ error: "Resident profile is not linked to this account" });
        return;
      }
      filter.residentId = new Types.ObjectId(req.auth!.residentId);
    }

    const leaves = await Leave.find(filter)
      .populate("residentId", "name phone guardian")
      .populate("hostelId", "name code")
      .sort({ createdAt: -1 })
      .lean();
    res.json({ leaves });
  })
);

router.post(
  "/leaves",
  requireRoles("owner", "warden", "resident"),
  asyncHandler(async (req, res) => {
    const schema = z.object({
      hostelId: z.string(),
      residentId: z.string().optional(),
      from: z.string(),
      to: z.string(),
      reason: z.string().min(2),
      destination: z.string().optional(),
    });
    const data = schema.parse(req.body);
    const residentId = req.auth!.role === "resident" ? req.auth!.residentId! : data.residentId;
    if (!residentId || !Types.ObjectId.isValid(residentId)) {
      res.status(400).json({ error: "Valid residentId is required" });
      return;
    }

    const from = new Date(data.from);
    const to = new Date(data.to);
    if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime())) {
      res.status(400).json({ error: "Please provide valid leave start and end dates." });
      return;
    }
    if (to < from) {
      res.status(400).json({ error: "End date must be on or after start date" });
      return;
    }

    const orgId = new Types.ObjectId(req.auth!.orgId!);
    let targetHostelId: Types.ObjectId;
    if (req.auth!.role === "resident") {
      const resident = await Resident.findOne({ _id: residentId, orgId }).lean();
      if (!resident) {
        res.status(403).json({ error: "Resident profile is not linked to this account" });
        return;
      }
      if (data.hostelId && data.hostelId !== resident.hostelId.toString()) {
        res.status(403).json({ error: "You can only apply for leave in your own hostel." });
        return;
      }
      targetHostelId = resident.hostelId;
    } else {
      targetHostelId = await assertHostelAccess(req, data.hostelId);
    }

    // Check overlap with existing approved leaves
    const existingApproved = await Leave.find({
      orgId,
      residentId: new Types.ObjectId(residentId),
      status: "approved",
    }).lean();
    const overlaps = existingApproved.some((l) => rangesOverlap(from, to, new Date(l.from), new Date(l.to)));
    if (overlaps) {
      res.status(409).json({ error: "Overlaps with an existing approved leave" });
      return;
    }

    const leave = await Leave.create({
      orgId,
      hostelId: targetHostelId,
      residentId: new Types.ObjectId(residentId),
      from,
      to,
      reason: data.reason,
      destination: data.destination,
      status: "pending",
    });
    res.status(201).json({ leave });
  })
);

router.patch(
  "/leaves/:id/decision",
  requireRoles("owner", "warden"),
  asyncHandler(async (req, res) => {
    const schema = z.object({
      status: z.enum(["approved", "rejected"]),
      rejectionReason: z.string().optional(),
    });
    const { status, rejectionReason } = schema.parse(req.body);
    const filter = getOrgFilter(req);
    const leave = await Leave.findOne({ _id: req.params.id, ...filter }).populate("residentId", "name guardian");
    if (!leave) {
      res.status(404).json({ error: "Leave request not found" });
      return;
    }

    leave.status = status;
    leave.approvedBy = new Types.ObjectId(req.auth!.userId);
    if (rejectionReason) leave.rejectionReason = rejectionReason;

    const residentDoc = leave.residentId as unknown as { name?: string; guardian?: { phone?: string } };
    let guardianNotificationStatus = "not_configured";
    let guardianAlert = `No guardian phone recorded for ${status} leave.`;

    if (residentDoc?.guardian?.phone) {
      const wa = createWhatsAppService();
      const note = rejectionReason ? ` Reason: ${rejectionReason}.` : "";
      const text = `HostelFlow Alert: Leave request for ${residentDoc.name || "resident"} (${new Date(leave.from).toLocaleDateString("en-IN")} to ${new Date(leave.to).toLocaleDateString("en-IN")}) has been ${status}.${note}`;
      const result = await wa.sendTextMessage({ phone: residentDoc.guardian.phone, text });
      if (result.success && result.provider === "Mock WhatsApp") {
        leave.guardianNotified = false;
        leave.guardianNotifiedAt = undefined;
        guardianNotificationStatus = "queued_mock";
        guardianAlert = `Guardian alert queued in mock mode for ${status} leave (not delivered to parent phone).`;
      } else if (result.success) {
        leave.guardianNotified = true;
        leave.guardianNotifiedAt = new Date();
        guardianNotificationStatus = "sent";
        guardianAlert = `Guardian alert sent via WhatsApp for ${status} leave.`;
      } else {
        leave.guardianNotified = false;
        guardianNotificationStatus = "failed";
        guardianAlert = `Guardian alert not sent (${result.error || "WhatsApp credentials not configured"}).`;
      }
    }

    await leave.save();

    res.json({
      leave,
      guardianNotificationStatus,
      guardianAlert,
    });
  })
);

/* OPS-3: Cancel leave request (resident own pending, or warden/owner) */
router.post(
  "/leaves/:id/cancel",
  requireRoles("owner", "warden", "resident"),
  asyncHandler(async (req, res) => {
    if (!Types.ObjectId.isValid(String(req.params.id))) {
      res.status(400).json({ error: "Invalid leave id" });
      return;
    }
    const filter = getOrgFilter(req);
    if (req.auth!.role === "resident") {
      if (!req.auth!.residentId) {
        res.status(403).json({ error: "Resident profile is not linked to this account" });
        return;
      }
      filter.residentId = new Types.ObjectId(req.auth!.residentId);
    }
    const leave = await Leave.findOne({ _id: req.params.id, ...filter });
    if (!leave) {
      res.status(404).json({ error: "Leave request not found" });
      return;
    }
    if (!["pending", "approved"].includes(leave.status)) {
      res.status(409).json({ error: `Cannot cancel a ${leave.status} leave.` });
      return;
    }
    if (req.auth!.role === "resident" && leave.status !== "pending") {
      res.status(403).json({ error: "Only pending leave requests can be cancelled by residents." });
      return;
    }

    leave.status = "cancelled";
    await leave.save();
    res.json({ leave, message: "Leave request cancelled." });
  })
);

/* OPS-3: Mark resident returned from approved leave */
router.post(
  "/leaves/:id/returned",
  requireRoles("owner", "warden"),
  asyncHandler(async (req, res) => {
    if (!Types.ObjectId.isValid(String(req.params.id))) {
      res.status(400).json({ error: "Invalid leave id" });
      return;
    }
    const filter = getOrgFilter(req);
    const leave = await Leave.findOne({ _id: req.params.id, ...filter });
    if (!leave) {
      res.status(404).json({ error: "Leave request not found" });
      return;
    }
    if (leave.status !== "approved") {
      res.status(409).json({ error: "Only approved leaves can be marked as returned." });
      return;
    }

    leave.status = "returned";
    await leave.save();
    res.json({ leave, message: "Resident marked returned from leave." });
  })
);

/* OPS-4, OPS-5, OPS-7: Gate Logs & Offline Batch Sync */
router.get(
  "/gate-logs",
  requireRoles("owner", "warden", "guard"),
  asyncHandler(async (req, res) => {
    const hostelId = req.query.hostelId as string | undefined;
    const filter = getOrgFilter(req, hostelId);
    const residentFields = req.auth!.role === "guard" ? "name phone qrCode status" : "name phone qrCode guardian status";
    const logs = await GateLog.find(filter)
      .populate("residentId", residentFields)
      .populate("hostelId", "name curfewTime")
      .sort({ at: -1 })
      .limit(100)
      .lean();

    // Compute currently out list: residents whose latest log is "exit" and status is active/on_notice
    // Excludes moved_out residents to prevent them from appearing in guard monitoring displays
    // Since logs are sorted by { at: -1 } (newest first), first occurrence per resident is the latest
    const latestByResident = new Map<string, typeof logs[number]>();
    for (const log of logs) {
      const rid = (log.residentId as unknown as { _id: Types.ObjectId })?._id?.toString();
      if (rid && !latestByResident.has(rid)) {
        latestByResident.set(rid, log);
      }
    }
    const currentlyOut = Array.from(latestByResident.values()).filter((l) => {
      const residentStatus = (l.residentId as unknown as { status?: string })?.status;
      // Only residents who have latest direction as "exit" are out
      return l.direction === "exit" && residentStatus !== "moved_out";
    });

    res.json({ logs, currentlyOut });
  })
);

router.post(
  "/gate-logs",
  requireRoles("owner", "warden", "guard"),
  asyncHandler(async (req, res) => {
    const schema = z.object({
      hostelId: z.string(),
      residentId: z.string().optional(),
      qrCode: z.string().optional(),
      direction: z.enum(["exit", "entry"]),
      at: z.string().optional(),
      clientId: z.string(),
      method: z.enum(["qr", "search", "offline_sync"]).default("qr"),
      note: z.string().optional(),
    });
    const data = schema.parse(req.body);
    const normalizedQr = data.qrCode ? data.qrCode.trim().toUpperCase() : "";
    const hasResidentId = Boolean(data.residentId && data.residentId.trim());
    if (!normalizedQr && !hasResidentId) {
      res.status(400).json({
        error: "Please select a resident or enter a valid QR code.",
        code: "RESIDENT_OR_QR_REQUIRED",
      });
      return;
    }
    if (hasResidentId && !Types.ObjectId.isValid(data.residentId!)) {
      res.status(400).json({ error: "Invalid residentId" });
      return;
    }
    const orgId = new Types.ObjectId(req.auth!.orgId!);
    const hostelId = await assertHostelAccess(req, data.hostelId);

    // Idempotency check via clientId (OPS-7)
    const dup = await GateLog.findOne({ clientId: data.clientId }).lean();
    if (dup) {
      res.json({ log: dup, deduplicated: true });
      return;
    }

    const byQr = normalizedQr
      ? await Resident.findOne({ orgId, hostelId, qrCode: normalizedQr }).lean()
      : null;
    const byId = hasResidentId
      ? await Resident.findOne({ _id: data.residentId, orgId, hostelId }).lean()
      : null;

    if (normalizedQr && hasResidentId && byQr && byId && byQr._id.toString() !== byId._id.toString()) {
      res.status(400).json({
        error: "QR code does not match the selected resident.",
        code: "QR_RESIDENT_MISMATCH",
      });
      return;
    }

    const resident = normalizedQr ? byQr : byId;
    if (!resident) {
      res.status(404).json({
        error: normalizedQr
          ? "Invalid QR code or resident does not belong to this hostel."
          : "Resident not found in this hostel.",
        code: "INVALID_QR_OR_RESIDENT",
      });
      return;
    }
    if (resident.status !== "active" && resident.status !== "on_notice") {
      res.status(403).json({
        error: `Resident ${resident.name} is inactive (${resident.status.replace("_", " ")}) and cannot record gate movements.`,
        code: "RESIDENT_INACTIVE",
      });
      return;
    }

    // Prevent duplicate consecutive live movement in the same direction (OPS-4, OPS-5)
    // Check latest log at or before the recorded time to handle delayed offline records
    if (data.method !== "offline_sync") {
      const recordTime = data.at ? new Date(data.at) : new Date();
      const latest = await GateLog.findOne({ 
        orgId, 
        hostelId, 
        residentId: resident._id,
        at: { $lte: recordTime }
      }).sort({ at: -1 }).lean();
      if (latest && latest.direction === data.direction) {
        res.status(409).json({
          error: `Invalid movement: ${resident.name} is already marked as ${data.direction === "exit" ? "OUT" : "IN"}.`,
          code: "INVALID_CONSECUTIVE_MOVEMENT",
        });
        return;
      }
    }

    const hostel = await Hostel.findById(hostelId).lean();
    const at = data.at ? new Date(data.at) : new Date();
    const isLateReturn = data.direction === "entry" && isPastCurfew(at, hostel?.curfewTime || "22:30");

    const log = await GateLog.create({
      orgId,
      hostelId,
      residentId: resident._id,
      direction: data.direction,
      at,
      guardId: new Types.ObjectId(req.auth!.userId),
      clientId: data.clientId,
      method: data.method,
      note: data.note,
      isLateReturn,
    });

    let guardianLateAlertStatus = "not_applicable";
    let guardianAlert: string | undefined;

    if (isLateReturn) {
      if (resident.guardian?.phone) {
        const wa = createWhatsAppService();
        const text = `HostelFlow Alert: ${resident.name} returned after curfew (${hostel?.curfewTime || "22:30"}) at ${at.toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" })}.`;
        const result = await wa.sendTextMessage({ phone: resident.guardian.phone, text });
        if (result.success && result.provider === "Mock WhatsApp") {
          guardianLateAlertStatus = "queued_mock";
          guardianAlert = "Late return flagged. Guardian alert queued in mock mode (not delivered).";
        } else if (result.success) {
          guardianLateAlertStatus = "sent";
          guardianAlert = "Late return flagged. Guardian alert sent via WhatsApp.";
        } else {
          guardianLateAlertStatus = "failed";
          guardianAlert = `Late return flagged. Guardian alert not sent (${result.error || "WhatsApp not configured"}).`;
        }
      } else {
        guardianLateAlertStatus = "no_guardian_phone";
        guardianAlert = "Late return flagged. No guardian phone on file.";
      }
    }

    res.status(201).json({
      log,
      isLateReturn,
      guardianLateAlertStatus,
      guardianAlert,
    });
  })
);

/* OPS-7: Batch sync offline gate logs with consecutive movement validation and chronological processing */
router.post(
  "/gate-logs/sync",
  requireRoles("owner", "warden", "guard"),
  asyncHandler(async (req, res) => {
    const schema = z.object({
      entries: z.array(
        z.object({
          hostelId: z.string(),
          residentId: z.string(),
          direction: z.enum(["exit", "entry"]),
          at: z.string(),
          clientId: z.string(),
          note: z.string().optional(),
        })
      ),
    });
    const { entries } = schema.parse(req.body);
    const orgId = new Types.ObjectId(req.auth!.orgId!);
    
    let synced = 0;
    let deduplicated = 0;
    let rejected = 0;
    
    const hostelCurfewCache = new Map<string, string>();
    // Track latest direction per resident to validate consecutive movements during batch processing
    const residentLatestDir = new Map<string, { direction: string; at: Date }>();

    // Sort entries chronologically for consistent state tracking
    const sortedEntries = [...entries].sort((a, b) => new Date(a.at).getTime() - new Date(b.at).getTime());

    for (const e of sortedEntries) {
      // Check for duplicate clientId (idempotency - OPS-7)
      const exists = await GateLog.findOne({ clientId: e.clientId }).lean();
      if (exists) {
        deduplicated++;
        continue;
      }

      // Validate hostel and resident IDs
      if (!Types.ObjectId.isValid(e.hostelId) || !Types.ObjectId.isValid(e.residentId)) {
        rejected++;
        continue;
      }

      try {
        const hId = await assertHostelAccess(req, e.hostelId);
        const resident = await Resident.findOne({ 
          _id: e.residentId, 
          orgId, 
          hostelId: hId, 
          status: { $in: ["active", "on_notice"] } 
        }).select("_id name").lean();
        
        if (!resident) {
          rejected++;
          continue;
        }

        const recordKey = `${hId.toString()}:${resident._id.toString()}`;
        const recordTime = new Date(e.at);

        // Check consecutive movement in database (from already-synced logs)
        const dbLatest = await GateLog.findOne({ 
          orgId, 
          hostelId: hId, 
          residentId: resident._id,
          at: { $lte: recordTime }
        }).sort({ at: -1 }).lean();

        // Check consecutive movement in current batch
        const batchLatest = residentLatestDir.get(recordKey);

        // Determine what the latest movement state is (prioritize database, then batch)
        const latestState = dbLatest || (batchLatest ? { direction: batchLatest.direction, at: batchLatest.at } : null);

        // Reject if same direction as latest
        if (latestState && latestState.direction === e.direction) {
          rejected++;
          continue;
        }

        // Fetch hostel curfew time
        const hKey = hId.toString();
        if (!hostelCurfewCache.has(hKey)) {
          const h = await Hostel.findById(hId).select("curfewTime").lean();
          hostelCurfewCache.set(hKey, h?.curfewTime || "22:30");
        }

        // Create the log entry
        const isLateReturn = e.direction === "entry" && isPastCurfew(recordTime, hostelCurfewCache.get(hKey)!);
        await GateLog.create({
          orgId,
          hostelId: hId,
          residentId: resident._id,
          direction: e.direction,
          at: recordTime,
          guardId: new Types.ObjectId(req.auth!.userId),
          clientId: e.clientId,
          method: "offline_sync",
          note: e.note,
          isLateReturn,
        });

        // Update batch tracking
        residentLatestDir.set(recordKey, { direction: e.direction, at: recordTime });
        synced++;
      } catch (error) {
        // Authorization or other errors
        rejected++;
        continue;
      }
    }

    res.json({ synced, deduplicated, rejected, total: entries.length });
  })
);

/* OPS-6: Visitors */
router.get(
  "/visitors",
  requireRoles("owner", "warden", "guard"),
  asyncHandler(async (req, res) => {
    const hostelId = req.query.hostelId as string | undefined;
    const filter = getOrgFilter(req, hostelId);
    const visitors = await Visitor.find(filter)
      .populate("residentId", "name phone")
      .sort({ inAt: -1 })
      .limit(100)
      .lean();
    res.json({ visitors });
  })
);

router.post(
  "/visitors",
  requireRoles("owner", "warden", "guard"),
  asyncHandler(async (req, res) => {
    const schema = z.object({
      hostelId: z.string(),
      residentId: z.string(),
      name: z.string().min(2),
      phone: z.string().min(8),
      purpose: z.string().optional(),
    });
    const data = schema.parse(req.body);
    if (!Types.ObjectId.isValid(data.residentId)) {
      res.status(400).json({ error: "Invalid residentId" });
      return;
    }
    const orgId = new Types.ObjectId(req.auth!.orgId!);
    const hId = await assertHostelAccess(req, data.hostelId);
    const resident = await Resident.findOne({ _id: data.residentId, orgId, hostelId: hId }).select("_id").lean();
    if (!resident) {
      res.status(404).json({ error: "Resident not found in the selected hostel" });
      return;
    }
    const visitor = await Visitor.create({
      orgId,
      hostelId: hId,
      residentId: resident._id,
      name: data.name,
      phone: data.phone,
      purpose: data.purpose,
      inAt: new Date(),
      guardId: new Types.ObjectId(req.auth!.userId),
    });
    res.status(201).json({ visitor });
  })
);

router.patch(
  "/visitors/:id/checkout",
  requireRoles("owner", "warden", "guard"),
  asyncHandler(async (req, res) => {
    const visitorId = String(req.params.id);
    if (!Types.ObjectId.isValid(visitorId)) {
      res.status(400).json({ error: "Invalid visitor id" });
      return;
    }
    const filter = getOrgFilter(req);
    const existing = await Visitor.findOne({ _id: visitorId, ...filter });
    if (!existing) {
      res.status(404).json({ error: "Visitor not found" });
      return;
    }
    if (existing.outAt) {
      res.status(409).json({ error: "Visitor is already checked out" });
      return;
    }
    existing.outAt = new Date();
    await existing.save();
    res.json({ visitor: existing });
  })
);

/* COM-1: Notices & Read Receipts */
router.get(
  "/notices",
  asyncHandler(async (req, res) => {
    const hostelId = req.query.hostelId as string | undefined;
    const filter = getOrgFilter(req, hostelId);
    const readerId = req.auth!.residentId || req.auth!.userId;

    if (req.auth!.role === "resident") {
      if (!req.auth!.residentId || !Types.ObjectId.isValid(req.auth!.residentId)) {
        res.status(403).json({ error: "Resident profile is not linked to this account" });
        return;
      }
      const resident = await Resident.findOne({ _id: req.auth!.residentId, orgId: filter.orgId })
        .populate("currentRoomId", "floor number")
        .lean();
      if (!resident) {
        res.status(404).json({ error: "Resident profile not found" });
        return;
      }
      const room = resident.currentRoomId as unknown as { floor?: number; number?: string } | undefined;
      const audienceOr: Array<Record<string, unknown>> = [{ audienceType: "hostel" }];
      if (room?.floor !== undefined) {
        audienceOr.push({ audienceType: "floor", audienceValue: String(room.floor) });
      }
      if (room?.number) {
        audienceOr.push({ audienceType: "room", audienceValue: String(room.number) });
      }
      filter.hostelId = resident.hostelId;
      filter.$or = audienceOr;
    }

    const notices = await Notice.find(filter).sort({ pinned: -1, createdAt: -1 }).lean();
    const enriched = notices.map((n) => ({
      ...n,
      isRead: (n.readBy || []).some((r) => r.residentId?.toString() === readerId),
    }));
    res.json({ notices: enriched });
  })
);

router.post(
  "/notices",
  requireRoles("owner", "warden"),
  asyncHandler(async (req, res) => {
    const schema = z.object({
      hostelId: z.string(),
      title: z.string().min(2),
      body: z.string().min(2),
      audienceType: z.enum(["hostel", "floor", "room"]).default("hostel"),
      audienceValue: z.string().optional(),
      pinned: z.boolean().default(false),
    });
    const data = schema.parse(req.body);
    const hId = await assertHostelAccess(req, data.hostelId);
    const notice = await Notice.create({
      orgId: new Types.ObjectId(req.auth!.orgId!),
      hostelId: hId,
      title: data.title,
      body: data.body,
      audienceType: data.audienceType,
      audienceValue: data.audienceValue,
      pinned: data.pinned,
      postedBy: new Types.ObjectId(req.auth!.userId),
    });
    res.status(201).json({ notice });
  })
);

router.post(
  "/notices/:id/read",
  asyncHandler(async (req, res) => {
    if (!Types.ObjectId.isValid(String(req.params.id))) {
      res.status(400).json({ error: "Invalid notice id" });
      return;
    }
    const filter = getOrgFilter(req);
    if (req.auth!.role === "resident") {
      if (!req.auth!.residentId || !Types.ObjectId.isValid(req.auth!.residentId)) {
        res.status(403).json({ error: "Resident profile is not linked to this account" });
        return;
      }
      const resident = await Resident.findOne({ _id: req.auth!.residentId, orgId: filter.orgId })
        .select("hostelId")
        .lean();
      if (!resident) {
        res.status(404).json({ error: "Resident profile not found" });
        return;
      }
      filter.hostelId = resident.hostelId;
    }
    const notice = await Notice.findOne({ _id: req.params.id, ...filter });
    if (!notice) {
      res.status(404).json({ error: "Notice not found" });
      return;
    }
    const rid = req.auth!.residentId || req.auth!.userId;
    const already = notice.readBy.some((r) => r.residentId?.toString() === rid);
    if (!already) {
      notice.readBy.push({
        residentId: new Types.ObjectId(rid),
        name: req.auth!.name,
        at: new Date(),
      });
      await notice.save();
    }
    res.json({ notice, acknowledged: true });
  })
);

/* COM-2: Date-wise Meal Attendance & Opt-Out Summary (Owner & Warden scoped by org + assigned hostels) */
router.get(
  "/menu/summary",
  requireRoles("owner", "warden"),
  asyncHandler(async (req, res) => {
    const hostelId = req.query.hostelId as string | undefined;
    const rawDate = typeof req.query.date === "string" ? req.query.date.trim() : "";
    const mealFilter =
      req.query.meal === "breakfast" || req.query.meal === "lunch" || req.query.meal === "dinner"
        ? (req.query.meal as "breakfast" | "lunch" | "dinner")
        : null;

    const now = new Date();
    const todayStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
    const targetDate = /^\d{4}-\d{2}-\d{2}$/.test(rawDate) ? rawDate : todayStr;

    const filter = getOrgFilter(req, hostelId);

    const eligibleResidents = await Resident.find({
      ...filter,
      status: { $in: ["active", "on_notice"] },
      foodIncluded: true,
    })
      .select("name phone hostelId currentRoomId currentBedId status")
      .populate("hostelId", "name code mealOptOutCutoffHour")
      .populate("currentRoomId", "number floor")
      .populate("currentBedId", "label")
      .sort({ name: 1 })
      .lean();

    const eligibleIds = eligibleResidents.map((r) => r._id);
    const eligibleIdSet = new Set(eligibleIds.map((id) => id.toString()));

    const optOutQuery: Record<string, unknown> = {
      ...filter,
      date: targetDate,
      residentId: { $in: eligibleIds },
    };
    if (mealFilter) optOutQuery.meal = mealFilter;

    const dateOptOuts = eligibleIds.length > 0 ? await MealOptOut.find(optOutQuery).lean() : [];

    const optedOutByMeal: Record<"breakfast" | "lunch" | "dinner", Set<string>> = {
      breakfast: new Set<string>(),
      lunch: new Set<string>(),
      dinner: new Set<string>(),
    };

    for (const o of dateOptOuts) {
      const rid = o.residentId.toString();
      if (eligibleIdSet.has(rid)) {
        optedOutByMeal[o.meal].add(rid);
      }
    }

    let cutoffHour = 20;
    if (hostelId && Types.ObjectId.isValid(hostelId)) {
      const h = await Hostel.findOne({ _id: hostelId, orgId: filter.orgId })
        .select("mealOptOutCutoffHour")
        .lean();
      if (typeof h?.mealOptOutCutoffHour === "number") cutoffHour = h.mealOptOutCutoffHour;
    } else if (eligibleResidents.length > 0) {
      const firstHostel = eligibleResidents[0].hostelId as unknown as { mealOptOutCutoffHour?: number } | null;
      if (typeof firstHostel?.mealOptOutCutoffHour === "number") cutoffHour = firstHostel.mealOptOutCutoffHour;
    }

    const totalEligibleResidents = eligibleResidents.length;
    const optOutCounts = {
      breakfast: optedOutByMeal.breakfast.size,
      lunch: optedOutByMeal.lunch.size,
      dinner: optedOutByMeal.dinner.size,
    };
    const expectedCounts = {
      breakfast: Math.max(0, totalEligibleResidents - optOutCounts.breakfast),
      lunch: Math.max(0, totalEligibleResidents - optOutCounts.lunch),
      dinner: Math.max(0, totalEligibleResidents - optOutCounts.dinner),
    };

    const residents = eligibleResidents.map((r) => {
      const rid = r._id.toString();
      const hostelDoc = r.hostelId as unknown as { _id?: Types.ObjectId; name?: string; code?: string } | null;
      const roomDoc = r.currentRoomId as unknown as { number?: string } | null;
      const bedDoc = r.currentBedId as unknown as { label?: string } | null;
      return {
        _id: rid,
        name: r.name,
        phone: r.phone,
        hostelName: hostelDoc?.name || "",
        hostelCode: hostelDoc?.code || "",
        roomNumber: roomDoc?.number || "—",
        bedLabel: bedDoc?.label || "—",
        status: r.status,
        breakfast: optedOutByMeal.breakfast.has(rid) ? "opted_out" : "expected",
        lunch: optedOutByMeal.lunch.has(rid) ? "opted_out" : "expected",
        dinner: optedOutByMeal.dinner.has(rid) ? "opted_out" : "expected",
      };
    });

    res.json({
      date: targetDate,
      mealFilter: mealFilter || "all",
      cutoffHour,
      totalEligibleResidents,
      optOutCounts,
      expectedCounts,
      residents,
    });
  })
);

/* COM-2: Weekly Menu & Meal Opt-Outs */
router.get(
  "/menu",
  asyncHandler(async (req, res) => {
    const hostelId = req.query.hostelId as string | undefined;
    const filter = getOrgFilter(req, hostelId);
    const optOutFilter: Record<string, unknown> = { ...filter };
    let targetHostelId: Types.ObjectId | undefined;

    if (req.auth!.role === "resident") {
      if (!req.auth!.residentId || !Types.ObjectId.isValid(req.auth!.residentId)) {
        res.status(403).json({ error: "Resident profile is not linked to this account" });
        return;
      }
      const resident = await Resident.findOne({ _id: req.auth!.residentId, orgId: filter.orgId })
        .select("hostelId")
        .lean();
      if (!resident) {
        res.status(404).json({ error: "Resident profile not found" });
        return;
      }
      filter.hostelId = resident.hostelId;
      optOutFilter.hostelId = resident.hostelId;
      optOutFilter.residentId = new Types.ObjectId(req.auth!.residentId);
      targetHostelId = resident.hostelId;
    } else if (hostelId && Types.ObjectId.isValid(hostelId)) {
      targetHostelId = new Types.ObjectId(hostelId);
    }

    const hostelDoc = targetHostelId
      ? await Hostel.findById(targetHostelId).select("mealOptOutCutoffHour").lean()
      : null;
    const cutoffHour = hostelDoc?.mealOptOutCutoffHour ?? 20;

    // Get current and future menus
    const menus = await WeeklyMenu.find(filter)
      .sort({ weekStart: -1 })
      .lean();

    // Find current or next week's menu
    const today = new Date().toISOString().split("T")[0];
    const currentMenu = menus.find((m) => m.weekStart <= today) || menus[0] || null;

    const optOuts = await MealOptOut.find(optOutFilter)
      .sort({ date: -1 })
      .limit(1000)
      .lean();

    res.json({ menu: currentMenu, optOuts, cutoffHour, allMenus: menus.slice(0, 5) });
  })
);

router.post(
  "/menu",
  requireRoles("owner", "warden"),
  asyncHandler(async (req, res) => {
    const schema = z.object({
      hostelId: z.string(),
      weekStart: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      days: z.array(
        z.object({
          day: z.string(),
          breakfast: z.string().default(""),
          lunch: z.string().default(""),
          dinner: z.string().default(""),
        })
      ).min(7).max(7),
    });
    const data = schema.parse(req.body);
    const orgId = new Types.ObjectId(req.auth!.orgId!);
    const hId = await assertHostelAccess(req, data.hostelId);

    // Check organisation subscription status
    const { Organisation } = await import("../models");
    const org = await Organisation.findById(orgId).lean();
    if (org && ["suspended", "read_only", "cancelled"].includes(org.subscriptionStatus)) {
      res.status(403).json({
        error: `Organisation is ${org.subscriptionStatus.replace("_", " ")}. Read-only mode enforced.`,
      });
      return;
    }

    // Create or update menu (upsert)
    const menu = await WeeklyMenu.findOneAndUpdate(
      { hostelId: hId, weekStart: data.weekStart },
      {
        orgId,
        hostelId: hId,
        weekStart: data.weekStart,
        days: data.days,
      },
      { upsert: true, new: true }
    );

    // Log audit trail
    await logAudit({
      orgId,
      userId: req.auth!.userId,
      userName: req.auth!.name,
      action: "MENU_PUBLISHED",
      entity: "menu",
      entityId: menu._id.toString(),
      after: { weekStart: menu.weekStart, daysCount: menu.days.length },
    });

    res.status(201).json({ menu });
  })
);

router.post(
  "/menu/opt-out",
  asyncHandler(async (req, res) => {
    const schema = z.object({
      hostelId: z.string(),
      date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      meal: z.enum(["breakfast", "lunch", "dinner"]),
    });
    const data = schema.parse(req.body);

    if (req.auth!.role !== "resident" && !req.auth!.residentId) {
      res.status(403).json({ error: "Only residents can opt out of meals" });
      return;
    }

    const residentId = req.auth!.residentId || req.auth!.userId;
    const orgId = new Types.ObjectId(req.auth!.orgId!);
    if (!Types.ObjectId.isValid(data.hostelId)) {
      res.status(400).json({ error: "Invalid hostelId" });
      return;
    }
    const hId = new Types.ObjectId(data.hostelId);

    // Check if resident is scoped to this hostel and active
    if (req.auth!.role === "resident") {
      const resident = await Resident.findOne({
        _id: residentId,
        orgId,
        hostelId: hId,
        status: { $in: ["active", "on_notice"] },
      }).lean();
      if (!resident) {
        res.status(403).json({ error: "You are not an active resident in this hostel" });
        return;
      }
    }

    const now = new Date();
    const todayStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
    if (data.date < todayStr) {
      res.status(400).json({ error: "Cannot opt out of a past meal date.", code: "PAST_MEAL_DATE" });
      return;
    }

    const hostel = await Hostel.findOne({ _id: hId, orgId }).select("mealOptOutCutoffHour").lean();
    const cutoffHour = hostel?.mealOptOutCutoffHour ?? 20;
    const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
    const tomorrowStr = `${tomorrow.getFullYear()}-${String(tomorrow.getMonth() + 1).padStart(2, "0")}-${String(tomorrow.getDate()).padStart(2, "0")}`;

    if (data.date === todayStr) {
      res.status(400).json({
        error: `Meal opt-out for today has already closed (cutoff is ${String(cutoffHour).padStart(2, "0")}:00 the evening before).`,
        code: "OPT_OUT_CUTOFF_PASSED",
      });
      return;
    }
    if (data.date === tomorrowStr && now.getHours() >= cutoffHour) {
      res.status(400).json({
        error: `Opt-out cutoff (${String(cutoffHour).padStart(2, "0")}:00) has passed for tomorrow's meals.`,
        code: "OPT_OUT_CUTOFF_PASSED",
      });
      return;
    }

    const existing = await MealOptOut.findOne({
      residentId: new Types.ObjectId(residentId),
      date: data.date,
      meal: data.meal,
    }).lean();
    if (existing) {
      res.status(409).json({
        error: `You have already opted out of ${data.meal} on ${data.date}.`,
        code: "DUPLICATE_OPT_OUT",
      });
      return;
    }

    const optOut = await MealOptOut.create({
      orgId,
      hostelId: hId,
      residentId: new Types.ObjectId(residentId),
      date: data.date,
      meal: data.meal,
    });

    res.status(201).json({ optOut, message: "Meal opted out successfully" });
  })
);

router.delete(
  "/menu/opt-out/:id",
  asyncHandler(async (req, res) => {
    if (req.auth!.role !== "resident" && !req.auth!.residentId) {
      res.status(403).json({ error: "Only residents can manage opt-outs" });
      return;
    }

    const residentId = req.auth!.residentId || req.auth!.userId;
    const filter = getOrgFilter(req);

    const optOut = await MealOptOut.findOneAndDelete({
      _id: req.params.id,
      residentId: new Types.ObjectId(residentId),
      ...filter,
    });

    if (!optOut) {
      res.status(404).json({ error: "Opt-out record not found" });
      return;
    }

    res.json({ message: "Opt-out cancelled" });
  })
);

/* REP-1: Owner / Staff Dashboard KPIs */
router.get(
  "/dashboard",
  requireRoles("owner", "warden", "accountant"),
  asyncHandler(async (req, res) => {
    const hostelId = req.query.hostelId as string | undefined;
    const filter = getOrgFilter(req, hostelId);

    const [
      beds,
      invoices,
      payments,
      expenses,
      deposits,
      openComplaints,
      overdueComplaints,
      pendingLeaves,
      recentPayments,
      recentLogs,
    ] = await Promise.all([
      Bed.find(filter).select("status").lean(),
      Invoice.find({ ...filter, status: { $ne: "reversed" } })
        .select("totalPaise paidPaise lateFeePaise status period")
        .lean(),
      Payment.find({ ...filter, status: "captured" }).select("amountPaise paidAt mode").lean(),
      Expense.find({ ...filter, status: "recorded" }).select("amountPaise category").lean(),
      Deposit.find({ ...filter, status: "held" }).select("heldPaise").lean(),
      Complaint.countDocuments({ ...filter, status: { $in: ["open", "in_progress"] } }),
      Complaint.countDocuments({
        ...filter,
        status: { $in: ["open", "in_progress"] },
        dueAt: { $lt: new Date() },
      }),
      Leave.countDocuments({ ...filter, status: "pending" }),
      Payment.find({ ...filter, status: "captured" })
        .populate("residentId", "name")
        .sort({ paidAt: -1 })
        .limit(5)
        .lean(),
      GateLog.find(filter)
        .populate("residentId", "name")
        .sort({ at: -1 })
        .limit(5)
        .lean(),
    ]);

    const totalBeds = beds.length;
    const occupiedBeds = beds.filter((b) => b.status === "occupied").length;
    const vacantBeds = beds.filter((b) => b.status === "vacant").length;
    const onNoticeBeds = beds.filter((b) => b.status === "on_notice").length;
    const reservedBeds = beds.filter((b) => b.status === "reserved").length;
    const maintenanceBeds = beds.filter((b) => b.status === "maintenance").length;
    const occupancyRate = totalBeds > 0 ? Math.round(((occupiedBeds + onNoticeBeds) / totalBeds) * 100) : 0;

    const totalBilledPaise = invoices.reduce((s, i) => s + i.totalPaise + i.lateFeePaise, 0);
    const totalCollectedPaise = payments.reduce((s, p) => s + p.amountPaise, 0);
    const totalDuesPaise = invoices.reduce(
      (s, i) => s + Math.max(0, i.totalPaise + i.lateFeePaise - i.paidPaise),
      0
    );
    const totalExpensesPaise = expenses.reduce((s, e) => s + e.amountPaise, 0);
    const totalDepositsHeldPaise = deposits.reduce((s, d) => s + d.heldPaise, 0);

    const expensesByCategory: Record<string, number> = {};
    for (const e of expenses) {
      expensesByCategory[e.category] = (expensesByCategory[e.category] || 0) + e.amountPaise;
    }

    res.json({
      occupancy: { totalBeds, occupiedBeds, vacantBeds, onNoticeBeds, reservedBeds, maintenanceBeds, occupancyRate },
      finance: {
        totalBilledPaise,
        totalCollectedPaise,
        totalDuesPaise,
        totalExpensesPaise,
        totalDepositsHeldPaise,
        netOperatingPaise: totalCollectedPaise - totalExpensesPaise,
        collectionRate: totalBilledPaise > 0 ? Math.round((totalCollectedPaise / totalBilledPaise) * 100) : 0,
      },
      operations: { openComplaints, overdueComplaints, pendingLeaves },
      expensesByCategory,
      recentPayments,
      recentLogs,
    });
  })
);

/* Audit Log Viewer */
router.get(
  "/audit-logs",
  requireRoles("owner", "super_admin"),
  asyncHandler(async (req, res) => {
    const filter = req.auth!.role === "super_admin" ? {} : { orgId: new Types.ObjectId(req.auth!.orgId!) };
    const logs = await AuditLog.find(filter).sort({ at: -1 }).limit(100).lean();
    res.json({ logs });
  })
);

/* Audit Log CSV Export (formula-injection safe; Business/Enterprise plan for Owners, always allowed for Super Admin) */
router.get(
  "/audit-logs/export",
  requireRoles("owner", "super_admin"),
  asyncHandler(async (req, res) => {
    if (req.auth!.role === "owner" && req.auth!.orgId) {
      const { Organisation } = await import("../models");
      const org = await Organisation.findById(req.auth!.orgId).populate("planId").lean();
      const planCode = (org?.planId as unknown as { code?: string } | null)?.code;
      if (planCode && !["business", "enterprise"].includes(planCode)) {
        res.status(403).json({
          error: "Audit log CSV export is available on Business and Enterprise plans. Please upgrade.",
          code: "PLAN_FEATURE_RESTRICTED",
        });
        return;
      }
    }

    const filter = req.auth!.role === "super_admin" ? {} : { orgId: new Types.ObjectId(req.auth!.orgId!) };
    const logs = await AuditLog.find(filter).sort({ at: -1 }).limit(1000).lean();

    const headers = ["Timestamp", "Action", "Entity", "Entity ID", "User", "Details"];
    const lines = [
      headers.map(escapeCsvCell).join(","),
      ...logs.map((l) =>
        [
          new Date(l.at).toISOString(),
          l.action,
          l.entity,
          l.entityId || "",
          l.userName || "",
          l.after ? JSON.stringify(l.after) : "",
        ]
          .map(escapeCsvCell)
          .join(",")
      ),
    ];

    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="hostelflow-audit-logs-${Date.now()}.csv"`);
    res.send(lines.join("\n"));
  })
);

export default router;
