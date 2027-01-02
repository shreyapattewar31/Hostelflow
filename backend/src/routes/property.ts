import { Router } from "express";
import bcrypt from "bcryptjs";
import { Types } from "mongoose";
import { z } from "zod";
import crypto from "crypto";
import { Allotment, Bed, Hostel, Organisation, Plan, Resident, Room, User } from "../models";
import { assertHostelAccess, getOrgFilter, requireAuth, requireRoles, validateOrgHostelIds } from "../middleware/auth";
import { asyncHandler } from "../utils/helpers";
import { logAudit } from "../utils/audit";
import { rupeesToPaise } from "../utils/billingRules";

const router = Router();
router.use(requireAuth);

/* Helper to check SaaS plan bed limit (Page 8: warn at 90%, block at 100%) */
async function checkBedLimit(orgId: string, additionalBeds: number) {
  const org = await Organisation.findById(orgId).populate("planId").lean();
  const plan = org?.planId as unknown as { bedLimit: number; name: string; isCustomPricing?: boolean } | undefined;
  const currentBeds = await Bed.countDocuments({ orgId: new Types.ObjectId(orgId) });
  const limit =
    typeof org?.customBedLimit === "number" && org.customBedLimit > 0
      ? org.customBedLimit
      : (plan?.bedLimit ?? 50);
  if (limit === -1) {
    return {
      currentBeds,
      limit: -1,
      planName: plan?.name ?? "Enterprise",
      percentUsed: 0,
      allowed: true,
      warning: false,
    };
  }
  const after = currentBeds + additionalBeds;
  return {
    currentBeds,
    limit,
    planName: plan?.name ?? "Trial",
    percentUsed: Math.round((currentBeds / limit) * 100),
    allowed: after <= limit,
    warning: after / limit >= 0.9,
  };
}

/* Hostels list */
router.get(
  "/hostels",
  asyncHandler(async (req, res) => {
    const filter = getOrgFilter(req);
    const query: Record<string, unknown> = { orgId: filter.orgId, deleted: false };
    if (filter.hostelId) {
      query._id = filter.hostelId;
    }
    const hostels = await Hostel.find(query).sort({ createdAt: 1 }).lean();

    const enriched = await Promise.all(
      hostels.map(async (h) => {
        const [totalBeds, occupied, onNotice, reserved, vacant, maintenance] = await Promise.all([
          Bed.countDocuments({ hostelId: h._id }),
          Bed.countDocuments({ hostelId: h._id, status: "occupied" }),
          Bed.countDocuments({ hostelId: h._id, status: "on_notice" }),
          Bed.countDocuments({ hostelId: h._id, status: "reserved" }),
          Bed.countDocuments({ hostelId: h._id, status: "vacant" }),
          Bed.countDocuments({ hostelId: h._id, status: "maintenance" }),
        ]);
        return {
          ...h,
          bedStats: { totalBeds, occupied, onNotice, reserved, vacant, maintenance },
        };
      })
    );

    const orgId = req.auth!.orgId;
    const canViewPlanUsage = req.auth!.role === "owner" || req.auth!.role === "super_admin";
    const planUsage = orgId && canViewPlanUsage ? await checkBedLimit(orgId, 0) : null;

    res.json({ hostels: enriched, planUsage });
  })
);

/* GET single hostel with bed stats (scoped to org & staff assigned hostels) */
router.get(
  "/hostels/:id",
  asyncHandler(async (req, res) => {
    const hostelIdParam = String(req.params.id);
    const hostelId = await assertHostelAccess(req, hostelIdParam);
    const hostel = await Hostel.findOne({ _id: hostelId, deleted: false }).lean();
    if (!hostel) {
      res.status(404).json({ error: "Hostel not found" });
      return;
    }

    const [totalBeds, occupied, onNotice, reserved, vacant, maintenance] = await Promise.all([
      Bed.countDocuments({ hostelId: hostel._id }),
      Bed.countDocuments({ hostelId: hostel._id, status: "occupied" }),
      Bed.countDocuments({ hostelId: hostel._id, status: "on_notice" }),
      Bed.countDocuments({ hostelId: hostel._id, status: "reserved" }),
      Bed.countDocuments({ hostelId: hostel._id, status: "vacant" }),
      Bed.countDocuments({ hostelId: hostel._id, status: "maintenance" }),
    ]);

    res.json({
      hostel: {
        ...hostel,
        bedStats: { totalBeds, occupied, onNotice, reserved, vacant, maintenance },
      },
    });
  })
);

/* ORG-2: Create hostel (Owner only) */
router.post(
  "/hostels",
  requireRoles("owner"),
  asyncHandler(async (req, res) => {
    const schema = z.object({
      name: z.string().trim().min(2).max(100),
      code: z.string().trim().min(2).max(8).regex(/^[a-zA-Z0-9-]+$/, "Code must be alphanumeric"),
      address: z.string().trim().min(2).max(250),
      city: z.string().trim().min(2).max(80),
      type: z.enum(["boys", "girls", "coed"]).default("coed"),
      curfewTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).default("22:30"),
      mealOptOutCutoffHour: z.number().int().min(0).max(23).optional(),
    });
    const data = schema.parse(req.body);
    const orgId = new Types.ObjectId(req.auth!.orgId!);
    const upperCode = data.code.toUpperCase();

    const org = await Organisation.findById(orgId).populate("planId").lean();
    const plan = org?.planId as unknown as { hostelLimit: number; name: string } | undefined;
    const currentCount = await Hostel.countDocuments({ orgId, deleted: false });
    if (plan && plan.hostelLimit !== -1 && currentCount >= plan.hostelLimit) {
      res.status(403).json({
        error: `Plan limit reached: ${plan.name} allows up to ${plan.hostelLimit} hostel(s). Please upgrade.`,
      });
      return;
    }

    const dupCode = await Hostel.findOne({ orgId, code: upperCode }).lean();
    if (dupCode) {
      res.status(409).json({ error: `A hostel with code "${upperCode}" already exists in this organisation.` });
      return;
    }

    const hostel = await Hostel.create({
      orgId,
      ...data,
      code: upperCode,
    });

    // Guard against concurrent hostel creation exceeding plan limit (works on standalone MongoDB)
    if (plan && plan.hostelLimit !== -1) {
      const activeHostels = await Hostel.find({ orgId, deleted: false })
        .select("_id")
        .sort({ createdAt: 1, _id: 1 })
        .lean();
      const rank = activeHostels.findIndex((h) => h._id.toString() === hostel._id.toString());
      if (rank >= plan.hostelLimit) {
        await Hostel.findByIdAndDelete(hostel._id);
        res.status(403).json({
          error: `Plan limit reached: ${plan.name} allows up to ${plan.hostelLimit} hostel(s). Please upgrade.`,
        });
        return;
      }
    }

    // Keep owner's assigned hostelIds up to date
    await User.findByIdAndUpdate(req.auth!.userId, { $addToSet: { hostelIds: hostel._id } });

    await logAudit({
      orgId,
      userId: req.auth!.userId,
      userName: req.auth!.name,
      action: "HOSTEL_CREATED",
      entity: "hostel",
      entityId: hostel._id.toString(),
      after: { name: hostel.name, code: hostel.code },
    });

    res.status(201).json({ hostel });
  })
);

/* Update hostel details & billing settings (strict allowlist) */
router.patch(
  "/hostels/:id",
  requireRoles("owner"),
  asyncHandler(async (req, res) => {
    const schema = z
      .object({
        name: z.string().min(2).max(100).optional(),
        address: z.string().min(2).max(250).optional(),
        city: z.string().min(2).max(80).optional(),
        type: z.enum(["boys", "girls", "coed"]).optional(),
        curfewTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).optional(),
        mealOptOutCutoffHour: z.number().int().min(0).max(23).optional(),
        billingSettings: z
          .object({
            invoiceDay: z.number().int().min(1).max(28).optional(),
            dueDay: z.number().int().min(1).max(28).optional(),
            lateFeePerDayPaise: z.number().int().min(0).optional(),
            lateFeeCapPaise: z.number().int().min(0).optional(),
            securityDepositMonths: z.number().int().min(0).max(12).optional(),
            noticePeriodDays: z.number().int().min(0).max(180).optional(),
            gstEnabled: z.boolean().optional(),
            gstRatePercent: z.number().min(0).max(28).optional(),
            waiverLimitPaise: z.number().int().min(0).optional(),
            reminderDaysBefore: z.array(z.number().int().min(0).max(30)).optional(),
            reminderDaysAfter: z.array(z.number().int().min(0).max(90)).optional(),
          })
          .strict()
          .optional(),
      })
      .strict();

    const parsed = schema.parse(req.body);
    const hostelIdParam = String(req.params.id);
    if (!Types.ObjectId.isValid(hostelIdParam)) {
      res.status(400).json({ error: "Invalid hostel id" });
      return;
    }

    const filter = getOrgFilter(req);
    const update: Record<string, unknown> = {};
    if (parsed.name !== undefined) update.name = parsed.name;
    if (parsed.address !== undefined) update.address = parsed.address;
    if (parsed.city !== undefined) update.city = parsed.city;
    if (parsed.type !== undefined) update.type = parsed.type;
    if (parsed.curfewTime !== undefined) update.curfewTime = parsed.curfewTime;
    if (parsed.mealOptOutCutoffHour !== undefined) update.mealOptOutCutoffHour = parsed.mealOptOutCutoffHour;
    if (parsed.billingSettings) {
      for (const [k, v] of Object.entries(parsed.billingSettings)) {
        if (v !== undefined) update[`billingSettings.${k}`] = v;
      }
    }

    if (Object.keys(update).length === 0) {
      res.status(400).json({ error: "No editable fields provided" });
      return;
    }

    const hostel = await Hostel.findOneAndUpdate(
      { _id: req.params.id, orgId: filter.orgId, deleted: false },
      { $set: update },
      { new: true, runValidators: true }
    );
    if (!hostel) {
      res.status(404).json({ error: "Hostel not found" });
      return;
    }

    await logAudit({
      orgId: filter.orgId as Types.ObjectId,
      userId: req.auth!.userId,
      userName: req.auth!.name,
      action: "HOSTEL_UPDATED",
      entity: "hostel",
      entityId: hostel._id.toString(),
      after: update,
    });

    res.json({ hostel });
  })
);

/* Deactivate (soft delete) a hostel — Owner only */
router.delete(
  "/hostels/:id",
  requireRoles("owner"),
  asyncHandler(async (req, res) => {
    const hostelIdParam = String(req.params.id);
    if (!Types.ObjectId.isValid(hostelIdParam)) {
      res.status(400).json({ error: "Invalid hostel id" });
      return;
    }

    const filter = getOrgFilter(req);
    const hostel = await Hostel.findOne({ _id: hostelIdParam, orgId: filter.orgId, deleted: false });
    if (!hostel) {
      res.status(404).json({ error: "Hostel not found" });
      return;
    }

    // Prevent deactivation if hostel has occupied, on-notice, or reserved beds, or active residents
    const [activeBeds, activeResidents] = await Promise.all([
      Bed.countDocuments({ hostelId: hostel._id, status: { $in: ["occupied", "on_notice", "reserved"] } }),
      Resident.countDocuments({ hostelId: hostel._id, status: { $in: ["active", "on_notice"] } }),
    ]);
    if (activeBeds > 0 || activeResidents > 0) {
      res.status(409).json({
        error: "Cannot deactivate hostel with occupied, on-notice, or reserved beds. Move out residents first.",
      });
      return;
    }

    hostel.deleted = true;
    await hostel.save();

    await logAudit({
      orgId: filter.orgId as Types.ObjectId,
      userId: req.auth!.userId,
      userName: req.auth!.name,
      action: "HOSTEL_DEACTIVATED",
      entity: "hostel",
      entityId: hostel._id.toString(),
      after: { deleted: true },
    });

    res.json({ message: "Hostel deactivated.", hostel });
  })
);

/* ORG-2: Direct staff creation (Owner only; invitation flow lives in routes/staff.ts) */
router.post(
  "/staff",
  requireRoles("owner"),
  asyncHandler(async (req, res) => {
    const schema = z.object({
      name: z.string().min(2),
      phone: z.string().trim().regex(/^\+?[0-9]{10,15}$/, "Enter a valid mobile number"),
      email: z.string().email().optional(),
      role: z.enum(["warden", "accountant", "guard"]),
      hostelIds: z.array(z.string()).min(1),
      password: z.string().min(8).optional(),
    });
    const data = schema.parse(req.body);
    const orgIdStr = req.auth!.orgId!;
    const validatedHostelIds = await validateOrgHostelIds(orgIdStr, data.hostelIds);

    // Avoid any hardcoded default shared password; generate unusable random placeholder if omitted
    const rawPassword = data.password ?? crypto.randomBytes(24).toString("hex");
    const passwordHash = await bcrypt.hash(rawPassword, 10);

    const user = await User.create({
      orgId: new Types.ObjectId(orgIdStr),
      name: data.name,
      phone: data.phone,
      email: data.email,
      passwordHash,
      role: data.role,
      hostelIds: validatedHostelIds,
    });

    await logAudit({
      orgId: orgIdStr,
      userId: req.auth!.userId,
      userName: req.auth!.name,
      action: "STAFF_INVITED",
      entity: "user",
      entityId: user._id.toString(),
      after: { name: user.name, role: user.role, phone: user.phone, hostelIds: validatedHostelIds.map(String) },
    });

    res.status(201).json({
      staff: {
        _id: user._id,
        name: user.name,
        phone: user.phone,
        role: user.role,
        hostelIds: user.hostelIds,
      },
      inviteStatus: data.password ? "password_set" : "pending_activation_delivery_not_configured",
    });
  })
);

/* BED-2: Colour-coded Bed Map (grouped by floor -> room -> beds) */
router.get(
  "/bed-map",
  requireRoles("owner", "warden", "accountant"),
  asyncHandler(async (req, res) => {
    const hostelId = req.query.hostelId as string | undefined;
    const filter = getOrgFilter(req, hostelId);

    const rooms = await Room.find(filter).sort({ floor: 1, number: 1 }).lean();
    const beds = await Bed.find(filter)
      .populate("currentResidentId", "name phone status intendedMoveOutAt")
      .sort({ label: 1 })
      .lean();

    const bedsByRoom = new Map<string, typeof beds>();
    for (const b of beds) {
      const key = b.roomId.toString();
      const arr = bedsByRoom.get(key) || [];
      arr.push(b);
      bedsByRoom.set(key, arr);
    }

    const floorMap = new Map<number, Array<Record<string, unknown>>>();
    for (const r of rooms) {
      const floorRooms = floorMap.get(r.floor) || [];
      floorRooms.push({ ...r, beds: bedsByRoom.get(r._id.toString()) || [] });
      floorMap.set(r.floor, floorRooms);
    }

    const floors = Array.from(floorMap.entries())
      .sort((a, b) => a[0] - b[0])
      .map(([floor, floorRooms]) => ({ floor, rooms: floorRooms }));

    const stats = {
      total: beds.length,
      vacant: beds.filter((b) => b.status === "vacant").length,
      reserved: beds.filter((b) => b.status === "reserved").length,
      occupied: beds.filter((b) => b.status === "occupied").length,
      on_notice: beds.filter((b) => b.status === "on_notice").length,
      maintenance: beds.filter((b) => b.status === "maintenance").length,
    };

    const planUsage = req.auth!.orgId ? await checkBedLimit(req.auth!.orgId, 0) : null;
    res.json({ floors, stats, planUsage });
  })
);

/* BED-1: Bulk create rooms and beds (Owner only — controls room inventory & pricing) */
router.post(
  "/rooms/bulk",
  requireRoles("owner"),
  asyncHandler(async (req, res) => {
    const schema = z.object({
      hostelId: z.string(),
      rooms: z
        .array(
          z.object({
            floor: z.number().int(),
            number: z.string().min(1),
            sharing: z.number().int().min(1).max(12),
            baseRentRupees: z.number().positive(),
            hasAc: z.boolean().default(false),
            amenities: z.array(z.string()).default(["WiFi"]),
          })
        )
        .min(1),
    });
    const data = schema.parse(req.body);
    const orgId = new Types.ObjectId(req.auth!.orgId!);
    const hostelId = await assertHostelAccess(req, data.hostelId);

    const totalNewBeds = data.rooms.reduce((s, r) => s + r.sharing, 0);
    const limitCheck = await checkBedLimit(req.auth!.orgId!, totalNewBeds);
    if (!limitCheck.allowed) {
      res.status(403).json({
        error: `Bed limit exceeded! Plan "${limitCheck.planName}" allows ${limitCheck.limit} beds (currently ${limitCheck.currentBeds}).`,
      });
      return;
    }

    const labels = ["A", "B", "C", "D", "E", "F", "G", "H", "I", "J", "K", "L"];
    const created: Array<{ roomNumber: string; bedsCreated: number }> = [];

    for (const r of data.rooms) {
      const room = await Room.create({
        orgId,
        hostelId,
        floor: r.floor,
        number: r.number,
        sharing: r.sharing,
        baseRentPaise: rupeesToPaise(r.baseRentRupees),
        hasAc: r.hasAc,
        amenities: r.amenities,
      });

      await Bed.insertMany(
        labels.slice(0, r.sharing).map((label) => ({
          orgId,
          hostelId,
          roomId: room._id,
          label,
          status: "vacant",
        }))
      );
      created.push({ roomNumber: room.number, bedsCreated: r.sharing });
    }

    await logAudit({
      orgId,
      userId: req.auth!.userId,
      userName: req.auth!.name,
      action: "ROOMS_BULK_CREATED",
      entity: "room",
      after: { count: created.length, totalNewBeds },
    });

    res.status(201).json({ created, warning: limitCheck.warning ? "Approaching 90% of bed limit" : undefined });
  })
);

/* BED-3: Update room (number, floor, rent, AC, amenities; safe bed capacity changes) */
router.patch(
  "/rooms/:id",
  requireRoles("owner", "warden"),
  asyncHandler(async (req, res) => {
    const schema = z.object({
      floor: z.number().int().min(1).optional(),
      number: z.string().min(1).max(20).optional(),
      baseRentRupees: z.number().positive().optional(),
      hasAc: z.boolean().optional(),
      amenities: z.array(z.string()).optional(),
      sharing: z.number().int().min(1).max(12).optional(), // only allow increase or no-op
    }).strict();

    const data = schema.parse(req.body);
    if (data.baseRentRupees !== undefined && req.auth!.role !== "owner") {
      res.status(403).json({ error: "Only the Owner can change room rent pricing." });
      return;
    }
    const filter = getOrgFilter(req);
    const roomId = String(req.params.id);

    if (!Types.ObjectId.isValid(roomId)) {
      res.status(400).json({ error: "Invalid room id" });
      return;
    }

    const room = await Room.findOne({ _id: new Types.ObjectId(roomId), ...filter });
    if (!room) {
      res.status(404).json({ error: "Room not found" });
      return;
    }

    // Check subscription status (read-only if suspended, read_only, or cancelled)
    if (req.auth!.orgId) {
      const org = await Organisation.findById(req.auth!.orgId).lean();
      if (org && ["suspended", "read_only", "cancelled"].includes(org.subscriptionStatus)) {
        res.status(403).json({
          error: `Organisation is ${org.subscriptionStatus.replace("_", " ")}. Read-only mode enforced.`,
        });
        return;
      }
    }

    // Validate duplicate room number within same hostel (allow same number if not changing)
    if (data.number !== undefined && data.number !== room.number) {
      const dup = await Room.findOne({ hostelId: room.hostelId, number: data.number }).lean();
      if (dup) {
        res.status(409).json({ error: `Room number "${data.number}" already exists in this hostel.` });
        return;
      }
    }

    // Handle bed capacity changes (can only increase or stay same)
    if (data.sharing !== undefined) {
      const currentBeds = await Bed.countDocuments({ roomId });
      const occupiedBeds = await Bed.countDocuments({
        roomId,
        status: { $in: ["occupied", "on_notice", "reserved"] },
      });

      if (data.sharing < occupiedBeds) {
        res.status(409).json({
          error: `Cannot reduce bed capacity below occupied beds (${occupiedBeds} occupied/reserved/on-notice). Current capacity: ${currentBeds}.`,
        });
        return;
      }

      if (data.sharing > currentBeds) {
        // Add new vacant beds
        const addCount = data.sharing - currentBeds;
        const labels = ["A", "B", "C", "D", "E", "F", "G", "H", "I", "J", "K", "L"];
        const usedLabels = new Set((await Bed.find({ roomId }).select("label").lean()).map((b) => b.label));
        const newLabels = labels.filter((l) => !usedLabels.has(l)).slice(0, addCount);

        if (newLabels.length < addCount) {
          res.status(400).json({ error: `Cannot add ${addCount} beds; only ${newLabels.length} labels available.` });
          return;
        }

        // Check plan bed limit for new beds
        const limitCheck = await checkBedLimit(req.auth!.orgId!, addCount);
        if (!limitCheck.allowed) {
          res.status(403).json({
            error: `Bed limit exceeded! Plan allows ${limitCheck.limit} beds (currently ${limitCheck.currentBeds}).`,
          });
          return;
        }

        await Bed.insertMany(
          newLabels.map((label) => ({
            orgId: room.orgId,
            hostelId: room.hostelId,
            roomId: room._id,
            label,
            status: "vacant",
          }))
        );
      }
      // If sharing < currentBeds, beds already exist and can't be deleted; only vacant beds allowed anyway
    }

    // Update room fields
    const update: Record<string, unknown> = {};
    if (data.floor !== undefined) update.floor = data.floor;
    if (data.number !== undefined) update.number = data.number;
    if (data.baseRentRupees !== undefined) update.baseRentPaise = rupeesToPaise(data.baseRentRupees);
    if (data.hasAc !== undefined) update.hasAc = data.hasAc;
    if (data.amenities !== undefined) update.amenities = data.amenities;
    if (data.sharing !== undefined) update.sharing = data.sharing;

    const before = {
      number: room.number,
      floor: room.floor,
      sharing: room.sharing,
      baseRentPaise: room.baseRentPaise,
      hasAc: room.hasAc,
    };

    const updatedRoom = await Room.findByIdAndUpdate(roomId, { $set: update }, { new: true, runValidators: true });
    if (!updatedRoom) {
      res.status(404).json({ error: "Room not found" });
      return;
    }

    await logAudit({
      orgId: room.orgId,
      userId: req.auth!.userId,
      userName: req.auth!.name,
      action: "ROOM_UPDATED",
      entity: "room",
      entityId: room._id.toString(),
      before,
      after: update,
    });

    res.json({ room: updatedRoom });
  })
);

/* BED-3: Delete room (Owner only — all beds must be vacant/maintenance) */
router.delete(
  "/rooms/:id",
  requireRoles("owner"),
  asyncHandler(async (req, res) => {
    const filter = getOrgFilter(req);
    const roomId = String(req.params.id);

    if (!Types.ObjectId.isValid(roomId)) {
      res.status(400).json({ error: "Invalid room id" });
      return;
    }

    const room = await Room.findOne({ _id: new Types.ObjectId(roomId), ...filter });
    if (!room) {
      res.status(404).json({ error: "Room not found" });
      return;
    }

    // Check if all beds are vacant or maintenance (no occupied/on_notice/reserved)
    const occupiedBeds = await Bed.countDocuments({
      roomId: room._id,
      status: { $in: ["occupied", "on_notice", "reserved"] },
    });

    if (occupiedBeds > 0) {
      res.status(409).json({
        error: `Cannot delete room with occupied/reserved/on-notice beds (${occupiedBeds} found). Move or checkout residents first.`,
      });
      return;
    }

    // Delete all beds in the room
    await Bed.deleteMany({ roomId: room._id });

    // Delete the room
    await Room.findByIdAndDelete(room._id);

    await logAudit({
      orgId: req.auth!.orgId,
      userId: req.auth!.userId,
      userName: req.auth!.name,
      action: "ROOM_DELETED",
      entity: "room",
      entityId: room._id.toString(),
      before: { number: room.number, floor: room.floor, sharing: room.sharing },
    });

    res.json({ message: "Room and all vacant/maintenance beds deleted successfully" });
  })
);

/* Update bed status (e.g., toggle maintenance) */
router.patch(
  "/beds/:id/status",
  requireRoles("owner", "warden"),
  asyncHandler(async (req, res) => {
    const schema = z.object({
      status: z.enum(["vacant", "maintenance"]),
    });
    const { status } = schema.parse(req.body);
    const filter = getOrgFilter(req);
    const bed = await Bed.findOne({ _id: req.params.id, ...filter });
    if (!bed) {
      res.status(404).json({ error: "Bed not found" });
      return;
    }
    if (bed.status === "occupied" || bed.status === "on_notice") {
      res.status(409).json({ error: "Cannot change status of an occupied bed directly. Use transfer or move-out." });
      return;
    }
    bed.status = status;
    await bed.save();
    res.json({ bed });
  })
);

/* BED-4: Transfer resident to another bed (keeps allotment history & adjusts rent) */
router.post(
  "/beds/transfer",
  requireRoles("owner", "warden"),
  asyncHandler(async (req, res) => {
    const schema = z.object({
      residentId: z.string(),
      targetBedId: z.string(),
      reason: z.string().default("Room change request"),
    });
    const data = schema.parse(req.body);
    const filter = getOrgFilter(req);

    const resident = await Resident.findOne({ _id: data.residentId, ...filter });
    const targetBed = await Bed.findOne({ _id: data.targetBedId, ...filter });
    if (!resident || !targetBed) {
      res.status(404).json({ error: "Resident or target bed not found" });
      return;
    }
    if (targetBed.status !== "vacant") {
      res.status(409).json({ error: "Target bed is not vacant" });
      return;
    }

    const targetRoom = await Room.findById(targetBed.roomId).lean();
    if (!targetRoom) {
      res.status(404).json({ error: "Target room not found" });
      return;
    }

    const now = new Date();
    const oldBedId = resident.currentBedId;

    // Close existing active allotment
    await Allotment.updateMany(
      { residentId: resident._id, status: "active" },
      { $set: { status: "transferred", to: now, transferReason: data.reason } }
    );

    if (oldBedId) {
      await Bed.findByIdAndUpdate(oldBedId, {
        status: "vacant",
        $unset: { currentResidentId: "" },
      });
    }

    // Create new active allotment (enforced unique on bedId while active)
    const newAllotment = await Allotment.create({
      orgId: resident.orgId,
      hostelId: targetBed.hostelId,
      residentId: resident._id,
      bedId: targetBed._id,
      roomId: targetRoom._id,
      rentPaise: targetBed.rentOverridePaise ?? targetRoom.baseRentPaise,
      from: now,
      status: "active",
    });

    await Bed.findByIdAndUpdate(targetBed._id, {
      status: resident.status === "on_notice" ? "on_notice" : "occupied",
      currentResidentId: resident._id,
    });

    resident.currentBedId = targetBed._id;
    resident.currentRoomId = targetRoom._id;
    resident.hostelId = targetBed.hostelId;
    await resident.save();

    await logAudit({
      orgId: req.auth!.orgId,
      userId: req.auth!.userId,
      userName: req.auth!.name,
      action: "BED_TRANSFERRED",
      entity: "allotment",
      entityId: newAllotment._id.toString(),
      before: { bedId: oldBedId?.toString() },
      after: { bedId: targetBed._id.toString(), room: targetRoom.number, rentPaise: newAllotment.rentPaise },
    });

    res.json({ allotment: newAllotment, message: "Resident transferred successfully" });
  })
);

/* BED-1: Bulk import rooms & beds from CSV/Excel JSON rows with per-row error report */
router.post(
  "/rooms/import",
  requireRoles("owner"),
  asyncHandler(async (req, res) => {
    const schema = z.object({
      hostelId: z.string(),
      rows: z
        .array(
          z.object({
            floor: z.union([z.number(), z.string()]).optional(),
            number: z.string().optional(),
            sharing: z.union([z.number(), z.string()]).optional(),
            baseRentRupees: z.union([z.number(), z.string()]).optional(),
            hasAc: z.union([z.boolean(), z.string()]).optional(),
            amenities: z.string().optional(),
          })
        )
        .min(1)
        .max(200),
    });
    const { hostelId, rows } = schema.parse(req.body);
    const orgId = new Types.ObjectId(req.auth!.orgId!);
    const hId = await assertHostelAccess(req, hostelId);
    const labels = ["A", "B", "C", "D", "E", "F", "G", "H", "I", "J", "K", "L"];

    const results: Array<{ row: number; status: "imported" | "error"; message: string }> = [];
    let bedsAdded = 0;

    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];
      const floor = Number(r.floor);
      const number = String(r.number ?? "").trim();
      const sharing = Number(r.sharing);
      const baseRentRupees = Number(r.baseRentRupees);

      if (!number || !Number.isInteger(floor) || !Number.isInteger(sharing) || sharing < 1 || sharing > 12 || !Number.isFinite(baseRentRupees) || baseRentRupees <= 0) {
        results.push({
          row: i + 1,
          status: "error",
          message: "Invalid or missing floor, room number, sharing (1-12), or positive baseRentRupees",
        });
        continue;
      }

      const existing = await Room.findOne({ hostelId: hId, number }).lean();
      if (existing) {
        results.push({ row: i + 1, status: "error", message: `Room ${number} already exists in this hostel` });
        continue;
      }

      const limitCheck = await checkBedLimit(req.auth!.orgId!, sharing);
      if (!limitCheck.allowed) {
        results.push({
          row: i + 1,
          status: "error",
          message: `Plan bed limit exceeded (${limitCheck.currentBeds}/${limitCheck.limit})`,
        });
        continue;
      }

      const hasAc =
        typeof r.hasAc === "boolean"
          ? r.hasAc
          : ["true", "yes", "1", "ac"].includes(String(r.hasAc ?? "").trim().toLowerCase());
      const amenities = r.amenities
        ? r.amenities.split(/[,;|]/).map((s) => s.trim()).filter(Boolean)
        : hasAc
        ? ["AC", "WiFi", "Wardrobe"]
        : ["WiFi", "Wardrobe"];

      const room = await Room.create({
        orgId,
        hostelId: hId,
        floor,
        number,
        sharing,
        baseRentPaise: rupeesToPaise(baseRentRupees),
        hasAc,
        amenities,
      });

      await Bed.insertMany(
        labels.slice(0, sharing).map((label) => ({
          orgId,
          hostelId: hId,
          roomId: room._id,
          label,
          status: "vacant",
        }))
      );

      bedsAdded += sharing;
      results.push({ row: i + 1, status: "imported", message: `Room ${number} created (${sharing} beds)` });
    }

    await logAudit({
      orgId,
      userId: req.auth!.userId,
      userName: req.auth!.name,
      action: "ROOMS_IMPORTED",
      entity: "room",
      after: { total: rows.length, imported: results.filter((x) => x.status === "imported").length, bedsAdded },
    });

    res.json({
      total: rows.length,
      imported: results.filter((x) => x.status === "imported").length,
      failed: results.filter((x) => x.status === "error").length,
      bedsAdded,
      results,
    });
  })
);

/* Org data portability export (Owner only — supports 30-day cancelled org export) */
router.get(
  "/org/export",
  requireRoles("owner"),
  asyncHandler(async (req, res) => {
    const orgId = new Types.ObjectId(req.auth!.orgId!);
    const [org, hostels, rooms, beds, residents, allotments] = await Promise.all([
      Organisation.findById(orgId).select("-__v").lean(),
      Hostel.find({ orgId }).lean(),
      Room.find({ orgId }).lean(),
      Bed.find({ orgId }).lean(),
      Resident.find({ orgId }).select("-kycFiles.fileRef").lean(),
      Allotment.find({ orgId }).lean(),
    ]);

    await logAudit({
      orgId,
      userId: req.auth!.userId,
      userName: req.auth!.name,
      action: "ORG_DATA_EXPORTED",
      entity: "organisation",
      entityId: orgId.toString(),
    });

    res.setHeader("Content-Disposition", `attachment; filename="hostelflow-org-export-${Date.now()}.json"`);
    res.json({
      exportedAt: new Date().toISOString(),
      organisation: org,
      hostels,
      rooms,
      beds,
      residents,
      allotments,
    });
  })
);

/* Safe Org settings update (Owner only — public Razorpay Key ID only, never secrets) */
router.patch(
  "/org/settings",
  requireRoles("owner"),
  asyncHandler(async (req, res) => {
    const schema = z
      .object({
        contactEmail: z.string().trim().email().optional(),
        city: z.string().trim().min(2).max(80).optional(),
        razorpayKeyId: z.string().trim().max(100).optional(),
      })
      .strict();
    const data = schema.parse(req.body);
    const orgId = new Types.ObjectId(req.auth!.orgId!);

    const update: Record<string, unknown> = {};
    if (data.contactEmail !== undefined) update.contactEmail = data.contactEmail;
    if (data.city !== undefined) update.city = data.city;
    if (data.razorpayKeyId !== undefined) update.razorpayKeyId = data.razorpayKeyId;

    if (Object.keys(update).length === 0) {
      res.status(400).json({ error: "No editable fields provided" });
      return;
    }

    const org = await Organisation.findByIdAndUpdate(orgId, { $set: update }, { new: true }).lean();
    if (!org) {
      res.status(404).json({ error: "Organisation not found" });
      return;
    }

    await logAudit({
      orgId,
      userId: req.auth!.userId,
      userName: req.auth!.name,
      action: "ORG_SETTINGS_UPDATED",
      entity: "organisation",
      entityId: orgId.toString(),
      after: update,
    });

    res.json({ organisation: org });
  })
);

/* Available plans for owner subscription view */
router.get(
  "/plans",
  asyncHandler(async (_req, res) => {
    const order: Record<string, number> = { trial: 0, starter: 1, growth: 2, business: 3, enterprise: 4 };
    const plans = await Plan.find({ active: true }).lean();
    plans.sort((a, b) => (order[a.code] ?? 50) - (order[b.code] ?? 50));
    res.json({ plans });
  })
);

export default router;
