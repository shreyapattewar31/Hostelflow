import { Router } from "express";
import { Types } from "mongoose";
import { z } from "zod";
import {
  Allotment,
  Bed,
  Deposit,
  Enquiry,
  Hostel,
  Invoice,
  Resident,
  Room,
  User,
} from "../models";
import { assertHostelAccess, getOrgFilter, requireAuth, requireRoles } from "../middleware/auth";
import { asyncHandler, calculateAgeYears, generateDocNumber, generateResidentQrCode, maskAadhaar } from "../utils/helpers";
import { calculateJoiningRentPaise, calculateMoveOutSettlement, rupeesToPaise } from "../utils/billingRules";
import { logAudit } from "../utils/audit";
import { createSignedToken } from "../utils/signedLinks";

const router = Router();
router.use(requireAuth);

/* RES-1: Enquiries & Waiting List */
router.get(
  "/enquiries",
  requireRoles("owner", "warden", "accountant"),
  asyncHandler(async (req, res) => {
    const hostelId = req.query.hostelId as string | undefined;
    const filter = getOrgFilter(req, hostelId);
    const enquiries = await Enquiry.find(filter)
      .populate("hostelId", "name code")
      .populate("reservedBedId", "label status")
      .sort({ createdAt: -1 })
      .lean();
    res.json({ enquiries });
  })
);

router.post(
  "/enquiries",
  requireRoles("owner", "warden"),
  asyncHandler(async (req, res) => {
    const schema = z.object({
      hostelId: z.string(),
      name: z.string().min(2),
      phone: z.string().min(8),
      email: z.string().email().optional().or(z.literal("")),
      source: z.enum(["walk_in", "shareable_form", "whatsapp", "referral", "phone"]).default("walk_in"),
      preferredSharing: z.number().int().min(1).max(8).optional(),
      budgetRupees: z.number().optional(),
      followUpAt: z.string().optional(),
      notes: z.string().optional(),
    });
    const data = schema.parse(req.body);
    const orgId = new Types.ObjectId(req.auth!.orgId!);
    const hostelId = await assertHostelAccess(req, data.hostelId);

    // Check if any bed is vacant; if not, auto-assign to waitlist (RES-1)
    const vacantCount = await Bed.countDocuments({ orgId, hostelId, status: "vacant" });
    const status = vacantCount > 0 ? "new" : "waitlisted";

    const enquiry = await Enquiry.create({
      orgId,
      hostelId,
      name: data.name,
      phone: data.phone,
      email: data.email || undefined,
      source: data.source,
      preferredSharing: data.preferredSharing,
      budgetPaise: data.budgetRupees ? rupeesToPaise(data.budgetRupees) : undefined,
      followUpAt: data.followUpAt ? new Date(data.followUpAt) : undefined,
      status,
      notes: data.notes,
    });

    res.status(201).json({ enquiry, autoWaitlisted: vacantCount === 0 });
  })
);

/* RES-2: Reserve a bed against a booking amount */
router.post(
  "/enquiries/:id/reserve",
  requireRoles("owner", "warden"),
  asyncHandler(async (req, res) => {
    const schema = z.object({
      bedId: z.string(),
      bookingAmountRupees: z.number().min(0),
      holdDays: z.number().int().min(1).max(30).default(3),
    });
    const data = schema.parse(req.body);
    const filter = getOrgFilter(req);

    const enquiry = await Enquiry.findOne({ _id: req.params.id, ...filter });
    if (!enquiry) {
      res.status(404).json({ error: "Enquiry not found" });
      return;
    }
    const bed = await Bed.findOne({ _id: data.bedId, orgId: filter.orgId, hostelId: enquiry.hostelId });
    if (!bed) {
      res.status(404).json({ error: "Bed not found in the enquiry's hostel" });
      return;
    }
    if (bed.status !== "vacant") {
      res.status(409).json({ error: "Selected bed is not vacant" });
      return;
    }

    const holdExpiresAt = new Date(Date.now() + data.holdDays * 86400000);
    bed.status = "reserved";
    bed.reservedForName = enquiry.name;
    bed.reservedUntil = holdExpiresAt;
    await bed.save();

    enquiry.status = "booked";
    enquiry.reservedBedId = bed._id;
    enquiry.bookingAmountPaise = rupeesToPaise(data.bookingAmountRupees);
    enquiry.holdExpiresAt = holdExpiresAt;
    await enquiry.save();

    res.json({ enquiry, bed });
  })
);

router.patch(
  "/enquiries/:id/status",
  requireRoles("owner", "warden"),
  asyncHandler(async (req, res) => {
    const schema = z.object({
      status: z.enum(["new", "contacted", "waitlisted", "offered", "booked", "converted", "lost"]),
    });
    const { status } = schema.parse(req.body);
    const filter = getOrgFilter(req);
    const enquiry = await Enquiry.findOneAndUpdate(
      { _id: req.params.id, ...filter },
      { status },
      { new: true }
    );
    if (!enquiry) {
      res.status(404).json({ error: "Enquiry not found" });
      return;
    }
    res.json({ enquiry });
  })
);

/* RES-1: Offer a vacant bed to a waitlisted or new enquiry */
router.post(
  "/enquiries/:id/offer-bed",
  requireRoles("owner", "warden"),
  asyncHandler(async (req, res) => {
    const schema = z.object({
      bedId: z.string().optional(),
      holdHours: z.number().int().min(1).max(168).default(24),
    });
    const data = schema.parse(req.body || {});
    const filter = getOrgFilter(req);

    const enquiry = await Enquiry.findOne({ _id: req.params.id, ...filter });
    if (!enquiry) {
      res.status(404).json({ error: "Enquiry not found" });
      return;
    }
    if (["converted", "lost"].includes(enquiry.status)) {
      res.status(409).json({ error: `Cannot offer a bed to a ${enquiry.status} enquiry.` });
      return;
    }

    const bed = data.bedId
      ? await Bed.findOne({ _id: data.bedId, orgId: filter.orgId, hostelId: enquiry.hostelId, status: "vacant" })
      : await Bed.findOne({ orgId: filter.orgId, hostelId: enquiry.hostelId, status: "vacant" });
    if (!bed) {
      res.status(409).json({ error: "No vacant bed available to offer in this hostel." });
      return;
    }

    const holdExpiresAt = new Date(Date.now() + data.holdHours * 3600000);
    bed.status = "reserved";
    bed.reservedForName = enquiry.name;
    bed.reservedUntil = holdExpiresAt;
    await bed.save();

    enquiry.status = "offered";
    enquiry.reservedBedId = bed._id;
    enquiry.holdExpiresAt = holdExpiresAt;
    await enquiry.save();

    await logAudit({
      orgId: enquiry.orgId,
      userId: req.auth!.userId,
      userName: req.auth!.name,
      action: "ENQUIRY_BED_OFFERED",
      entity: "enquiry",
      entityId: enquiry._id.toString(),
      after: { bedId: bed._id.toString(), holdExpiresAt },
    });

    res.json({ enquiry, bed });
  })
);

/* RES-2: Manually release a reservation and return the bed to vacant */
router.post(
  "/enquiries/:id/release-reservation",
  requireRoles("owner", "warden"),
  asyncHandler(async (req, res) => {
    const filter = getOrgFilter(req);
    const enquiry = await Enquiry.findOne({ _id: req.params.id, ...filter });
    if (!enquiry) {
      res.status(404).json({ error: "Enquiry not found" });
      return;
    }

    if (enquiry.reservedBedId) {
      await Bed.findOneAndUpdate(
        { _id: enquiry.reservedBedId, orgId: enquiry.orgId, status: "reserved" },
        { $set: { status: "vacant" }, $unset: { reservedForName: "", reservedUntil: "" } }
      );
    }

    enquiry.reservedBedId = undefined;
    enquiry.holdExpiresAt = undefined;
    enquiry.status = enquiry.status === "booked" || enquiry.status === "offered" ? "waitlisted" : enquiry.status;
    await enquiry.save();

    await logAudit({
      orgId: enquiry.orgId,
      userId: req.auth!.userId,
      userName: req.auth!.name,
      action: "ENQUIRY_RESERVATION_RELEASED",
      entity: "enquiry",
      entityId: enquiry._id.toString(),
    });

    res.json({ enquiry, message: "Reservation released and bed returned to vacant." });
  })
);

/* Residents List */
router.get(
  "/residents",
  asyncHandler(async (req, res) => {
    const hostelId = req.query.hostelId as string | undefined;
    const status = req.query.status as string | undefined;

    // Residents can only see their own profile  
    if (req.auth!.role === "resident") {
      if (!req.auth!.residentId || !Types.ObjectId.isValid(req.auth!.residentId)) {
        res.status(403).json({ error: "Resident profile is not linked to this account" });
        return;
      }
      const resident = await Resident.findById(new Types.ObjectId(req.auth!.residentId))
        .populate("hostelId", "name code curfewTime billingSettings")
        .populate("currentRoomId", "number floor baseRentPaise sharing")
        .populate("currentBedId", "label status")
        .lean();
      
      if (!resident) {
        res.status(404).json({ error: `Resident not found with ID ${req.auth!.residentId}` });
        return;
      }

      // Attach deposit and invoices
      const [deposit, openInvoices] = await Promise.all([
        Deposit.findOne({ residentId: resident._id }).lean(),
        Invoice.find({
          residentId: resident._id,
          status: { $in: ["unpaid", "partial"] },
        })
          .select("totalPaise paidPaise lateFeePaise")
          .lean(),
      ]);
      
      const openDuesPaise = openInvoices.reduce(
        (sum, inv) => sum + Math.max(0, inv.totalPaise + inv.lateFeePaise - inv.paidPaise),
        0
      );

      const enriched = {
        ...resident,
        isMinor: calculateAgeYears(new Date(resident.dob)) < 18,
        depositHeldPaise: deposit?.status === "held" ? deposit.heldPaise : 0,
        depositStatus: deposit?.status ?? "none",
        openDuesPaise,
      };

      res.json({ residents: [enriched] });
      return;
    }

    // For staff, use org filter
    const filter = getOrgFilter(req, hostelId);
    if (status) filter.status = status;

    // Guard receives minimal gate-directory fields only (no KYC, deposits, dues, or rent pricing)
    if (req.auth!.role === "guard") {
      if (!filter.status) filter.status = { $in: ["active", "on_notice"] };
      const residents = await Resident.find(filter)
        .select("name phone qrCode status hostelId currentRoomId currentBedId")
        .populate("hostelId", "name code curfewTime")
        .populate("currentRoomId", "number floor")
        .populate("currentBedId", "label")
        .sort({ name: 1 })
        .lean();
      res.json({ residents });
      return;
    }

    const residents = await Resident.find(filter)
      .populate("hostelId", "name code curfewTime billingSettings")
      .populate("currentRoomId", "number floor baseRentPaise sharing")
      .populate("currentBedId", "label status")
      .sort({ createdAt: -1 })
      .lean();

    // Attach deposit held & open dues summary
    const enriched = await Promise.all(
      residents.map(async (r) => {
        const [deposit, openInvoices] = await Promise.all([
          Deposit.findOne({ residentId: r._id }).lean(),
          Invoice.find({
            residentId: r._id,
            status: { $in: ["unpaid", "partial"] },
          })
            .select("totalPaise paidPaise lateFeePaise")
            .lean(),
        ]);
        const openDuesPaise = openInvoices.reduce(
          (sum, inv) => sum + Math.max(0, inv.totalPaise + inv.lateFeePaise - inv.paidPaise),
          0
        );
        return {
          ...r,
          isMinor: calculateAgeYears(new Date(r.dob)) < 18,
          depositHeldPaise: deposit?.status === "held" ? deposit.heldPaise : 0,
          depositStatus: deposit?.status ?? "none",
          openDuesPaise,
        };
      })
    );

    res.json({ residents: enriched });
  })
);

/* RES-3 & RES-4: Onboard & Check-in Resident (enforces guardian consent for minors < 18) */
/* Phase 1D: Automatically create and link resident user account during check-in */
router.post(
  "/residents/check-in",
  requireRoles("owner", "warden"),
  asyncHandler(async (req, res) => {
    const schema = z.object({
      hostelId: z.string(),
      bedId: z.string(),
      name: z.string().min(2),
      phone: z.string().min(8),
      email: z.string().email().optional().or(z.literal("")),
      dob: z.string(),
      gender: z.enum(["male", "female", "other"]).default("male"),
      occupation: z.string().optional(),
      organization: z.string().optional(),
      guardianName: z.string().min(2),
      guardianPhone: z.string().min(8),
      guardianRelation: z.string().default("Parent"),
      emergencyName: z.string().min(2),
      emergencyPhone: z.string().min(8),
      aadhaarNumber: z.string().optional(),
      privacyNoticeAccepted: z.boolean().default(true),
      guardianConsentRecorded: z.boolean().default(false),
      guardianConsentNote: z.string().optional(),
      joinedAt: z.string().optional(),
      depositRupees: z.number().min(0).optional(),
      foodIncluded: z.boolean().default(true),
      enquiryId: z.string().optional(),
    });
    const data = schema.parse(req.body);
    const dob = new Date(data.dob);
    const age = calculateAgeYears(dob);

    // RES-4: Strict block for minors without guardian consent
    if (age < 18 && !data.guardianConsentRecorded) {
      res.status(400).json({
        error: "RES-4: Resident is under 18 years old. Recorded guardian consent is mandatory before check-in.",
        code: "GUARDIAN_CONSENT_REQUIRED",
      });
      return;
    }

    const hostelId = await assertHostelAccess(req, data.hostelId);
    const filter = getOrgFilter(req, hostelId.toString());
    const orgId = new Types.ObjectId(req.auth!.orgId!);
    const hostel = await Hostel.findOne({ _id: hostelId, orgId: filter.orgId }).lean();
    const bed = await Bed.findOne({ _id: data.bedId, orgId: filter.orgId, hostelId });
    if (!hostel || !bed) {
      res.status(404).json({ error: "Hostel or bed not found" });
      return;
    }
    if (bed.status !== "vacant" && bed.status !== "reserved") {
      res.status(409).json({ error: `Bed is currently ${bed.status} and cannot be allotted.` });
      return;
    }

    const room = await Room.findById(bed.roomId).lean();
    if (!room) {
      res.status(404).json({ error: "Room not found" });
      return;
    }

    const joinedAt = data.joinedAt ? new Date(data.joinedAt) : new Date();
    const monthlyRentPaise = bed.rentOverridePaise ?? room.baseRentPaise;
    const depositPaise =
      data.depositRupees !== undefined
        ? rupeesToPaise(data.depositRupees)
        : monthlyRentPaise * (hostel.billingSettings.securityDepositMonths || 2);

    // Phase 1D: Prevent duplicate resident accounts for the same phone in this org
    const existingResident = await Resident.findOne({
      orgId,
      phone: data.phone,
      status: { $ne: "moved_out" },
    }).lean();

    if (existingResident) {
      res.status(409).json({
        error: "A resident with this phone number is already active in this organisation. Transfer or move-out the existing resident first.",
        code: "RESIDENT_ALREADY_EXISTS",
        existingResidentId: existingResident._id.toString(),
      });
      return;
    }

    const resident = await Resident.create({
      orgId,
      hostelId: hostel._id,
      name: data.name,
      phone: data.phone,
      email: data.email || undefined,
      dob,
      gender: data.gender,
      occupation: data.occupation,
      organization: data.organization,
      guardian: {
        name: data.guardianName,
        phone: data.guardianPhone,
        relation: data.guardianRelation,
      },
      emergencyContact: {
        name: data.emergencyName,
        phone: data.emergencyPhone,
      },
      kycFiles: data.aadhaarNumber
        ? [
            {
              type: "aadhaar_masked",
              maskedNumber: maskAadhaar(data.aadhaarNumber),
              fileRef: `s3://kyc/${hostel.code}/${data.phone}-aadhaar.pdf`,
              uploadedAt: new Date(),
              verified: false,
            },
          ]
        : [],
      consent: {
        privacyNoticeAccepted: data.privacyNoticeAccepted,
        privacyAcceptedAt: data.privacyNoticeAccepted ? new Date() : undefined,
        guardianConsentRecorded: data.guardianConsentRecorded,
        guardianConsentAt: data.guardianConsentRecorded ? new Date() : undefined,
        guardianConsentBy: data.guardianConsentRecorded ? data.guardianName : undefined,
        guardianConsentNote: data.guardianConsentNote,
      },
      foodIncluded: data.foodIncluded,
      qrCode: generateResidentQrCode(hostel.code),
      status: "active",
      currentBedId: bed._id,
      currentRoomId: room._id,
      joinedAt,
    });

    // Active allotment (BED-3 enforced by DB unique partial index)
    await Allotment.create({
      orgId,
      hostelId: hostel._id,
      residentId: resident._id,
      bedId: bed._id,
      roomId: room._id,
      rentPaise: monthlyRentPaise,
      from: joinedAt,
      status: "active",
    });

    // Mark bed occupied
    bed.status = "occupied";
    bed.currentResidentId = resident._id;
    bed.reservedForName = undefined;
    bed.reservedUntil = undefined;
    await bed.save();

    // Hold security deposit as liability
    await Deposit.create({
      orgId,
      hostelId: hostel._id,
      residentId: resident._id,
      heldPaise: depositPaise,
      deductions: [],
      refundedPaise: 0,
      status: "held",
    });

    // Generate pro-rata joining invoice (Page 6 rule)
    const { amountPaise, daysStayed, daysInMonth } = calculateJoiningRentPaise(monthlyRentPaise, joinedAt);
    const period = `${joinedAt.getFullYear()}-${String(joinedAt.getMonth() + 1).padStart(2, "0")}`;
    const invoice = await Invoice.create({
      orgId,
      hostelId: hostel._id,
      residentId: resident._id,
      invoiceNumber: generateDocNumber("INV", joinedAt),
      period,
      type: "joining",
      lines: [
        {
          label: `Joining rent (${daysStayed} of ${daysInMonth} days in ${period})`,
          category: "rent",
          amountPaise,
        },
      ],
      totalPaise: amountPaise,
      paidPaise: 0,
      dueAt: new Date(joinedAt.getTime() + 3 * 86400000),
      status: "unpaid",
    });

    if (data.enquiryId) {
      await Enquiry.findOneAndUpdate(
        { _id: data.enquiryId, orgId },
        { status: "converted", convertedResidentId: resident._id }
      );
    }

    // Phase 1D: Automatically create resident user account for OTP login
    // Check if a user account already exists for this phone in this org
    const existingUser = await User.findOne({
      orgId,
      phone: data.phone,
    });

    let residentUserCreated = false;
    if (!existingUser) {
      // Create new resident user account (no password, OTP login only)
      await User.create({
        orgId,
        name: data.name,
        phone: data.phone,
        email: data.email || undefined,
        role: "resident",
        hostelIds: [hostel._id],
        residentId: resident._id,
        active: true,
        tokenVersion: 0,
        twoFactorEnabled: false,
      });
      residentUserCreated = true;
    } else {
      // Link existing user account to resident (if not already linked)
      if (!existingUser.residentId) {
        await User.findByIdAndUpdate(existingUser._id, {
          residentId: resident._id,
          hostelIds: Array.from(new Set([...(existingUser.hostelIds || []), hostel._id])),
          role: "resident",
          active: true,
        });
      }
    }

    await logAudit({
      orgId,
      userId: req.auth!.userId,
      userName: req.auth!.name,
      action: "RESIDENT_CHECKED_IN",
      entity: "resident",
      entityId: resident._id.toString(),
      after: {
        name: resident.name,
        room: room.number,
        bed: bed.label,
        age,
        depositPaise,
        userAccountCreated: residentUserCreated,
      },
    });

    res.status(201).json({
      resident,
      joiningInvoice: invoice,
      residentUserCreated,
    });
  })
);

/* RES-5: Step 1 - Record Notice (bed immediately turns "on_notice") */
router.post(
  "/residents/:id/notice",
  requireRoles("owner", "warden", "resident"),
  asyncHandler(async (req, res) => {
    const schema = z.object({
      intendedMoveOutAt: z.string(),
    });
    const { intendedMoveOutAt } = schema.parse(req.body);
    const residentIdParam = String(req.params.id);
    if (!Types.ObjectId.isValid(residentIdParam)) {
      res.status(400).json({ error: "Invalid resident id" });
      return;
    }

    let residentQuery: Record<string, unknown>;
    if (req.auth!.role === "resident") {
      if (!req.auth!.residentId || residentIdParam !== req.auth!.residentId) {
        res.status(403).json({ error: "Residents can only submit a notice for their own account" });
        return;
      }
      residentQuery = {
        _id: new Types.ObjectId(req.auth!.residentId),
        orgId: new Types.ObjectId(req.auth!.orgId!),
      };
    } else {
      const filter = getOrgFilter(req);
      residentQuery = { _id: new Types.ObjectId(residentIdParam), ...filter };
    }

    const resident = await Resident.findOne(residentQuery);
    if (!resident) {
      res.status(404).json({ error: "Resident not found" });
      return;
    }

    resident.status = "on_notice";
    resident.noticeGivenAt = new Date();
    resident.intendedMoveOutAt = new Date(intendedMoveOutAt);
    await resident.save();

    if (resident.currentBedId) {
      await Bed.findByIdAndUpdate(resident.currentBedId, { status: "on_notice" });
    }

    await logAudit({
      orgId: resident.orgId,
      userId: req.auth!.userId,
      userName: req.auth!.name,
      action: "RESIDENT_NOTICE_GIVEN",
      entity: "resident",
      entityId: resident._id.toString(),
      after: { intendedMoveOutAt },
    });

    res.json({ resident });
  })
);

/* RES-5: Step 2 - Room inspection before financial settlement (Owner & Warden) */
router.post(
  "/residents/:id/inspection",
  requireRoles("owner", "warden"),
  asyncHandler(async (req, res) => {
    const schema = z.object({
      damageRupees: z.number().min(0).default(0),
      inspectionNote: z.string().min(2).default("Room inspected"),
    });
    const data = schema.parse(req.body);
    const residentIdParam = String(req.params.id);
    if (!Types.ObjectId.isValid(residentIdParam)) {
      res.status(400).json({ error: "Invalid resident id" });
      return;
    }
    const filter = getOrgFilter(req);
    const resident = await Resident.findOne({ _id: residentIdParam, ...filter });
    if (!resident) {
      res.status(404).json({ error: "Resident not found" });
      return;
    }
    if (resident.status === "moved_out") {
      res.status(409).json({ error: "Cannot inspect a resident who has already moved out." });
      return;
    }

    resident.inspectionDamagePaise = rupeesToPaise(data.damageRupees);
    resident.inspectionNote = data.inspectionNote;
    await resident.save();

    await logAudit({
      orgId: resident.orgId,
      userId: req.auth!.userId,
      userName: req.auth!.name,
      action: "RESIDENT_INSPECTED",
      entity: "resident",
      entityId: resident._id.toString(),
      after: { inspectionDamagePaise: resident.inspectionDamagePaise, inspectionNote: data.inspectionNote },
    });

    res.json({ resident, message: "Room inspection recorded. Ready for Accountant/Owner settlement." });
  })
);

/* RES-5: Settlement preview (Owner & Accountant only) */
router.get(
  "/residents/:id/settlement-preview",
  requireRoles("owner", "accountant"),
  asyncHandler(async (req, res) => {
    const filter = getOrgFilter(req);
    if (!Types.ObjectId.isValid(String(req.params.id))) {
      res.status(400).json({ error: "Invalid resident id" });
      return;
    }
    const resident = await Resident.findOne({ _id: req.params.id, ...filter })
      .populate("hostelId", "billingSettings name")
      .lean();
    if (!resident) {
      res.status(404).json({ error: "Resident not found" });
      return;
    }

    const [deposit, allotment, openInvoices] = await Promise.all([
      Deposit.findOne({ residentId: resident._id }).lean(),
      Allotment.findOne({ residentId: resident._id, status: "active" }).lean(),
      Invoice.find({ residentId: resident._id, status: { $in: ["unpaid", "partial"] } }).lean(),
    ]);

    const hostelSettings = (resident.hostelId as unknown as { billingSettings?: { noticePeriodDays?: number } })?.billingSettings;
    const noticePeriodDays = hostelSettings?.noticePeriodDays ?? 30;
    
    // Use query param moveOutDate if provided, otherwise use intended move-out date, otherwise today
    const moveOutDate = req.query.moveOutDate 
      ? new Date(String(req.query.moveOutDate))
      : resident.intendedMoveOutAt || new Date();
    
    // If noticeGivenDays is explicitly provided in query, use it; otherwise calculate from actual dates
    let noticeGivenDays: number;
    if (req.query.noticeGivenDays !== undefined) {
      noticeGivenDays = Number(req.query.noticeGivenDays);
    } else {
      const noticeGivenDate = resident.noticeGivenAt || new Date();
      noticeGivenDays = Math.max(
        0,
        Math.round((moveOutDate.getTime() - noticeGivenDate.getTime()) / 86400000)
      );
    }

    const unpaidInvoicesPaise = openInvoices.reduce(
      (s, inv) => s + Math.max(0, inv.totalPaise + inv.lateFeePaise - inv.paidPaise),
      0
    );
    
    // Auto-populate electricity from query param or default to 0
    const unpaidElectricityPaise = req.query.electricityRupees
      ? rupeesToPaise(Number(req.query.electricityRupees))
      : 0;
    
    // Auto-populate damage: first from query param, then from inspection record, then 0
    const damagePaise = req.query.damageRupees
      ? rupeesToPaise(Number(req.query.damageRupees))
      : (resident.inspectionDamagePaise || 0);

    const calculation = calculateMoveOutSettlement({
      depositHeldPaise: deposit?.heldPaise ?? 0,
      monthlyRentPaise: allotment?.rentPaise ?? 0,
      noticeGivenDays,
      noticePeriodDays,
      unpaidInvoicesPaise,
      unpaidElectricityPaise,
      damagePaise,
    });

    res.json({
      resident: { _id: resident._id, name: resident.name, status: resident.status },
      inspectionDamagePaise: resident.inspectionDamagePaise || 0,
      inspectionNote: resident.inspectionNote || "",
      noticePeriodDays,
      noticeGivenDays,
      monthlyRentPaise: allotment?.rentPaise ?? 0,
      calculation,
    });
  })
);

/* RES-5: Finalize move-out (settle deposit -> refund -> release bed -> deactivate resident user; Owner & Accountant only) */
router.post(
  "/residents/:id/move-out",
  requireRoles("owner", "accountant"),
  asyncHandler(async (req, res) => {
    const schema = z.object({
      noticeGivenDays: z.number().int().min(0).default(30),
      electricityRupees: z.number().min(0).default(0),
      damageRupees: z.number().min(0).default(0),
      inspectionNote: z.string().default("Room inspected and cleared"),
      settlementRef: z.string().optional(),
    });
    const data = schema.parse(req.body);
    if (!Types.ObjectId.isValid(String(req.params.id))) {
      res.status(400).json({ error: "Invalid resident id" });
      return;
    }
    const filter = getOrgFilter(req);

    const resident = await Resident.findOne({ _id: req.params.id, ...filter });
    if (!resident) {
      res.status(404).json({ error: "Resident not found" });
      return;
    }
    if (resident.status === "moved_out") {
      res.status(409).json({ error: "Resident has already moved out and been settled." });
      return;
    }

    const [hostel, deposit, allotment, openInvoices] = await Promise.all([
      Hostel.findById(resident.hostelId).lean(),
      Deposit.findOne({ residentId: resident._id }),
      Allotment.findOne({ residentId: resident._id, status: "active" }),
      Invoice.find({ residentId: resident._id, status: { $in: ["unpaid", "partial"] } }).lean(),
    ]);

    if (deposit && deposit.status === "settled") {
      res.status(409).json({ error: "Security deposit has already been settled for this resident." });
      return;
    }

    const unpaidInvoicesPaise = openInvoices.reduce(
      (s, inv) => s + Math.max(0, inv.totalPaise + inv.lateFeePaise - inv.paidPaise),
      0
    );

    const calc = calculateMoveOutSettlement({
      depositHeldPaise: deposit?.heldPaise ?? 0,
      monthlyRentPaise: allotment?.rentPaise ?? 0,
      noticeGivenDays: data.noticeGivenDays,
      noticePeriodDays: hostel?.billingSettings.noticePeriodDays ?? 30,
      unpaidInvoicesPaise,
      unpaidElectricityPaise: rupeesToPaise(data.electricityRupees),
      damagePaise: rupeesToPaise(data.damageRupees),
    });

    if (deposit) {
      deposit.deductions = [];
      if (calc.unpaidInvoicesPaise > 0)
        deposit.deductions.push({ label: "Unpaid invoices", amountPaise: calc.unpaidInvoicesPaise, category: "unpaid_invoices" });
      if (calc.unpaidElectricityPaise > 0)
        deposit.deductions.push({ label: "Unpaid electricity", amountPaise: calc.unpaidElectricityPaise, category: "electricity" });
      if (calc.damagePaise > 0)
        deposit.deductions.push({ label: "Inspection damage", amountPaise: calc.damagePaise, category: "damage" });
      if (calc.noticeShortfallPaise > 0)
        deposit.deductions.push({ label: `Notice shortfall (${calc.noticeShortfallDays} days)`, amountPaise: calc.noticeShortfallPaise, category: "notice_shortfall" });
      deposit.refundedPaise = calc.refundPaise;
      deposit.status = "settled";
      deposit.settledAt = new Date();
      deposit.settlementRef = data.settlementRef || generateDocNumber("SET");
      await deposit.save();
    }

    // End active allotment & release bed
    if (allotment) {
      allotment.status = "ended";
      allotment.to = new Date();
      await allotment.save();
    }
    if (resident.currentBedId) {
      await Bed.findByIdAndUpdate(resident.currentBedId, {
        status: "vacant",
        $unset: { currentResidentId: "" },
      });
    }

    // Mark resident moved out
    resident.status = "moved_out";
    resident.movedOutAt = new Date();
    resident.inspectionNote = data.inspectionNote;
    resident.inspectionDamagePaise = calc.damagePaise;
    resident.currentBedId = undefined;
    resident.currentRoomId = undefined;
    await resident.save();

    // Phase 1D: Deactivate resident user account after move-out
    // Increment tokenVersion to revoke all existing JWT sessions
    if (resident.orgId) {
      const residentUser = await User.findOne({
        orgId: resident.orgId,
        residentId: resident._id,
      });
      if (residentUser) {
        await User.findByIdAndUpdate(residentUser._id, {
          active: false,
          deactivatedAt: new Date(),
          $inc: { tokenVersion: 1 },
        });
      }
    }

    const nextWaitlistedEnquiry = await Enquiry.findOne({
      orgId: resident.orgId,
      hostelId: resident.hostelId,
      status: "waitlisted",
    })
      .sort({ createdAt: 1 })
      .select("name phone preferredSharing createdAt")
      .lean();

    await logAudit({
      orgId: resident.orgId,
      userId: req.auth!.userId,
      userName: req.auth!.name,
      action: "RESIDENT_MOVED_OUT",
      entity: "resident",
      entityId: resident._id.toString(),
      after: { refundPaise: calc.refundPaise, totalDeductionsPaise: calc.totalDeductionsPaise },
    });

    res.json({ message: "Move-out settled and bed released", settlement: calc, deposit, nextWaitlistedEnquiry });
  })
);

/* Phase 1D: Transfer resident to another room/hostel (handles account linking) */
router.post(
  "/residents/:id/transfer",
  requireRoles("owner", "warden"),
  asyncHandler(async (req, res) => {
    const schema = z.object({
      newBedId: z.string(),
      reason: z.string().optional(),
    });
    const data = schema.parse(req.body);
    const filter = getOrgFilter(req);

    const resident = await Resident.findOne({ _id: req.params.id, ...filter });
    if (!resident) {
      res.status(404).json({ error: "Resident not found" });
      return;
    }

    if (resident.status !== "active") {
      res.status(409).json({
        error: `Cannot transfer resident in ${resident.status} status`,
        code: "INVALID_RESIDENT_STATUS",
      });
      return;
    }

    const newBed = await Bed.findOne({ _id: data.newBedId, orgId: filter.orgId });
    if (!newBed) {
      res.status(404).json({ error: "New bed not found" });
      return;
    }

    if (newBed.status !== "vacant") {
      res.status(409).json({ error: `New bed is currently ${newBed.status} and cannot be allotted.` });
      return;
    }

    const newRoom = await Room.findById(newBed.roomId).lean();
    if (!newRoom) {
      res.status(404).json({ error: "New room not found" });
      return;
    }

    // End current allotment
    const currentAllotment = await Allotment.findOne({
      residentId: resident._id,
      status: "active",
    });

    if (currentAllotment) {
      currentAllotment.status = "transferred";
      currentAllotment.to = new Date();
      currentAllotment.transferReason = data.reason || "Room transfer";
      await currentAllotment.save();

      // Release old bed
      if (resident.currentBedId) {
        await Bed.findByIdAndUpdate(resident.currentBedId, {
          status: "vacant",
          $unset: { currentResidentId: "" },
        });
      }
    }

    // Create new allotment
    const monthlyRentPaise = newBed.rentOverridePaise ?? newRoom.baseRentPaise;
    await Allotment.create({
      orgId: resident.orgId,
      hostelId: newBed.hostelId,
      residentId: resident._id,
      bedId: newBed._id,
      roomId: newBed.roomId,
      rentPaise: monthlyRentPaise,
      from: new Date(),
      status: "active",
    });

    // Update resident
    resident.currentBedId = newBed._id;
    resident.currentRoomId = newBed.roomId;

    // Phase 1D: If transferring to a different hostel, update user's hostelIds
    if (!resident.hostelId.equals(newBed.hostelId)) {
      resident.hostelId = newBed.hostelId;

      // Update user account with new hostel
      if (resident.orgId) {
        const residentUser = await User.findOne({
          orgId: resident.orgId,
          residentId: resident._id,
        });
        if (residentUser) {
          const hostelIds = Array.from(
            new Set([
              ...(residentUser.hostelIds || []).map((id) => id.toString()),
              newBed.hostelId.toString(),
            ])
          ).map((id) => new Types.ObjectId(id));

          await User.findByIdAndUpdate(residentUser._id, {
            hostelIds,
          });
        }
      }
    }

    await resident.save();

    // Mark new bed as occupied
    newBed.status = "occupied";
    newBed.currentResidentId = resident._id;
    newBed.reservedForName = undefined;
    newBed.reservedUntil = undefined;
    await newBed.save();

    await logAudit({
      orgId: resident.orgId,
      userId: req.auth!.userId,
      userName: req.auth!.name,
      action: "RESIDENT_TRANSFERRED",
      entity: "resident",
      entityId: resident._id.toString(),
      after: { newRoom: newRoom.number, newBed: newBed.label, reason: data.reason },
    });

    res.json({ message: "Resident transferred successfully", resident });
  })
);

/* RES-3: Attach masked KYC document metadata (never store unmasked Aadhaar) */
router.post(
  "/residents/:id/kyc",
  requireRoles("owner", "warden"),
  asyncHandler(async (req, res) => {
    const schema = z.object({
      type: z.enum(["aadhaar_masked", "college_id", "office_id", "passport", "other"]).default("aadhaar_masked"),
      docNumber: z.string().trim().min(3).max(40).optional(),
      fileRef: z.string().trim().min(2).max(300).optional(),
    });
    const data = schema.parse(req.body);
    if (!Types.ObjectId.isValid(String(req.params.id))) {
      res.status(400).json({ error: "Invalid resident id" });
      return;
    }
    const filter = getOrgFilter(req);
    const resident = await Resident.findOne({ _id: req.params.id, ...filter });
    if (!resident) {
      res.status(404).json({ error: "Resident not found" });
      return;
    }

    const maskedNumber =
      data.docNumber
        ? data.type === "aadhaar_masked"
          ? maskAadhaar(data.docNumber)
          : data.docNumber.length > 4
          ? `${"*".repeat(Math.max(0, data.docNumber.length - 4))}${data.docNumber.slice(-4)}`
          : data.docNumber
        : undefined;

    const safeFileRef = data.fileRef || `vault://kyc/${resident.orgId}/${resident._id}/${data.type}-${Date.now()}.pdf`;
    resident.kycFiles.push({
      type: data.type,
      maskedNumber,
      fileRef: safeFileRef,
      uploadedAt: new Date(),
      verified: true,
    });
    await resident.save();

    await logAudit({
      orgId: resident.orgId,
      userId: req.auth!.userId,
      userName: req.auth!.name,
      action: "KYC_UPLOADED",
      entity: "resident",
      entityId: resident._id.toString(),
      after: { type: data.type, maskedNumber },
    });

    res.status(201).json({ kycFiles: resident.kycFiles });
  })
);

/* RES-3 / DPDP: Generate 5-minute signed URL to view a resident KYC document */
router.get(
  "/residents/:id/kyc/:index/signed-url",
  requireRoles("owner", "warden"),
  asyncHandler(async (req, res) => {
    const residentId = String(req.params.id);
    const fileIndex = Number(req.params.index);
    if (!Types.ObjectId.isValid(residentId) || !Number.isInteger(fileIndex) || fileIndex < 0) {
      res.status(400).json({ error: "Invalid resident id or document index" });
      return;
    }
    const filter = getOrgFilter(req);
    const resident = await Resident.findOne({ _id: residentId, ...filter }).select("kycFiles orgId").lean();
    if (!resident || !resident.kycFiles?.[fileIndex]) {
      res.status(404).json({ error: "KYC document not found" });
      return;
    }

    const ttlMs = 5 * 60 * 1000;
    const token = createSignedToken(
      {
        kind: "kyc_view",
        residentId: resident._id.toString(),
        orgId: resident.orgId.toString(),
        fileIndex,
        issuedBy: req.auth!.userId,
      },
      ttlMs
    );

    await logAudit({
      orgId: resident.orgId,
      userId: req.auth!.userId,
      userName: req.auth!.name,
      action: "KYC_VIEW_LINK_ISSUED",
      entity: "resident",
      entityId: resident._id.toString(),
      after: { fileIndex, expiresInSeconds: 300 },
    });

    res.json({
      url: `/api/public/kyc/view/${token}`,
      expiresAt: new Date(Date.now() + ttlMs).toISOString(),
      expiresInSeconds: 300,
    });
  })
);

/* BED-4: Fetch resident allotment & bed transfer history */
router.get(
  "/residents/:id/allotments",
  requireRoles("owner", "warden", "accountant"),
  asyncHandler(async (req, res) => {
    const residentId = String(req.params.id);
    if (!Types.ObjectId.isValid(residentId)) {
      res.status(400).json({ error: "Invalid resident id" });
      return;
    }
    const filter = getOrgFilter(req);
    const resident = await Resident.findOne({ _id: residentId, ...filter }).select("_id").lean();
    if (!resident) {
      res.status(404).json({ error: "Resident not found" });
      return;
    }

    const allotments = await Allotment.find({ residentId: resident._id, orgId: filter.orgId })
      .populate("hostelId", "name code")
      .populate("roomId", "number floor")
      .populate("bedId", "label")
      .sort({ from: -1 })
      .lean();
    res.json({ allotments });
  })
);

/* RES-6: Bulk import residents from CSV/Excel JSON rows with bed matching, deposit, opening balance & per-row error report */
router.post(
  "/residents/import",
  requireRoles("owner", "warden"),
  asyncHandler(async (req, res) => {
    const schema = z.object({
      hostelId: z.string(),
      rows: z
        .array(
          z.object({
            name: z.string().optional(),
            phone: z.string().optional(),
            email: z.string().optional(),
            dob: z.string().optional(),
            roomNumber: z.string().optional(),
            bedLabel: z.string().optional(),
            guardianName: z.string().optional(),
            guardianPhone: z.string().optional(),
            depositRupees: z.union([z.number(), z.string()]).optional(),
            openingBalanceRupees: z.union([z.number(), z.string()]).optional(),
          })
        )
        .min(1)
        .max(250),
    });
    const { hostelId, rows } = schema.parse(req.body);
    const orgId = new Types.ObjectId(req.auth!.orgId!);
    const hId = await assertHostelAccess(req, hostelId);
    const hostel = await Hostel.findById(hId).select("code").lean();

    const results: Array<{ row: number; status: "imported" | "error"; message: string }> = [];
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];
      const name = String(r.name ?? "").trim();
      const phone = String(r.phone ?? "").trim();
      const guardianName = String(r.guardianName ?? "").trim();
      const guardianPhone = String(r.guardianPhone ?? "").trim();
      const roomNumber = String(r.roomNumber ?? "").trim();
      const bedLabel = String(r.bedLabel ?? "").trim().toUpperCase();

      if (!name || !phone || !guardianName || !guardianPhone) {
        results.push({ row: i + 1, status: "error", message: "Missing required name, phone, guardianName, or guardianPhone" });
        continue;
      }

      const duplicate = await Resident.findOne({ orgId, phone, status: { $ne: "moved_out" } }).lean();
      if (duplicate) {
        results.push({ row: i + 1, status: "error", message: `Phone ${phone} is already active in this organisation` });
        continue;
      }

      let matchedRoom: { _id: Types.ObjectId; baseRentPaise: number } | null = null;
      let matchedBed: any = null;

      if (roomNumber && bedLabel) {
        const room = await Room.findOne({ orgId, hostelId: hId, number: roomNumber }).select("_id baseRentPaise").lean();
        if (!room) {
          results.push({ row: i + 1, status: "error", message: `Room ${roomNumber} not found in this hostel` });
          continue;
        }
        const bed = await Bed.findOne({ orgId, hostelId: hId, roomId: room._id, label: bedLabel });
        if (!bed) {
          results.push({ row: i + 1, status: "error", message: `Bed ${bedLabel} not found in Room ${roomNumber}` });
          continue;
        }
        if (bed.status !== "vacant") {
          results.push({ row: i + 1, status: "error", message: `Room ${roomNumber} Bed ${bedLabel} is currently ${bed.status}` });
          continue;
        }
        matchedRoom = room;
        matchedBed = bed;
      }

      const dob = r.dob && !Number.isNaN(new Date(r.dob).getTime()) ? new Date(r.dob) : new Date("2000-01-01");
      const now = new Date();
      const resDoc = await Resident.create({
        orgId,
        hostelId: hId,
        name,
        phone,
        email: r.email ? String(r.email).trim() : undefined,
        dob,
        guardian: { name: guardianName, phone: guardianPhone, relation: "Parent" },
        emergencyContact: { name: guardianName, phone: guardianPhone },
        qrCode: generateResidentQrCode(hostel?.code || "IMP"),
        status: matchedBed ? "active" : "draft",
        currentBedId: matchedBed?._id,
        currentRoomId: matchedRoom?._id,
        joinedAt: now,
      });

      if (matchedBed && matchedRoom) {
        await Allotment.create({
          orgId,
          hostelId: hId,
          residentId: resDoc._id,
          bedId: matchedBed._id,
          roomId: matchedRoom._id,
          rentPaise: matchedBed.rentOverridePaise ?? matchedRoom.baseRentPaise,
          from: now,
          status: "active",
        });
        matchedBed.status = "occupied";
        matchedBed.currentResidentId = resDoc._id;
        await matchedBed.save();
      }

      const depositRupees = Number(r.depositRupees ?? 0);
      if (Number.isFinite(depositRupees) && depositRupees > 0) {
        await Deposit.create({
          orgId,
          hostelId: hId,
          residentId: resDoc._id,
          heldPaise: rupeesToPaise(depositRupees),
          deductions: [],
          refundedPaise: 0,
          status: "held",
        });
      }

      const openingBalanceRupees = Number(r.openingBalanceRupees ?? 0);
      if (Number.isFinite(openingBalanceRupees) && openingBalanceRupees > 0) {
        const amountPaise = rupeesToPaise(openingBalanceRupees);
        const period = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
        await Invoice.create({
          orgId,
          hostelId: hId,
          residentId: resDoc._id,
          invoiceNumber: generateDocNumber("INV", now),
          period,
          type: "joining",
          lines: [{ label: "Opening balance (imported)", category: "other", amountPaise }],
          totalPaise: amountPaise,
          paidPaise: 0,
          dueAt: new Date(now.getTime() + 5 * 86400000),
          status: "unpaid",
        });
      }

      results.push({
        row: i + 1,
        status: "imported",
        message: matchedBed
          ? `Imported ${name} → Room ${roomNumber} Bed ${bedLabel}`
          : `Imported ${name} (draft — assign bed later)`,
      });
    }

    await logAudit({
      orgId,
      userId: req.auth!.userId,
      userName: req.auth!.name,
      action: "RESIDENTS_IMPORTED",
      entity: "resident",
      after: { total: rows.length, imported: results.filter((x) => x.status === "imported").length },
    });

    res.json({
      total: rows.length,
      imported: results.filter((x) => x.status === "imported").length,
      failed: results.filter((x) => x.status === "error").length,
      results,
    });
  })
);

export default router;
