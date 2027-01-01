import { Router } from "express";
import { z } from "zod";
import { Types } from "mongoose";
import { Bed, Deposit, Hostel, Organisation, Plan, Resident, User, Payment, Visitor } from "../models";
import { requireAuth, requireRoles } from "../middleware/auth";
import { asyncHandler } from "../utils/helpers";
import { logAudit } from "../utils/audit";
import { escapeRegex } from "../utils/signedLinks";

const router = Router();

router.use(requireAuth, requireRoles("super_admin"));

const PLAN_ORDER: Record<string, number> = {
  trial: 0,
  starter: 1,
  growth: 2,
  business: 3,
  enterprise: 4,
};

function sortPlans<T extends { code: string; priceMonthlyPaise: number; isCustomPricing?: boolean }>(plans: T[]): T[] {
  return [...plans].sort((a, b) => {
    const oa = PLAN_ORDER[a.code] ?? (a.isCustomPricing ? 99 : 50);
    const ob = PLAN_ORDER[b.code] ?? (b.isCustomPricing ? 99 : 50);
    if (oa !== ob) return oa - ob;
    return a.priceMonthlyPaise - b.priceMonthlyPaise;
  });
}

function getEffectiveBedLimit(org: { customBedLimit?: number }, plan?: { bedLimit?: number }): number {
  if (typeof org.customBedLimit === "number" && org.customBedLimit > 0) return org.customBedLimit;
  if (typeof plan?.bedLimit === "number") return plan.bedLimit;
  return 50;
}

/* List all SaaS plans */
router.get(
  "/plans",
  asyncHandler(async (_req, res) => {
    const plans = await Plan.find().lean();
    res.json({ plans: sortPlans(plans) });
  })
);

/* Create a plan */
router.post(
  "/plans",
  asyncHandler(async (req, res) => {
    const schema = z.object({
      code: z.string().min(2),
      name: z.string().min(2),
      priceMonthlyPaise: z.number().int().min(0).default(0),
      isCustomPricing: z.boolean().optional(),
      customPricingLabel: z.string().trim().max(40).optional(),
      bedLimit: z.number().int().min(-1),
      hostelLimit: z.number().int().min(-1),
      features: z.array(z.string()).default([]),
    });
    const data = schema.parse(req.body);
    
    // Check if plan code already exists
    const existing = await Plan.findOne({ code: data.code });
    if (existing) {
      res.status(400).json({ error: "Plan code already exists" });
      return;
    }
    
    if (!data.isCustomPricing && data.bedLimit === 0) {
      res.status(400).json({ error: "Bed limit must be at least 1 (or -1 for configurable Enterprise limits)." });
      return;
    }
    const payload = {
      ...data,
      priceMonthlyPaise: data.isCustomPricing ? 0 : data.priceMonthlyPaise,
      customPricingLabel: data.isCustomPricing ? (data.customPricingLabel || "Custom Quote") : undefined,
    };
    const plan = await Plan.create(payload);
    await logAudit({
      userId: req.auth!.userId,
      userName: req.auth!.name,
      action: "PLAN_CREATED",
      entity: "plan",
      entityId: plan._id.toString(),
      after: { code: plan.code, name: plan.name, isCustomPricing: plan.isCustomPricing, bedLimit: plan.bedLimit },
    });
    res.status(201).json({ plan });
  })
);

/* Update a plan by ID */
router.put(
  "/plans/:id",
  asyncHandler(async (req, res) => {
    const schema = z.object({
      code: z.string().min(2).optional(),
      name: z.string().min(2).optional(),
      priceMonthlyPaise: z.number().int().min(0).optional(),
      isCustomPricing: z.boolean().optional(),
      customPricingLabel: z.string().trim().max(40).optional(),
      bedLimit: z.number().int().min(-1).optional(),
      hostelLimit: z.number().int().min(-1).optional(),
      features: z.array(z.string()).optional(),
    });
    const updates = schema.parse(req.body);
    
    const plan = await Plan.findById(req.params.id);
    if (!plan) {
      res.status(404).json({ error: "Plan not found" });
      return;
    }
    
    const before = {
      code: plan.code,
      name: plan.name,
      priceMonthlyPaise: plan.priceMonthlyPaise,
      isCustomPricing: plan.isCustomPricing,
      bedLimit: plan.bedLimit,
      hostelLimit: plan.hostelLimit,
    };
    
    // Update allowed fields
    if (updates.name !== undefined) plan.name = updates.name;
    if (updates.priceMonthlyPaise !== undefined) {
      plan.priceMonthlyPaise = updates.isCustomPricing ? 0 : updates.priceMonthlyPaise;
    }
    if (updates.isCustomPricing !== undefined) {
      plan.isCustomPricing = updates.isCustomPricing;
      plan.priceMonthlyPaise = updates.isCustomPricing ? 0 : plan.priceMonthlyPaise;
      plan.customPricingLabel = updates.isCustomPricing ? (updates.customPricingLabel || "Custom Quote") : undefined;
    }
    if (updates.bedLimit !== undefined) plan.bedLimit = updates.bedLimit;
    if (updates.hostelLimit !== undefined) plan.hostelLimit = updates.hostelLimit;
    if (updates.features !== undefined) plan.features = updates.features;
    
    // Note: code is intentionally NOT updated (immutable to prevent issues)
    
    await plan.save();
    
    await logAudit({
      userId: req.auth!.userId,
      userName: req.auth!.name,
      action: "PLAN_UPDATED",
      entity: "plan",
      entityId: plan._id.toString(),
      before,
      after: {
        code: plan.code,
        name: plan.name,
        priceMonthlyPaise: plan.priceMonthlyPaise,
        isCustomPricing: plan.isCustomPricing,
        bedLimit: plan.bedLimit,
        hostelLimit: plan.hostelLimit,
      },
    });
    
    res.json({ plan });
  })
);

/* Delete a plan by ID (with protections) */
router.delete(
  "/plans/:id",
  asyncHandler(async (req, res) => {
    const plan = await Plan.findById(req.params.id);
    if (!plan) {
      res.status(404).json({ error: "Plan not found" });
      return;
    }
    
    // Protect system plans
    const systemPlans = ["trial", "starter", "growth", "business", "enterprise"];
    if (systemPlans.includes(plan.code.toLowerCase())) {
      res.status(400).json({ error: "Cannot delete essential system plans" });
      return;
    }
    
    // Check if plan is in use
    const usageCount = await Organisation.countDocuments({ planId: plan._id });
    if (usageCount > 0) {
      res.status(400).json({
        error: "Cannot delete plans assigned to organisations. Deactivate instead.",
        orgsUsingPlan: usageCount,
      });
      return;
    }
    
    const deletedPlan = await Plan.findByIdAndDelete(plan._id);
    
    await logAudit({
      userId: req.auth!.userId,
      userName: req.auth!.name,
      action: "PLAN_DELETED",
      entity: "plan",
      entityId: plan._id.toString(),
      after: { code: plan.code, name: plan.name },
    });
    
    res.json({ message: "Plan deleted successfully", plan: deletedPlan });
  })
);

/* Deactivate a plan (PATCH) - hide from new purchases but preserve subscriptions */
router.patch(
  "/plans/:id",
  asyncHandler(async (req, res) => {
    const schema = z.object({
      isActive: z.boolean().optional(),
    });
    const updates = schema.parse(req.body);
    
    const plan = await Plan.findById(req.params.id);
    if (!plan) {
      res.status(404).json({ error: "Plan not found" });
      return;
    }
    
    const before = { active: plan.active ?? true };
    
    if (updates.isActive !== undefined) {
      plan.active = updates.isActive;
    }
    
    await plan.save();
    
    await logAudit({
      userId: req.auth!.userId,
      userName: req.auth!.name,
      action: updates.isActive === false ? "PLAN_DEACTIVATED" : "PLAN_ACTIVATED",
      entity: "plan",
      entityId: plan._id.toString(),
      before,
      after: { active: plan.active },
    });
    
    res.json({ message: `Plan ${updates.isActive === false ? "deactivated" : "activated"} successfully`, plan });
  })
);

/* List all organisations with live usage counts, search & filter */
router.get(
  "/organisations",
  asyncHandler(async (req, res) => {
    const { search, status, planCode, limit = "50", offset = "0" } = req.query;
    const pageSize = Math.min(parseInt(String(limit)) || 50, 200);
    const pageOffset = parseInt(String(offset)) || 0;

    const filter: Record<string, unknown> = {};
    if (status) {
      filter.subscriptionStatus = status;
    }

    if (search) {
      const safeSearch = escapeRegex(String(search).trim());
      filter.$or = [
        { name: { $regex: safeSearch, $options: "i" } },
        { slug: { $regex: safeSearch, $options: "i" } },
        { contactPhone: safeSearch },
        { contactEmail: { $regex: safeSearch, $options: "i" } },
      ];
    }

    if (planCode) {
      const plan = await Plan.findOne({ code: planCode });
      if (plan) filter.planId = plan._id;
    }

    const [total, orgs] = await Promise.all([
      Organisation.countDocuments(filter),
      Organisation.find(filter)
        .populate("planId")
        .sort({ createdAt: -1 })
        .skip(pageOffset)
        .limit(pageSize)
        .lean(),
    ]);

    const enriched = await Promise.all(
      orgs.map(async (org) => {
        const [hostelsCount, bedsCount, residentsCount, usersCount, monthlyRevenueInvoiced] =
          await Promise.all([
            Hostel.countDocuments({ orgId: org._id, deleted: false }),
            Bed.countDocuments({ orgId: org._id }),
            Resident.countDocuments({ orgId: org._id, status: { $in: ["active", "on_notice"] } }),
            User.countDocuments({ orgId: org._id }),
            // Calculate monthly revenue from captured payments in current month
            Payment.aggregate([
              {
                $match: {
                  orgId: new Types.ObjectId(org._id),
                  status: "captured",
                  paidAt: {
                    $gte: new Date(new Date().getFullYear(), new Date().getMonth(), 1),
                    $lt: new Date(new Date().getFullYear(), new Date().getMonth() + 1, 1),
                  },
                },
              },
              { $group: { _id: null, total: { $sum: "$amountPaise" } } },
            ]).then((r) => r[0]?.total ?? 0),
          ]);

        const planDoc = org.planId as unknown as {
          name?: string;
          code?: string;
          priceMonthlyPaise?: number;
          isCustomPricing?: boolean;
          bedLimit?: number;
        };
        const effectiveBedLimit = getEffectiveBedLimit(org, planDoc);
        const bedPercentUsed = effectiveBedLimit > 0 ? Math.round((bedsCount / effectiveBedLimit) * 100) : 0;
        const monthlySubscriptionPaise =
          org.subscriptionStatus === "active" && !planDoc?.isCustomPricing
            ? planDoc?.priceMonthlyPaise ?? 0
            : 0;

        return {
          ...org,
          planName: planDoc?.name,
          planMonthlyPrice: planDoc?.isCustomPricing ? 0 : planDoc?.priceMonthlyPaise,
          monthlySubscriptionPaise,
          effectiveBedLimit,
          bedPercentUsed,
          bedLimitWarning: effectiveBedLimit > 0 && bedPercentUsed >= 90,
          bedLimitReached: effectiveBedLimit > 0 && bedsCount >= effectiveBedLimit,
          usage: { hostelsCount, bedsCount, residentsCount, usersCount },
          monthlyRevenueInvoiced,
          isExpired: org.renewsAt < new Date(),
          daysToExpiry: Math.ceil((org.renewsAt.getTime() - Date.now()) / 86400000),
        };
      })
    );

    res.json({
      organisations: enriched,
      pagination: { total, pageSize, offset: pageOffset, pages: Math.ceil(total / pageSize) },
    });
  })
);

/* Get single organisation details with plan enforcement info (audited Super Admin support access) */
router.get(
  "/organisations/:id",
  asyncHandler(async (req, res) => {
    const org = await Organisation.findById(req.params.id).populate("planId").lean();
    if (!org) {
      res.status(404).json({ error: "Organisation not found" });
      return;
    }

    const [hostelsCount, bedsCount, residentsCount, usersCount] = await Promise.all([
      Hostel.countDocuments({ orgId: org._id, deleted: false }),
      Bed.countDocuments({ orgId: org._id }),
      Resident.countDocuments({ orgId: org._id, status: { $in: ["active", "on_notice"] } }),
      User.countDocuments({ orgId: org._id }),
    ]);

    const planDoc = org.planId as unknown as {
      name?: string;
      code?: string;
      bedLimit?: number;
      hostelLimit?: number;
      isCustomPricing?: boolean;
    };
    const effectiveBedLimit = getEffectiveBedLimit(org, planDoc);
    const bedPercentUsed = effectiveBedLimit > 0 ? Math.round((bedsCount / effectiveBedLimit) * 100) : 0;

    const enforcementViolations: string[] = [];
    if (effectiveBedLimit > 0 && bedsCount > effectiveBedLimit) {
      enforcementViolations.push(`Bed limit exceeded (100%+ blocked): ${bedsCount} / ${effectiveBedLimit}`);
    } else if (effectiveBedLimit > 0 && bedsCount >= effectiveBedLimit) {
      enforcementViolations.push(`Bed limit reached (100% — new beds blocked): ${bedsCount} / ${effectiveBedLimit}`);
    } else if (effectiveBedLimit > 0 && bedPercentUsed >= 90) {
      enforcementViolations.push(`Approaching bed limit (${bedPercentUsed}% warning): ${bedsCount} / ${effectiveBedLimit}`);
    }
    if ((planDoc?.hostelLimit ?? 0) >= 0 && hostelsCount > (planDoc?.hostelLimit ?? 0)) {
      enforcementViolations.push(
        `Hostel limit exceeded: ${hostelsCount} / ${planDoc?.hostelLimit}`
      );
    }

    await logAudit({
      orgId: org._id,
      userId: req.auth!.userId,
      userName: req.auth!.name,
      action: "SUPER_ADMIN_SUPPORT_VIEW",
      entity: "organisation",
      entityId: org._id.toString(),
      after: { mode: "read_only_inspection", subscriptionStatus: org.subscriptionStatus },
    });

    const daysToExpiry = Math.ceil((org.renewsAt.getTime() - Date.now()) / 86400000);
    const lifecycleNote =
      org.subscriptionStatus === "trial"
        ? daysToExpiry <= 0
          ? "Trial expired — scheduled for 7-day past-due grace, then read-only."
          : `Trial active (${daysToExpiry} day(s) remaining; ₹0 MRR).`
        : org.subscriptionStatus === "past_due"
        ? "Renewal past due — 7-day full-access grace period active before read-only."
        : org.subscriptionStatus === "read_only"
        ? "Read-only mode — writes blocked; data preserved for renewal/export."
        : org.subscriptionStatus === "suspended"
        ? "Suspended — writes blocked; all organisation data preserved."
        : org.subscriptionStatus === "cancelled"
        ? "Cancelled — writes blocked; all organisation data preserved and exportable."
        : "Active subscription.";

    res.json({
      organisation: org,
      usage: { hostelsCount, bedsCount, residentsCount, usersCount },
      effectiveBedLimit,
      bedPercentUsed,
      enforcementViolations,
      lifecycleNote,
      dataPreserved: true,
      isExpired: org.renewsAt < new Date(),
      daysToExpiry,
    });
  })
);

/* ORG-4: Suspend or Reactivate an organisation (read-only when suspended) */
router.patch(
  "/organisations/:id/status",
  asyncHandler(async (req, res) => {
    const schema = z.object({
      subscriptionStatus: z.enum([
        "trial",
        "active",
        "past_due",
        "read_only",
        "suspended",
        "cancelled",
      ]),
      reason: z.string().optional(),
      planId: z.string().optional(),
    });
    const data = schema.parse(req.body);
    const org = await Organisation.findById(req.params.id);
    if (!org) {
      res.status(404).json({ error: "Organisation not found" });
      return;
    }

    const before = { subscriptionStatus: org.subscriptionStatus, planId: org.planId.toString() };
    org.subscriptionStatus = data.subscriptionStatus;
    if (data.reason !== undefined) org.suspendedReason = data.reason;
    if (data.planId) org.planId = new Types.ObjectId(data.planId);
    await org.save();

    await logAudit({
      orgId: org._id,
      userId: req.auth!.userId,
      userName: req.auth!.name,
      action: "ORG_STATUS_CHANGED",
      entity: "organisation",
      entityId: org._id.toString(),
      before,
      after: { subscriptionStatus: org.subscriptionStatus, reason: data.reason },
    });

    res.json({ organisation: await Organisation.findById(org._id).populate("planId").lean() });
  })
);

/* Upgrade or Downgrade subscription plan with validation (ORG-4) */
router.patch(
  "/organisations/:id/plan",
  asyncHandler(async (req, res) => {
    const schema = z.object({
      newPlanCode: z.string().min(1),
      customBedLimit: z.number().int().min(751).optional(),
      effectiveFrom: z.string().datetime().optional(),
    });
    const { newPlanCode, customBedLimit } = schema.parse(req.body);

    const org = await Organisation.findById(req.params.id).populate("planId");
    if (!org) {
      res.status(404).json({ error: "Organisation not found" });
      return;
    }

    const newPlan = await Plan.findOne({ code: newPlanCode });
    if (!newPlan) {
      res.status(404).json({ error: "Plan not found" });
      return;
    }

    // Validate plan change against current usage (ORG-4: Downgrade validation)
    const [hostelsCount, bedsCount] = await Promise.all([
      Hostel.countDocuments({ orgId: org._id, deleted: false }),
      Bed.countDocuments({ orgId: org._id }),
    ]);

    const oldPlanDoc = org.planId as unknown as { code?: string; hostelLimit?: number; bedLimit?: number };
    const isDowngrade = (PLAN_ORDER[newPlanCode] ?? 50) < (PLAN_ORDER[oldPlanDoc?.code ?? ""] ?? 50);

    if (isDowngrade) {
      // Validate hostel limit
      if (newPlan.hostelLimit !== -1 && hostelsCount > newPlan.hostelLimit) {
        res.status(400).json({
          error: `Cannot downgrade to ${newPlan.name}: Your organisation currently has ${hostelsCount} hostel(s), but the ${newPlan.name} plan allows only ${newPlan.hostelLimit} hostel(s).`,
          code: "PLAN_DOWNGRADE_EXCEEDS_HOSTEL_LIMIT",
          current: { hostels: hostelsCount, beds: bedsCount },
          target: { hostelLimit: newPlan.hostelLimit, bedLimit: newPlan.bedLimit },
        });
        return;
      }

      // Validate bed limit (accounting for custom limits)
      const effectiveBedLimit = newPlan.isCustomPricing ? (customBedLimit ?? 1000) : newPlan.bedLimit;
      if (effectiveBedLimit !== -1 && bedsCount > effectiveBedLimit) {
        res.status(400).json({
          error: `Cannot downgrade to ${newPlan.name}: Your organisation currently has ${bedsCount} bed(s), but the ${newPlan.name} plan allows only ${effectiveBedLimit} bed(s).`,
          code: "PLAN_DOWNGRADE_EXCEEDS_BED_LIMIT",
          current: { hostels: hostelsCount, beds: bedsCount },
          target: { hostelLimit: newPlan.hostelLimit, bedLimit: effectiveBedLimit },
        });
        return;
      }
    }

    // Plan change is valid - proceed atomically
    const beforeOrg = await Organisation.findById(org._id)
      .select("planId subscriptionStatus renewsAt")
      .lean();

    org.planId = newPlan._id;
    org.customBedLimit = newPlan.isCustomPricing ? customBedLimit : undefined;

    await org.save();

    await logAudit({
      orgId: org._id,
      userId: req.auth!.userId,
      userName: req.auth!.name,
      action: "ORG_PLAN_CHANGED",
      entity: "organisation",
      entityId: org._id.toString(),
      before: {
        planId: beforeOrg?.planId?.toString?.() ?? String(beforeOrg?.planId),
        planCode: oldPlanDoc?.code,
      },
      after: {
        planId: newPlan._id.toString(),
        planCode: newPlan.code,
        customBedLimit: org.customBedLimit,
      },
    });

    res.json({
      message: "Plan updated successfully. Billing will be adjusted at next renewal.",
      organisation: await Organisation.findById(org._id).populate("planId").lean(),
    });
  })
);

/* Trigger manual subscription renewal */
router.post(
  "/organisations/:id/renew",
  asyncHandler(async (req, res) => {
    const org = await Organisation.findById(req.params.id).populate("planId");
    if (!org) {
      res.status(404).json({ error: "Organisation not found" });
      return;
    }

    const oldRenewsAt = org.renewsAt;
    // Extend by 30 days (assumed monthly billing)
    org.renewsAt = new Date(Date.now() + 30 * 86400000);
    org.subscriptionStatus = "active";
    await org.save();

    await logAudit({
      orgId: org._id,
      userId: req.auth!.userId,
      userName: req.auth!.name,
      action: "ORG_SUBSCRIPTION_RENEWED",
      entity: "organisation",
      entityId: org._id.toString(),
      after: { renewsAt: org.renewsAt, subscriptionStatus: "active" },
    });

    res.json({
      message: "Subscription renewed manually.",
      organisation: await Organisation.findById(org._id).populate("planId").lean(),
      renewedUntil: org.renewsAt,
    });
  })
);

/* Cancel subscription (move to cancelled state, disallow new operations) */
router.post(
  "/organisations/:id/cancel",
  asyncHandler(async (req, res) => {
    const schema = z.object({
      reason: z.string().min(1),
    });
    const { reason } = schema.parse(req.body);

    const org = await Organisation.findById(req.params.id);
    if (!org) {
      res.status(404).json({ error: "Organisation not found" });
      return;
    }

    org.subscriptionStatus = "cancelled";
    org.suspendedReason = reason;
    await org.save();

    await logAudit({
      orgId: org._id,
      userId: req.auth!.userId,
      userName: req.auth!.name,
      action: "ORG_SUBSCRIPTION_CANCELLED",
      entity: "organisation",
      entityId: org._id.toString(),
      after: { subscriptionStatus: "cancelled", reason },
    });

    res.json({
      message: "Subscription cancelled. Organisation data is preserved in read-only mode and never deleted.",
      organisation: org,
    });
  })
);

/* Platform summary KPIs */
router.get(
  "/overview",
  asyncHandler(async (_req, res) => {
    const now = new Date();
    const thisMonth = new Date(now.getFullYear(), now.getMonth(), 1);
    const nextMonth = new Date(now.getFullYear(), now.getMonth() + 1, 1);

    const [
      totalOrgs,
      activeOrgs,
      trialOrgs,
      pastDueOrgs,
      readOnlyOrgs,
      suspendedOrgs,
      cancelledOrgs,
      expiredOrgs,
      totalHostels,
      totalBeds,
      totalResidents,
      collectedResidentRent,
      activeOrgDocs,
    ] = await Promise.all([
      Organisation.countDocuments(),
      Organisation.countDocuments({ subscriptionStatus: "active" }),
      Organisation.countDocuments({ subscriptionStatus: "trial" }),
      Organisation.countDocuments({ subscriptionStatus: "past_due" }),
      Organisation.countDocuments({ subscriptionStatus: "read_only" }),
      Organisation.countDocuments({ subscriptionStatus: "suspended" }),
      Organisation.countDocuments({ subscriptionStatus: "cancelled" }),
      Organisation.countDocuments({ renewsAt: { $lt: now } }),
      Hostel.countDocuments({ deleted: false }),
      Bed.countDocuments(),
      Resident.countDocuments({ status: { $in: ["active", "on_notice"] } }),
      Payment.aggregate([
        {
          $match: {
            status: "captured",
            paidAt: { $gte: thisMonth, $lt: nextMonth },
          },
        },
        { $group: { _id: null, total: { $sum: "$amountPaise" } } },
      ]).then((r) => r[0]?.total ?? 0),
      Organisation.find({ subscriptionStatus: "active" }).populate("planId").lean(),
    ]);

    // Calculate monthly subscription MRR strictly from active non-custom paid plans.
    // Trial, past_due, read_only, suspended, and cancelled orgs contribute ₹0.
    let monthlySubscriptionMrrPaise = 0;
    let customQuoteActiveOrgs = 0;
    for (const org of activeOrgDocs) {
      const planDoc = org.planId as unknown as { priceMonthlyPaise?: number; isCustomPricing?: boolean } | null;
      if (!planDoc) continue;
      if (planDoc.isCustomPricing) {
        customQuoteActiveOrgs++;
        continue;
      }
      monthlySubscriptionMrrPaise += planDoc.priceMonthlyPaise ?? 0;
    }

    res.json({
      platform: {
        organisations: {
          total: totalOrgs,
          active: activeOrgs,
          trial: trialOrgs,
          pastDue: pastDueOrgs,
          readOnly: readOnlyOrgs,
          suspended: suspendedOrgs,
          cancelled: cancelledOrgs,
          expired: expiredOrgs,
        },
        infrastructure: {
          hostels: totalHostels,
          beds: totalBeds,
          residents: totalResidents,
        },
        billing: {
          monthlySubscriptionMrrPaise,
          customQuoteActiveOrgs,
          monthlyCollectedRevenuePaise: collectedResidentRent,
          monthlyRevenueInvoiced: collectedResidentRent,
          currency: "INR",
        },
      },
    });
  })
);

/* DPDP Data Retention Preview (ID proofs 90d after settlement, visitors > 12mo) */
router.get(
  "/retention/preview",
  asyncHandler(async (_req, res) => {
    const kycCutoff = new Date(Date.now() - 90 * 86400000);
    const visitorCutoff = new Date(Date.now() - 365 * 86400000);

    const settledDeposits = await Deposit.find({
      status: "settled",
      settledAt: { $lt: kycCutoff },
    })
      .select("residentId settledAt orgId")
      .lean();

    const residentIds = settledDeposits.map((d) => d.residentId);
    const residentsWithKyc = residentIds.length
      ? await Resident.countDocuments({
          _id: { $in: residentIds },
          "kycFiles.0": { $exists: true },
        })
      : 0;

    const oldVisitorsCount = await Visitor.countDocuments({ inAt: { $lt: visitorCutoff } });

    res.json({
      kycCutoff,
      visitorCutoff,
      eligibleResidentsForKycPurge: residentsWithKyc,
      eligibleVisitorRecordsForPurge: oldVisitorsCount,
    });
  })
);

/* Execute DPDP Retention Cleanup */
router.post(
  "/retention/run",
  asyncHandler(async (req, res) => {
    const kycCutoff = new Date(Date.now() - 90 * 86400000);
    const visitorCutoff = new Date(Date.now() - 365 * 86400000);

    const settledDeposits = await Deposit.find({
      status: "settled",
      settledAt: { $lt: kycCutoff },
    })
      .select("residentId")
      .lean();

    const residentIds = settledDeposits.map((d) => d.residentId);
    let kycPurgedResidents = 0;
    if (residentIds.length) {
      const kycRes = await Resident.updateMany(
        { _id: { $in: residentIds }, "kycFiles.0": { $exists: true } },
        { $set: { kycFiles: [] } }
      );
      kycPurgedResidents = kycRes.modifiedCount || 0;
    }

    const visitorRes = await Visitor.deleteMany({ inAt: { $lt: visitorCutoff } });
    const visitorsPurged = visitorRes.deletedCount || 0;

    await logAudit({
      userId: req.auth!.userId,
      userName: req.auth!.name,
      action: "RETENTION_CLEANUP_EXECUTED",
      entity: "platform",
      after: { kycPurgedResidents, visitorsPurged, kycCutoff, visitorCutoff },
    });

    res.json({
      message: "Data retention cleanup completed.",
      kycPurgedResidents,
      visitorsPurged,
    });
  })
);

export default router;
