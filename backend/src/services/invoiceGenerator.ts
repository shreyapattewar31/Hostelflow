import { Types } from "mongoose";
import { Allotment, Hostel, Invoice } from "../models";
import { asyncHandler, generateDocNumber } from "../utils/helpers";
import { calculateGstPaise, roundToNearestRupeePaise, rupeesToPaise } from "../utils/billingRules";
import { logAudit } from "../utils/audit";

export interface GenerateInvoicesInput {
  orgId: Types.ObjectId;
  hostelId: Types.ObjectId;
  period: string;
  preview: boolean;
  actor?: { userId: string; name: string } | null;
}

export interface GenerateInvoicesResult {
  preview: boolean;
  period: string;
  createdCount: number;
  skippedCount: number;
  items: Array<{
    residentId: string;
    residentName: string;
    totalPaise: number;
    gstPaise: number;
    skipped?: boolean;
    reason?: string;
  }>;
}

export async function generateMonthlyInvoices({
  orgId,
  hostelId,
  period,
  preview,
  actor = null,
}: GenerateInvoicesInput): Promise<GenerateInvoicesResult> {
  const [year, month] = period.split("-").map(Number);
  const hostel = await Hostel.findOne({ _id: hostelId, orgId }).lean();
  if (!hostel) {
    throw new Error("Hostel not found");
  }

  const dueAt = new Date(year, month - 1, hostel.billingSettings.dueDay || 5);

  const allotments = await Allotment.find({ orgId, hostelId, status: "active" })
    .populate("residentId", "name status expectedStayDays joinedAt")
    .lean();

  const items: GenerateInvoicesResult["items"] = [];
  let createdCount = 0;

  for (const a of allotments) {
    const resident = a.residentId as unknown as {
      _id: Types.ObjectId;
      name: string;
      status: string;
      expectedStayDays?: number;
      joinedAt?: Date;
    };
    if (!resident || resident.status === "moved_out") continue;

    // Eligibility check based on resident joining date (handles first-day & mid-month admissions)
    const joinDate = resident.joinedAt ? new Date(resident.joinedAt) : null;
    if (joinDate && !Number.isNaN(joinDate.getTime())) {
      const joiningPeriod = `${joinDate.getFullYear()}-${String(joinDate.getMonth() + 1).padStart(2, "0")}`;
      if (period < joiningPeriod) {
        items.push({
          residentId: resident._id.toString(),
          residentName: resident.name,
          totalPaise: 0,
          gstPaise: 0,
          skipped: true,
          reason: `Not joined yet (joined ${joiningPeriod})`,
        });
        continue;
      }
      if (period === joiningPeriod) {
        items.push({
          residentId: resident._id.toString(),
          residentName: resident.name,
          totalPaise: 0,
          gstPaise: 0,
          skipped: true,
          reason: "Joining month already covered by pro-rata joining invoice",
        });
        continue;
      }
    }

    // Extra safeguard: skip if an active joining invoice already exists for this period
    const existingJoining = await Invoice.findOne({
      orgId,
      residentId: resident._id,
      period,
      type: "joining",
      status: { $ne: "reversed" },
    }).lean();

    if (existingJoining) {
      items.push({
        residentId: resident._id.toString(),
        residentName: resident.name,
        totalPaise: existingJoining.totalPaise,
        gstPaise: 0,
        skipped: true,
        reason: "Joining month already billed via joining invoice",
      });
      continue;
    }

    const existing = await Invoice.findOne({
      orgId,
      residentId: resident._id,
      period,
      type: "monthly",
    }).lean();

    if (existing) {
      items.push({
        residentId: resident._id.toString(),
        residentName: resident.name,
        totalPaise: existing.totalPaise,
        gstPaise: 0,
        skipped: true,
        reason: "Already generated for this period",
      });
      continue;
    }

    const gst = calculateGstPaise({
      taxableAmountPaise: a.rentPaise,
      monthlyEquivalentChargePaise: a.rentPaise,
      expectedContinuousStayDays: resident.expectedStayDays ?? 180,
      gstEnabled: hostel.billingSettings.gstEnabled,
      gstRatePercent: hostel.billingSettings.gstRatePercent,
    });

    const totalPaise = roundToNearestRupeePaise(a.rentPaise + gst.gstPaise);
    const lines = [
      { label: `Monthly Rent (${period})`, category: "rent" as const, amountPaise: a.rentPaise },
    ];
    if (gst.gstPaise > 0) {
      lines.push({ label: gst.reason, category: "rent" as const, amountPaise: gst.gstPaise });
    }

    if (!preview) {
      await Invoice.create({
        orgId,
        hostelId,
        residentId: resident._id,
        invoiceNumber: generateDocNumber("INV", new Date(year, month - 1, 1)),
        period,
        type: "monthly",
        lines,
        totalPaise,
        paidPaise: 0,
        dueAt,
        status: "unpaid",
      });
      createdCount++;
    }

    items.push({
      residentId: resident._id.toString(),
      residentName: resident.name,
      totalPaise,
      gstPaise: gst.gstPaise,
    });
  }

  if (!preview && createdCount > 0 && actor) {
    await logAudit({
      orgId,
      userId: actor.userId,
      userName: actor.name,
      action: "INVOICES_GENERATED",
      entity: "invoice",
      after: { hostelId: hostelId.toString(), period, createdCount },
    });
  }

  return {
    preview,
    period,
    createdCount,
    skippedCount: items.filter((x) => x.skipped).length,
    items,
  };
}