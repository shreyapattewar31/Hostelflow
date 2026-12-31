import { Router } from "express";
import crypto from "crypto";
import { Types } from "mongoose";
import { z } from "zod";
import { Bed, Hostel, Organisation, Plan, SubscriptionOrder } from "../models";
import { env } from "../config/env";
import { requireAuth, requireRoles } from "../middleware/auth";
import { asyncHandler } from "../utils/helpers";
import { logAudit } from "../utils/audit";
import {
  captureRazorpayPayment,
  createRazorpayOrder,
  fetchRazorpayPayment,
  verifyRazorpayPaymentSignature,
} from "../utils/razorpay";

const router = Router();
router.use(requireAuth, requireRoles("owner"));

const PLAN_ORDER: Record<string, number> = {
  trial: 0,
  starter: 1,
  growth: 2,
  business: 3,
  enterprise: 4,
};

function isRazorpayReady(): boolean {
  return Boolean(env.razorpayKeyId && env.razorpayKeySecret && env.razorpayWebhookSecret);
}

/* GET /api/subscription — Owner views current plan, usage, expiry, available plans & order history */
router.get(
  "/",
  asyncHandler(async (req, res) => {
    const orgIdStr = req.auth!.orgId;
    if (!orgIdStr || !Types.ObjectId.isValid(orgIdStr)) {
      res.status(403).json({ error: "Invalid organisation context" });
      return;
    }
    const orgId = new Types.ObjectId(orgIdStr);

    const [org, plans, hostelsCount, bedsCount, orders] = await Promise.all([
      Organisation.findById(orgId).populate("planId").lean(),
      Plan.find({ active: true }).lean(),
      Hostel.countDocuments({ orgId, deleted: false }),
      Bed.countDocuments({ orgId }),
      SubscriptionOrder.find({ orgId })
        .sort({ createdAt: -1 })
        .limit(20)
        .lean(),
    ]);

    if (!org) {
      res.status(404).json({ error: "Organisation not found" });
      return;
    }

    const planDoc = org.planId as unknown as {
      _id?: Types.ObjectId;
      code?: string;
      name?: string;
      bedLimit?: number;
      hostelLimit?: number;
      priceMonthlyPaise?: number;
      isCustomPricing?: boolean;
    } | null;

    const effectiveBedLimit =
      typeof org.customBedLimit === "number" && org.customBedLimit > 0
        ? org.customBedLimit
        : (planDoc?.bedLimit ?? 50);
    const hostelLimit = planDoc?.hostelLimit ?? 1;
    const bedPercentUsed =
      effectiveBedLimit > 0 ? Math.round((bedsCount / effectiveBedLimit) * 100) : 0;

    const now = Date.now();
    const renewsAtMs = new Date(org.renewsAt).getTime();
    const daysRemaining = Math.ceil((renewsAtMs - now) / 86400000);

    const sortedPlans = [...plans].sort((a, b) => {
      const oa = PLAN_ORDER[a.code] ?? (a.isCustomPricing ? 99 : 50);
      const ob = PLAN_ORDER[b.code] ?? (b.isCustomPricing ? 99 : 50);
      if (oa !== ob) return oa - ob;
      return a.priceMonthlyPaise - b.priceMonthlyPaise;
    });

    res.json({
      organisation: org,
      usage: {
        hostelsCount,
        hostelLimit,
        bedsCount,
        effectiveBedLimit,
        bedPercentUsed,
        atHostelLimit: hostelLimit !== -1 && hostelsCount >= hostelLimit,
        atBedLimit: effectiveBedLimit !== -1 && bedsCount >= effectiveBedLimit,
      },
      daysRemaining,
      isExpired: renewsAtMs < now,
      plans: sortedPlans,
      orders,
      razorpayConfigured: isRazorpayReady(),
    });
  })
);

/* POST /api/subscription/create-order — Create Razorpay Test Mode order for SaaS plan upgrade */
router.post(
  "/create-order",
  asyncHandler(async (req, res) => {
    const schema = z
      .object({
        planCode: z.string().trim().toLowerCase().min(2),
      })
      .strict();
    const { planCode } = schema.parse(req.body);

    const orgIdStr = req.auth!.orgId;
    if (!orgIdStr || !Types.ObjectId.isValid(orgIdStr)) {
      res.status(403).json({ error: "Invalid organisation context" });
      return;
    }
    const orgId = new Types.ObjectId(orgIdStr);

    const [org, targetPlan] = await Promise.all([
      Organisation.findById(orgId).populate("planId").lean(),
      Plan.findOne({ code: planCode, active: true }).lean(),
    ]);
    if (!org) {
      res.status(404).json({ error: "Organisation not found" });
      return;
    }
    if (!targetPlan) {
      res.status(404).json({ error: "Selected plan not found" });
      return;
    }
    if (targetPlan.code === "trial") {
      res.status(400).json({ error: "Cannot purchase the free Trial plan." });
      return;
    }
    if (targetPlan.isCustomPricing || targetPlan.priceMonthlyPaise <= 0) {
      res.status(400).json({
        error: "Enterprise plan uses custom pricing. Please contact sales to upgrade.",
        code: "CUSTOM_PRICING_PLAN",
      });
      return;
    }

    if (!isRazorpayReady()) {
      res.status(503).json({
        error:
          "Razorpay Test Mode credentials are not configured. Set RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET, and RAZORPAY_WEBHOOK_SECRET in .env to enable plan upgrades.",
        code: "RAZORPAY_NOT_CONFIGURED",
      });
      return;
    }

    const receipt = `sub_${crypto.randomBytes(10).toString("hex")}`;
    let razorpayOrder;
    try {
      razorpayOrder = await createRazorpayOrder({
        amountPaise: targetPlan.priceMonthlyPaise,
        receipt,
        notes: {
          kind: "saas_subscription",
          orgId: org._id.toString(),
          planId: targetPlan._id.toString(),
          planCode: targetPlan.code,
        },
      });
    } catch (err) {
      console.error("[subscription create-order]", err instanceof Error ? err.message : err);
      res.status(502).json({ error: "Could not create Razorpay subscription order." });
      return;
    }

    const order = await SubscriptionOrder.create({
      orgId: org._id,
      planId: targetPlan._id,
      planCode: targetPlan.code,
      planName: targetPlan.name,
      initiatedBy: new Types.ObjectId(req.auth!.userId),
      razorpayOrderId: razorpayOrder.id,
      amountPaise: targetPlan.priceMonthlyPaise,
      currency: "INR",
      status: "created",
    });

    await logAudit({
      orgId: org._id,
      userId: req.auth!.userId,
      userName: req.auth!.name,
      action: "SUBSCRIPTION_ORDER_CREATED",
      entity: "subscription_order",
      entityId: order._id.toString(),
      after: {
        planCode: targetPlan.code,
        amountPaise: order.amountPaise,
        razorpayOrderId: order.razorpayOrderId,
      },
    });

    res.status(201).json({
      orderId: order.razorpayOrderId,
      razorpayOrderId: order.razorpayOrderId,
      amountPaise: order.amountPaise,
      currency: order.currency,
      keyId: env.razorpayKeyId,
      description: `HostelFlow ${targetPlan.name} Plan (Monthly)`,
      plan: {
        _id: targetPlan._id,
        code: targetPlan.code,
        name: targetPlan.name,
        priceMonthlyPaise: targetPlan.priceMonthlyPaise,
        bedLimit: targetPlan.bedLimit,
        hostelLimit: targetPlan.hostelLimit,
      },
      prefill: {
        name: req.auth!.name,
        contact: org.contactPhone || req.auth!.phone,
        email: org.contactEmail || undefined,
      },
    });
  })
);

/* POST /api/subscription/verify — Strictly verify Razorpay payment signature & capture before upgrading org */
router.post(
  "/verify",
  asyncHandler(async (req, res) => {
    const schema = z
      .object({
        razorpay_order_id: z.string().min(1),
        razorpay_payment_id: z.string().min(1),
        razorpay_signature: z.string().min(1),
      })
      .strict();
    const { razorpay_order_id, razorpay_payment_id, razorpay_signature } = schema.parse(req.body);

    const orgIdStr = req.auth!.orgId;
    if (!orgIdStr || !Types.ObjectId.isValid(orgIdStr)) {
      res.status(403).json({ error: "Invalid organisation context" });
      return;
    }
    const orgId = new Types.ObjectId(orgIdStr);

    if (!isRazorpayReady()) {
      res.status(503).json({
        error: "Razorpay credentials are not configured.",
        code: "RAZORPAY_NOT_CONFIGURED",
      });
      return;
    }

    if (!verifyRazorpayPaymentSignature(razorpay_order_id, razorpay_payment_id, razorpay_signature)) {
      res.status(400).json({ error: "Invalid payment signature.", code: "INVALID_SIGNATURE" });
      return;
    }

    const order = await SubscriptionOrder.findOne({
      razorpayOrderId: razorpay_order_id,
      orgId,
    });
    if (!order) {
      res.status(404).json({ error: "Subscription order not found for this organisation." });
      return;
    }

    // Idempotent return if already captured
    if (order.status === "captured") {
      const updatedOrg = await Organisation.findById(orgId).populate("planId").lean();
      res.json({
        status: "captured",
        idempotent: true,
        message: "Subscription already upgraded.",
        organisation: updatedOrg,
      });
      return;
    }

    let gatewayPayment;
    try {
      gatewayPayment = await fetchRazorpayPayment(razorpay_payment_id);
    } catch {
      res.status(502).json({ error: "Could not verify payment status with Razorpay." });
      return;
    }

    if (
      gatewayPayment.order_id !== order.razorpayOrderId ||
      Number(gatewayPayment.amount) !== order.amountPaise ||
      gatewayPayment.currency !== "INR"
    ) {
      res.status(400).json({ error: "Payment details do not match subscription order." });
      return;
    }

    if (gatewayPayment.status === "authorized") {
      gatewayPayment = await captureRazorpayPayment(gatewayPayment.id, order.amountPaise, "INR");
    }

    if (gatewayPayment.status !== "captured") {
      if (gatewayPayment.status === "failed") {
        order.status = "failed";
        order.razorpayPaymentId = gatewayPayment.id;
        order.failureReason = gatewayPayment.error_description || "payment_failed";
        await order.save();
      }
      res.status(402).json({ error: "Payment was not captured. Subscription was not upgraded." });
      return;
    }

    // Atomically mark order captured and upgrade organisation
    const claimed = await SubscriptionOrder.findOneAndUpdate(
      { _id: order._id, status: { $ne: "captured" } },
      {
        $set: {
          status: "captured",
          razorpayPaymentId: gatewayPayment.id,
          capturedAt: new Date(),
        },
      },
      { new: true }
    );

    if (!claimed) {
      const currentOrg = await Organisation.findById(orgId).populate("planId").lean();
      res.json({ status: "captured", idempotent: true, organisation: currentOrg });
      return;
    }

    const beforeOrg = await Organisation.findById(orgId).select("planId subscriptionStatus renewsAt").lean();
    const newRenewsAt = new Date(Date.now() + 30 * 86400000);

    const updatedOrg = await Organisation.findByIdAndUpdate(
      orgId,
      {
        $set: {
          planId: order.planId,
          subscriptionStatus: "active",
          renewsAt: newRenewsAt,
        },
        $unset: {
          customBedLimit: "",
          suspendedReason: "",
        },
      },
      { new: true }
    )
      .populate("planId")
      .lean();

    await logAudit({
      orgId,
      userId: req.auth!.userId,
      userName: req.auth!.name,
      action: "SUBSCRIPTION_UPGRADED",
      entity: "organisation",
      entityId: orgId.toString(),
      before: beforeOrg
        ? {
            planId: beforeOrg.planId?.toString(),
            subscriptionStatus: beforeOrg.subscriptionStatus,
          }
        : undefined,
      after: {
        planCode: order.planCode,
        planName: order.planName,
        amountPaise: order.amountPaise,
        razorpayPaymentId: gatewayPayment.id,
        subscriptionStatus: "active",
        renewsAt: newRenewsAt,
      },
    });

    res.json({
      status: "captured",
      idempotent: false,
      message: `Upgraded to ${order.planName} Plan successfully!`,
      organisation: updatedOrg,
    });
  })
);

export default router;
