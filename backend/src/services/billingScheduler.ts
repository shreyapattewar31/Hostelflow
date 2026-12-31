import { Types } from "mongoose";
import {
  Bed,
  Complaint,
  Enquiry,
  Hostel,
  Organisation,
  Invoice,
  Reminder,
} from "../models";
import { generateMonthlyInvoices } from "./invoiceGenerator";
import { createEmailService } from "../services/emailService";
import { createWhatsAppService } from "../services/whatsappService";
import { calculateLateFeePaise } from "../utils/billingRules";
import { logAudit } from "../utils/audit";

interface SchedulerResult {
  generatedInvoices: number;
  lateFeesUpdated: number;
  reservationsExpired: number;
  complaintsEscalated: number;
  subscriptionsTransitioned: number;
  remindersSent: number;
  remindersFailed: number;
  remindersSkipped: number;
}

function startOfDay(d: Date): number {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}

function addDays(d: Date, days: number): Date {
  const copy = new Date(d);
  copy.setDate(copy.getDate() + days);
  return copy;
}

export async function runBillingScheduler(now: Date = new Date()): Promise<SchedulerResult> {
  const result: SchedulerResult = {
    generatedInvoices: 0,
    lateFeesUpdated: 0,
    reservationsExpired: 0,
    complaintsEscalated: 0,
    subscriptionsTransitioned: 0,
    remindersSent: 0,
    remindersFailed: 0,
    remindersSkipped: 0,
  };

  /* 1. SaaS subscription lifecycle transitions (past_due -> read_only after 7d -> suspended after 30d) */
  const allOrgs = await Organisation.find({
    subscriptionStatus: { $in: ["trial", "active", "past_due", "read_only"] },
  });
  for (const org of allOrgs) {
    const overdueDays = Math.floor((now.getTime() - new Date(org.renewsAt).getTime()) / 86400000);
    let nextStatus: typeof org.subscriptionStatus | null = null;
    let reason: string | undefined;

    if (overdueDays > 37 && org.subscriptionStatus !== "suspended") {
      nextStatus = "suspended";
      reason = "Auto-suspended: renewal unpaid for over 37 days (data preserved in read-only mode).";
    } else if (overdueDays > 7 && ["trial", "active", "past_due"].includes(org.subscriptionStatus)) {
      nextStatus = "read_only";
      reason = "Grace period ended: account switched to read-only for 30 days pending renewal.";
    } else if (overdueDays > 0 && ["trial", "active"].includes(org.subscriptionStatus)) {
      nextStatus = "past_due";
      reason = "Subscription renewal past due (7-day full-access grace period active).";
    }

    if (nextStatus) {
      const before = org.subscriptionStatus;
      org.subscriptionStatus = nextStatus;
      org.suspendedReason = reason;
      await org.save();
      result.subscriptionsTransitioned++;
      await logAudit({
        orgId: org._id,
        userId: "system",
        userName: "Billing Scheduler",
        action: "SUBSCRIPTION_LIFECYCLE_TRANSITION",
        entity: "organisation",
        entityId: org._id.toString(),
        before: { subscriptionStatus: before },
        after: { subscriptionStatus: nextStatus, overdueDays },
      });
    }
  }

  /* 2. RES-2: Automatically release expired bed reservations */
  const expiredBeds = await Bed.find({
    status: "reserved",
    reservedUntil: { $lt: now },
  });
  for (const bed of expiredBeds) {
    const prevName = bed.reservedForName;
    bed.status = "vacant";
    bed.reservedForName = undefined;
    bed.reservedUntil = undefined;
    await bed.save();
    result.reservationsExpired++;

    await Enquiry.updateMany(
      { reservedBedId: bed._id, status: "booked" },
      { $set: { status: "new" }, $unset: { reservedBedId: "", holdExpiresAt: "" } }
    );

    await logAudit({
      orgId: bed.orgId,
      userId: "system",
      userName: "Scheduler",
      action: "RESERVATION_HOLD_EXPIRED",
      entity: "bed",
      entityId: bed._id.toString(),
      after: { releasedFrom: prevName || "unknown", status: "vacant" },
    });
  }

  /* 3. OPS-2: Flag overdue open/in_progress complaints for owner escalation */
  const escalationUpdate = await Complaint.updateMany(
    {
      status: { $in: ["open", "in_progress"] },
      dueAt: { $lt: now },
      escalatedToOwner: { $ne: true },
    },
    { $set: { escalatedToOwner: true } }
  );
  result.complaintsEscalated = escalationUpdate.modifiedCount || 0;

  /* 4. BIL-1: Generate monthly invoices */
  const period = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
  const hostels = await Hostel.find({ deleted: false }).lean();
  const orgIds = [...new Set(hostels.map((h) => h.orgId.toString()))];
  const orgs = await Organisation.find({ _id: { $in: orgIds } }).lean();
  const orgMap = new Map(orgs.map((o) => [o._id.toString(), o]));
  const hostelMap = new Map(hostels.map((h) => [h._id.toString(), h]));

  for (const hostel of hostels) {
    const org = orgMap.get(hostel.orgId.toString());
    if (!org) continue;
    if (["suspended", "cancelled", "read_only"].includes(org.subscriptionStatus)) continue;
    const invoiceDay = hostel.billingSettings.invoiceDay || 1;
    if (now.getDate() < invoiceDay) continue;

    try {
      const r = await generateMonthlyInvoices({
        orgId: hostel.orgId,
        hostelId: hostel._id,
        period,
        preview: false,
        actor: null,
      });
      result.generatedInvoices += r.createdCount;
    } catch (err) {
      console.error("[billingScheduler] invoice generation failed", hostel._id.toString(), err);
    }
  }

  /* 5. Late fee auto-accrual (₹50/day after due date, capped at ₹500/month by default) */
  const openInvoiceDocs = await Invoice.find({
    status: { $in: ["unpaid", "partial"] },
    dueAt: { $lt: now },
  }).populate("residentId", "joinedAt");
  for (const inv of openInvoiceDocs) {
    const hostel = hostelMap.get(inv.hostelId.toString());
    if (!hostel) continue;
    // Never accrue late fees on an invoice whose due date precedes resident admission
    const residentDoc = inv.residentId as unknown as { joinedAt?: Date } | null;
    if (residentDoc?.joinedAt && startOfDay(new Date(inv.dueAt)) < startOfDay(new Date(residentDoc.joinedAt))) {
      continue;
    }
    const { feePaise } = calculateLateFeePaise(new Date(inv.dueAt), now, {
      lateFeePerDayPaise: hostel.billingSettings.lateFeePerDayPaise ?? 5000,
      lateFeeCapPaise: hostel.billingSettings.lateFeeCapPaise ?? 50000,
    });
    if (feePaise > (inv.lateFeePaise || 0)) {
      inv.lateFeePaise = feePaise;
      await inv.save();
      result.lateFeesUpdated++;
    }
  }

  /* 6. Idempotent rent payment reminders */
  // Skip/cancel any still-pending reminders whose invoice is now paid, waived, or reversed
  const nonPayableInvoices = await Invoice.find({
    status: { $in: ["paid", "waived", "reversed"] },
  })
    .select("_id status")
    .lean();
  if (nonPayableInvoices.length > 0) {
    await Reminder.updateMany(
      {
        invoiceId: { $in: nonPayableInvoices.map((i) => i._id) },
        status: "pending",
      },
      { $set: { status: "skipped", error: "Invoice no longer payable" } }
    );
  }

  const invoices = await Invoice.find({ status: { $in: ["unpaid", "partial"] } })
    .populate("residentId", "name phone email")
    .populate("hostelId", "billingSettings name")
    .lean();

  const emailService = createEmailService();
  const whatsappService = createWhatsAppService();

  for (const invoice of invoices) {
    const resident = invoice.residentId as unknown as {
      _id: Types.ObjectId;
      name: string;
      phone: string;
      email?: string;
    };
    const hostel = invoice.hostelId as unknown as {
      _id: Types.ObjectId;
      billingSettings: { reminderDaysBefore: number[]; reminderDaysAfter: number[] };
    };
    if (!resident || !hostel?.billingSettings) continue;

    const dueAt = new Date(invoice.dueAt);
    const beforeDays = hostel.billingSettings.reminderDaysBefore || [];
    const afterDays = hostel.billingSettings.reminderDaysAfter || [];

    const reminderJobs: Array<{ type: "before" | "on_due" | "after"; day: number; date: Date }> = [];
    for (const d of beforeDays) {
      const scheduled = addDays(dueAt, -d);
      if (startOfDay(scheduled) <= startOfDay(now) && startOfDay(now) < startOfDay(dueAt)) {
        reminderJobs.push({ type: "before", day: d, date: scheduled });
      }
    }
    if (startOfDay(now) === startOfDay(dueAt)) {
      reminderJobs.push({ type: "on_due", day: 0, date: dueAt });
    }
    for (const d of afterDays) {
      const scheduled = addDays(dueAt, d);
      if (startOfDay(scheduled) <= startOfDay(now)) {
        reminderJobs.push({ type: "after", day: d, date: scheduled });
      }
    }

    for (const job of reminderJobs) {
      const key = `${invoice._id.toString()}-${job.type}-${job.day}`;
      const existing = await Reminder.findOne({ key }).lean();
      if (existing) continue;

      const channel = resident.email ? "email" : resident.phone ? "whatsapp" : "sms";
      const subject = `Rent reminder: invoice ${invoice.invoiceNumber}`;
      const balanceDue = Math.max(
        0,
        invoice.totalPaise + (invoice.lateFeePaise || 0) - (invoice.paidPaise || 0)
      );
      const text = `Hi ${resident.name}, your hostel rent invoice ${invoice.invoiceNumber} for ${invoice.period} is due on ${dueAt.toLocaleDateString("en-IN")}. Amount due: ₹${(balanceDue / 100).toFixed(2)}.`;

      let delivery: { success: boolean; provider?: string; messageId?: string; error?: string } = {
        success: false,
        error: "No contact channel",
      };
      if (channel === "email" && resident.email) {
        delivery = await emailService.sendReminder({
          email: resident.email,
          name: resident.name,
          subject,
          text,
        });
      } else if (resident.phone) {
        delivery = await whatsappService.sendTextMessage({ phone: resident.phone, text });
      }

      const isMockDelivery =
        delivery.success &&
        (delivery.provider === "Mock Email" ||
          delivery.provider === "Mock WhatsApp" ||
          Boolean(delivery.messageId?.startsWith("mock")));

      const reminderStatus: "sent" | "queued_mock" | "failed" | "skipped" =
        channel === "email" || resident.phone
          ? delivery.success
            ? isMockDelivery
              ? "queued_mock"
              : "sent"
            : "failed"
          : "skipped";

      try {
        await Reminder.create({
          orgId: invoice.orgId,
          hostelId: invoice.hostelId,
          residentId: resident._id,
          invoiceId: invoice._id,
          reminderType: job.type,
          scheduledFor: job.date,
          sentAt: reminderStatus === "sent" ? new Date() : undefined,
          status: reminderStatus,
          channel,
          messageId: delivery.messageId,
          error: delivery.error,
          key,
        });
        if (reminderStatus === "sent" || reminderStatus === "queued_mock") result.remindersSent++;
        else if (reminderStatus === "failed") result.remindersFailed++;
        else result.remindersSkipped++;
      } catch (err: unknown) {
        if ((err as { code?: number })?.code === 11000) continue;
        console.error("[billingScheduler] reminder create failed", key, err);
      }
    }
  }

  return result;
}

export function startBillingScheduler(): void {
  if (process.env.NODE_ENV === "test") return;
  const run = async () => {
    const { isDBConnected } = await import("../config/db");
    if (!isDBConnected()) return;
    runBillingScheduler(new Date())
      .then((r) => {
        if (
          r.generatedInvoices ||
          r.lateFeesUpdated ||
          r.reservationsExpired ||
          r.complaintsEscalated ||
          r.subscriptionsTransitioned ||
          r.remindersSent ||
          r.remindersFailed
        ) {
          console.log("[billingScheduler]", r);
        }
      })
      .catch((err) => console.error("[billingScheduler] run failed", err));
  };
  void run();
  setInterval(() => void run(), 60 * 60 * 1000);
}