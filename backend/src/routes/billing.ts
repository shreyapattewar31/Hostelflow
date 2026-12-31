import { Router } from "express";
import crypto from "crypto";
import { Types } from "mongoose";
import { z } from "zod";
import {
  Allotment,
  Deposit,
  Expense,
  Hostel,
  Invoice,
  Payment,
  PaymentOrder,
  Reminder,
  Resident,
  Room,
} from "../models";
import { assertHostelAccess, getOrgFilter, requireAuth, requireRoles } from "../middleware/auth";
import { env, getFrontendBaseUrl } from "../config/env";
import { asyncHandler, generateDocNumber } from "../utils/helpers";
import { createSignedToken } from "../utils/signedLinks";
import { createWhatsAppService } from "../services/whatsappService";
import {
  createRazorpayOrder,
  fetchRazorpayOrderPayments,
  fetchRazorpayPayment,
  captureRazorpayPayment,
  verifyRazorpayPaymentSignature,
  verifyRazorpayWebhookSignature,
} from "../utils/razorpay";
import {
  finalizeCapturedPayment,
  markFailedPayment,
  PaymentError,
} from "../utils/paymentFinalizer";
import {
  allocatePaymentFifo,
  calculateGstPaise,
  roundToNearestRupeePaise,
  rupeesToPaise,
  splitElectricityByDays,
} from "../utils/billingRules";
import { generateMonthlyInvoices } from "../services/invoiceGenerator";
import { logAudit } from "../utils/audit";

const router = Router();

/* Razorpay webhook: verify raw-body HMAC, then handle real Razorpay events idempotently. */
export const razorpayWebhookHandler = asyncHandler(async (req, res) => {
  if (!env.razorpayWebhookSecret) {
    res.status(503).json({ error: "Payment webhook secret is not configured" });
    return;
  }
  const signature = req.headers["x-razorpay-signature"];
  if (typeof signature !== "string" || !signature) {
    res.status(401).json({ error: "Missing webhook signature" });
    return;
  }
  const rawBody = (req as unknown as { rawBody?: Buffer }).rawBody;
  if (!rawBody) {
    res.status(400).json({ error: "Unable to verify webhook payload" });
    return;
  }
  if (!verifyRazorpayWebhookSignature(rawBody, signature)) {
    res.status(401).json({ error: "Invalid webhook signature" });
    return;
  }

  const event = req.body as {
    event?: string;
    id?: string;
    payload?: {
      payment?: { entity?: any };
      order?: { entity?: any };
    };
  };

  if (!event || typeof event.event !== "string") {
    res.status(400).json({ error: "Missing Razorpay event" });
    return;
  }

  try {
    if (event.event === "payment.captured") {
      const payment = event.payload?.payment?.entity;
      if (!payment?.id || !payment?.order_id) {
        res.status(400).json({ error: "Invalid payment.captured payload" });
        return;
      }
      const amountPaise = Number(payment.amount);
      if (!Number.isFinite(amountPaise) || amountPaise <= 0 || payment.currency !== "INR") {
        res.status(400).json({ error: "Invalid payment amount or currency" });
        return;
      }
      const result = await finalizeCapturedPayment({
        razorpayOrderId: payment.order_id,
        razorpayPaymentId: payment.id,
        amountPaise,
        currency: payment.currency,
        method: payment.method,
        source: "webhook",
        eventId: event.id,
      });
      res.json({
        status: "captured",
        idempotent: result.idempotent,
        receiptNumber: result.payment.receiptNumber,
        payment: {
          id: result.payment._id,
          razorpayOrderId: result.payment.razorpayOrderId,
          razorpayPaymentId: result.payment.razorpayPaymentId,
          amountPaise: result.payment.amountPaise,
          receiptNumber: result.payment.receiptNumber,
        },
      });
      return;
    }

    if (event.event === "payment.failed") {
      const payment = event.payload?.payment?.entity;
      if (!payment?.id || !payment?.order_id) {
        res.status(400).json({ error: "Invalid payment.failed payload" });
        return;
      }
      const result = await markFailedPayment({
        razorpayOrderId: payment.order_id,
        razorpayPaymentId: payment.id,
        reason: payment.error_description || "payment_failed",
        source: "webhook",
        eventId: event.id,
      });
      if (result.status === "unknown") {
        res.status(404).json({ error: "Unknown Razorpay order" });
        return;
      }
      res.json({
        status: result.status,
        orderId: result.order?._id,
        failureReason: result.order?.failureReason,
      });
      return;
    }

    if (event.event === "order.paid") {
      const order = event.payload?.order?.entity;
      if (!order?.id) {
        res.status(400).json({ error: "Invalid order.paid payload" });
        return;
      }
      const payments = await fetchRazorpayOrderPayments(order.id);
      const captured = payments.find(
        (p) =>
          p.status === "captured" &&
          Number(p.amount) === Number(order.amount) &&
          p.currency === order.currency
      );
      if (!captured) {
        res.json({ status: "order_paid_no_captured_payment" });
        return;
      }
      const result = await finalizeCapturedPayment({
        razorpayOrderId: order.id,
        razorpayPaymentId: captured.id,
        amountPaise: Number(captured.amount),
        currency: captured.currency,
        method: captured.method,
        source: "webhook",
        eventId: event.id,
      });
      res.json({
        status: "captured",
        idempotent: result.idempotent,
        receiptNumber: result.payment.receiptNumber,
      });
      return;
    }

    res.json({ status: "ignored", event: event.event });
  } catch (err) {
    if (err instanceof PaymentError) {
      res.status(err.statusCode).json({ error: err.message, code: err.code });
      return;
    }
    console.error("[razorpay webhook]", err);
    res.status(500).json({ error: "Webhook processing failed" });
  }
});

router.post("/payments/razorpay-webhook", razorpayWebhookHandler);

router.use(requireAuth);

async function withInvoiceAllocations(payment: any): Promise<any> {
  const base = typeof payment.toObject === "function" ? payment.toObject() : payment;
  const invoiceIds = (base.allocations || []).map((allocation: any) => allocation.invoiceId);
  const invoices = await Invoice.find({ _id: { $in: invoiceIds }, orgId: base.orgId }).lean();
  const invoiceById = new Map(invoices.map((invoice) => [invoice._id.toString(), invoice]));
  return {
    ...base,
    allocations: (base.allocations || []).map((allocation: any) => ({
      ...allocation,
      invoice: invoiceById.get(allocation.invoiceId.toString()) || null,
    })),
  };
}

function publicCheckoutOrder(order: any, invoice: any, resident: any): any {
  return {
    orderId: order.razorpayOrderId,
    razorpayOrderId: order.razorpayOrderId,
    amountPaise: order.amountPaise,
    currency: order.currency,
    keyId: env.razorpayKeyId,
    description: `${invoice.invoiceNumber} - ${invoice.period}`,
    prefill: {
      name: resident.name,
      contact: resident.phone,
      email: resident.email || undefined,
    },
    invoice: {
      _id: invoice._id.toString(),
      invoiceNumber: invoice.invoiceNumber,
      period: invoice.period,
      totalPaise: invoice.totalPaise,
      lateFeePaise: invoice.lateFeePaise || 0,
      paidPaise: invoice.paidPaise,
      duePaise: Math.max(0, invoice.totalPaise + (invoice.lateFeePaise || 0) - invoice.paidPaise),
    },
  };
}

function sendPaymentError(res: import("express").Response, err: unknown): void {
  if (err instanceof PaymentError) {
    res.status(err.statusCode).json({ error: err.message, code: err.code });
    return;
  }
  console.error("[payment]", err);
  res.status(500).json({ error: "Payment processing failed" });
}

/* Resident-initiated Razorpay Test Mode order. The amount is derived from the invoice only. */
router.post(
  "/payments/create-order",
  requireRoles("resident"),
  asyncHandler(async (req, res) => {
    const schema = z.object({ invoiceId: z.string().refine((id) => Types.ObjectId.isValid(id), "Invalid invoiceId") }).strict();
    const { invoiceId } = schema.parse(req.body);
    const orgId = new Types.ObjectId(req.auth!.orgId!);
    const residentId = new Types.ObjectId(req.auth!.residentId!);

    const invoice = await Invoice.findOne({
      _id: invoiceId,
      orgId,
      residentId,
      status: { $in: ["unpaid", "partial"] },
    }).lean();
    if (!invoice) {
      res.status(404).json({ error: "Invoice not found or not payable" });
      return;
    }

    const resident = await Resident.findOne({ _id: residentId, orgId }).select("name phone email").lean();
    if (!resident) {
      res.status(403).json({ error: "Resident profile is not linked to this account" });
      return;
    }

    const due = Math.max(0, invoice.totalPaise + (invoice.lateFeePaise || 0) - invoice.paidPaise);
    if (due <= 0) {
      res.status(409).json({ error: "Invoice is already fully paid" });
      return;
    }

    const activeOrder = await PaymentOrder.findOne({ invoiceId: invoice._id, active: true }).lean();
    if (activeOrder) {
      if (activeOrder.status === "captured") {
        res.status(409).json({ error: "Invoice is already paid" });
        return;
      }
      res.json(publicCheckoutOrder(activeOrder, invoice, resident));
      return;
    }

    const receipt = `r_${crypto.randomBytes(12).toString("hex")}`;
    let razorpayOrder;
    try {
      razorpayOrder = await createRazorpayOrder({
        amountPaise: due,
        receipt,
        notes: {
          invoiceId: invoice._id.toString(),
          residentId: residentId.toString(),
          orgId: orgId.toString(),
          kind: "rent",
        },
      });
    } catch (err) {
      console.error("[razorpay create order]", err instanceof Error ? err.message : err);
      res.status(502).json({ error: "Could not create Razorpay order" });
      return;
    }

    let order;
    try {
      order = await PaymentOrder.create({
        orgId,
        hostelId: invoice.hostelId,
        residentId,
        invoiceId: invoice._id,
        razorpayOrderId: razorpayOrder.id,
        amountPaise: due,
        currency: "INR",
        status: "created",
        active: true,
      });
    } catch (err: any) {
      if (err?.code === 11000) {
        const existing =
          (await PaymentOrder.findOne({ invoiceId: invoice._id, active: true }).lean()) ||
          (await PaymentOrder.findOne({ razorpayOrderId: razorpayOrder.id }).lean());
        if (existing) {
          res.json(publicCheckoutOrder(existing, invoice, resident));
          return;
        }
      }
      throw err;
    }

    await logAudit({
      orgId,
      userId: req.auth!.userId,
      userName: req.auth!.name,
      action: "PAYMENT_ORDER_CREATED",
      entity: "payment_order",
      entityId: order._id.toString(),
      after: {
        razorpayOrderId: order.razorpayOrderId,
        invoiceId: invoice._id.toString(),
        amountPaise: order.amountPaise,
      },
    });

    res.status(201).json(publicCheckoutOrder(order, invoice, resident));
  })
);

/* Resident-confirmed verification. The frontend callback is never treated as proof of payment. */
router.post(
  "/payments/verify",
  requireRoles("resident"),
  asyncHandler(async (req, res) => {
    const schema = z
      .object({
        razorpay_order_id: z.string().min(1),
        razorpay_payment_id: z.string().min(1),
        razorpay_signature: z.string().min(1),
      })
      .strict();
    const { razorpay_order_id, razorpay_payment_id, razorpay_signature } = schema.parse(req.body);

    if (!env.razorpayKeySecret) {
      res.status(503).json({ error: "Razorpay payment key is not configured" });
      return;
    }
    if (!verifyRazorpayPaymentSignature(razorpay_order_id, razorpay_payment_id, razorpay_signature)) {
      res.status(400).json({ error: "Invalid payment signature" });
      return;
    }

    const orgId = new Types.ObjectId(req.auth!.orgId!);
    const residentId = new Types.ObjectId(req.auth!.residentId!);
    const order = await PaymentOrder.findOne({ razorpayOrderId: razorpay_order_id, orgId, residentId }).lean();
    if (!order) {
      res.status(404).json({ error: "Payment order not found" });
      return;
    }
    if (order.status === "captured") {
      if (order.razorpayPaymentId === razorpay_payment_id) {
        const existing = await Payment.findOne({ razorpayOrderId: razorpay_order_id });
        if (existing) {
          const invoice = await Invoice.findById(order.invoiceId).lean();
          res.json({
            status: "captured",
            idempotent: true,
            receiptNumber: existing.receiptNumber,
            payment: await withInvoiceAllocations(existing),
            invoice,
          });
          return;
        }
      }
      res.status(409).json({ error: "Order is already captured with a different payment" });
      return;
    }
    if (order.status === "failed" || order.status === "cancelled" || order.status === "expired") {
      res.status(409).json({ error: "Payment order is no longer payable" });
      return;
    }

    let gatewayPayment = await fetchRazorpayPayment(razorpay_payment_id);
    if (gatewayPayment.order_id !== order.razorpayOrderId) {
      res.status(400).json({ error: "Payment does not belong to this order" });
      return;
    }
    if (Number(gatewayPayment.amount) !== order.amountPaise || gatewayPayment.currency !== "INR") {
      res.status(400).json({ error: "Payment amount or currency does not match the order" });
      return;
    }
    if (gatewayPayment.status === "authorized") {
      gatewayPayment = await captureRazorpayPayment(gatewayPayment.id, order.amountPaise, "INR");
    }
    if (gatewayPayment.status !== "captured") {
      if (gatewayPayment.status === "failed") {
        await markFailedPayment({
          razorpayOrderId: order.razorpayOrderId,
          razorpayPaymentId: gatewayPayment.id,
          reason: gatewayPayment.error_description || "payment_failed",
          source: "verify",
        });
      }
      res.status(402).json({ error: "Payment is not captured" });
      return;
    }

    try {
      const result = await finalizeCapturedPayment({
        razorpayOrderId: order.razorpayOrderId,
        razorpayPaymentId: gatewayPayment.id,
        amountPaise: Number(gatewayPayment.amount),
        currency: gatewayPayment.currency,
        method: gatewayPayment.method,
        source: "verify",
        actor: { userId: req.auth!.userId, userName: req.auth!.name },
      });
      const invoice = await Invoice.findById(order.invoiceId).lean();
      res.json({
        status: "captured",
        idempotent: result.idempotent,
        receiptNumber: result.payment.receiptNumber,
        payment: await withInvoiceAllocations(result.payment),
        invoice,
      });
    } catch (err) {
      sendPaymentError(res, err);
    }
  })
);

/* Resident/staff receipt access; ownership is enforced from the authenticated context. */
router.get(
  "/payments/:id/receipt",
  requireRoles("owner", "accountant", "resident"),
  asyncHandler(async (req, res) => {
    const filter = getOrgFilter(req);
    if (req.auth!.role === "resident") {
      if (!req.auth!.residentId || !Types.ObjectId.isValid(req.auth!.residentId)) {
        res.status(403).json({ error: "Resident profile is not linked to this account" });
        return;
      }
      filter.residentId = new Types.ObjectId(req.auth!.residentId);
    }
    const payment = await Payment.findOne({ _id: req.params.id, ...filter }).lean();
    if (!payment) {
      res.status(404).json({ error: "Receipt not found" });
      return;
    }
    res.json({ receipt: await withInvoiceAllocations(payment) });
  })
);

/* BIL-1: List invoices */
router.get(
  "/invoices",
  requireRoles("owner", "accountant", "resident"),
  asyncHandler(async (req, res) => {
    const hostelId = req.query.hostelId as string | undefined;
    const status = req.query.status as string | undefined;
    const period = req.query.period as string | undefined;
    const from = req.query.from as string | undefined;
    const to = req.query.to as string | undefined;
    const filter = getOrgFilter(req, hostelId);
    if (status) filter.status = status;
    if (period) filter.period = period;
    if (from || to) {
      const dateFilter: Record<string, Date> = {};
      if (from) dateFilter.$gte = new Date(from);
      if (to) {
        const end = new Date(to);
        end.setHours(23, 59, 59, 999);
        dateFilter.$lte = end;
      }
      filter.dueAt = dateFilter;
    }
    if (req.auth!.role === "resident") {
      if (!req.auth!.residentId || !Types.ObjectId.isValid(req.auth!.residentId)) {
        res.status(403).json({ error: "Resident profile is not linked to this account" });
        return;
      }
      filter.residentId = new Types.ObjectId(req.auth!.residentId);
    }

    const invoices = await Invoice.find(filter)
      .populate("residentId", "name phone")
      .populate("hostelId", "name code")
      .sort({ createdAt: -1 })
      .lean();
    res.json({ invoices });
  })
);

/* BIL-2: Split room electricity by days stayed (preview or apply to invoices) */
router.post(
  "/invoices/split-electricity",
  requireRoles("owner", "warden", "accountant"),
  asyncHandler(async (req, res) => {
    const schema = z.object({
      hostelId: z.string(),
      period: z.string().regex(/^\d{4}-\d{2}$/),
      totalRupees: z.number().positive(),
      shares: z.array(
        z.object({
          residentId: z.string(),
          daysStayed: z.number().int().positive(),
        })
      ).min(1),
      apply: z.boolean().default(false),
      batchId: z.string().min(1).optional(),
    });
    const data = schema.parse(req.body);
    const orgId = new Types.ObjectId(req.auth!.orgId!);
    const hId = await assertHostelAccess(req, data.hostelId);
    const totalPaise = rupeesToPaise(data.totalRupees);
    const split = splitElectricityByDays(totalPaise, data.shares);

    let applied: Array<{ residentId: string; invoiceId: string; created: boolean }> | undefined;
    let batchId: string = "";
    if (data.apply) {
      batchId = data.batchId || generateDocNumber("ELEC");
      applied = [];
      for (const share of split) {
        const resident = await Resident.findOne({ _id: share.residentId, orgId, hostelId: hId }).lean();
        if (!resident) continue;

        let invoice = await Invoice.findOne({
          orgId,
          residentId: resident._id,
          period: data.period,
          type: "monthly",
        });
        if (!invoice) {
          const hostel = await Hostel.findById(hId).lean();
          const dueAt = new Date(
            Number(data.period.split("-")[0]),
            Number(data.period.split("-")[1]) - 1,
            hostel?.billingSettings.dueDay || 5
          );
          invoice = await Invoice.create({
            orgId,
            hostelId: hId,
            residentId: resident._id,
            invoiceNumber: generateDocNumber("INV", dueAt),
            period: data.period,
            type: "electricity",
            lines: [
              {
                label: `Electricity (${data.period}) — ${batchId}`,
                category: "electricity",
                amountPaise: share.amountPaise,
              },
            ],
            totalPaise: share.amountPaise,
            paidPaise: 0,
            dueAt,
            status: "unpaid",
          });
          applied.push({ residentId: share.residentId, invoiceId: invoice._id.toString(), created: true });
          continue;
        }

        const alreadyApplied = invoice.lines.some(
          (line) => line.category === "electricity" && line.label.includes(batchId)
        );
        if (!alreadyApplied) {
          invoice.lines.push({
            label: `Electricity (${data.period}) — ${batchId}`,
            category: "electricity",
            amountPaise: share.amountPaise,
          });
          invoice.totalPaise = Math.max(0, invoice.totalPaise + share.amountPaise);
          invoice.status =
            invoice.paidPaise >= invoice.totalPaise + (invoice.lateFeePaise || 0)
              ? "paid"
              : invoice.paidPaise > 0
                ? "partial"
                : "unpaid";
          await invoice.save();
        }
        applied.push({ residentId: share.residentId, invoiceId: invoice._id.toString(), created: false });
      }
    }

    res.json({ period: data.period, totalPaise, split, applied, batchId: data.apply ? batchId : undefined });
  })
);

/* Generate monthly invoices for a hostel/period (Owner & Accountant) */
router.post(
  "/invoices/generate",
  requireRoles("owner", "accountant"),
  asyncHandler(async (req, res) => {
    const schema = z.object({
      hostelId: z.string(),
      period: z.string().regex(/^\d{4}-\d{2}$/),
      preview: z.boolean().default(false),
    });
    const data = schema.parse(req.body);
    const orgId = new Types.ObjectId(req.auth!.orgId!);
    const hId = await assertHostelAccess(req, data.hostelId);
    const result = await generateMonthlyInvoices({
      orgId,
      hostelId: hId,
      period: data.period,
      preview: data.preview,
      actor: { userId: req.auth!.userId, name: req.auth!.name },
    });
    res.json(result);
  })
);

/* Waive invoice dues (Owner-only above hostel waiver limit) */
router.post(
  "/invoices/:id/waive",
  requireRoles("owner", "accountant"),
  asyncHandler(async (req, res) => {
    const schema = z.object({
      amountRupees: z.number().positive(),
      reason: z.string().min(3),
    });
    const { amountRupees, reason } = schema.parse(req.body);
    const amountPaise = rupeesToPaise(amountRupees);
    const filter = getOrgFilter(req);

    const invoice = await Invoice.findOne({ _id: req.params.id, ...filter });
    if (!invoice) {
      res.status(404).json({ error: "Invoice not found" });
      return;
    }
    if (["reversed", "paid", "waived"].includes(invoice.status)) {
      res.status(409).json({
        error: `Cannot waive dues on a ${invoice.status} invoice.`,
        code: "INVOICE_NOT_PAYABLE",
      });
      return;
    }

    const hostel = await Hostel.findById(invoice.hostelId).lean();
    const limit = hostel?.billingSettings.waiverLimitPaise ?? 100000;
    if (amountPaise > limit && req.auth!.role !== "owner") {
      res.status(403).json({
        error: `Only the Owner can waive dues above ₹${limit / 100}.`,
      });
      return;
    }

    invoice.waivedPaise += amountPaise;
    invoice.waivedReason = reason;
    invoice.totalPaise = Math.max(0, invoice.totalPaise - amountPaise);
    invoice.lines.push({ label: `Waiver: ${reason}`, category: "waiver", amountPaise: -amountPaise });
    if (invoice.paidPaise >= invoice.totalPaise) invoice.status = "paid";
    await invoice.save();

    await logAudit({
      orgId: invoice.orgId,
      userId: req.auth!.userId,
      userName: req.auth!.name,
      action: "INVOICE_WAIVED",
      entity: "invoice",
      entityId: invoice._id.toString(),
      after: { amountPaise, reason },
    });

    res.json({ invoice });
  })
);

/* Generate 7-day signed public payment link (optional WhatsApp delivery) */
router.post(
  "/invoices/:id/payment-link",
  requireRoles("owner", "accountant", "warden"),
  asyncHandler(async (req, res) => {
    const schema = z.object({ sendWhatsApp: z.boolean().default(false) });
    const { sendWhatsApp } = schema.parse(req.body || {});
    if (!Types.ObjectId.isValid(String(req.params.id))) {
      res.status(400).json({ error: "Invalid invoice id" });
      return;
    }
    const filter = getOrgFilter(req);
    const invoice = await Invoice.findOne({ _id: req.params.id, ...filter })
      .populate("residentId", "name phone")
      .populate("hostelId", "name")
      .lean();
    if (!invoice) {
      res.status(404).json({ error: "Invoice not found" });
      return;
    }
    if (["reversed", "paid", "waived"].includes(invoice.status)) {
      res.status(409).json({
        error: `Cannot generate a payment link for a ${invoice.status} invoice.`,
        code: "INVOICE_NOT_PAYABLE",
      });
      return;
    }

    const duePaise = Math.max(0, invoice.totalPaise + (invoice.lateFeePaise || 0) - invoice.paidPaise);
    if (duePaise <= 0) {
      res.status(409).json({ error: "Invoice is already fully paid" });
      return;
    }

    const residentDoc = invoice.residentId as unknown as { _id: Types.ObjectId; name: string; phone: string };
    const hostelDoc = invoice.hostelId as unknown as { name?: string };
    const ttlMs = 7 * 24 * 60 * 60 * 1000;
    const token = createSignedToken(
      {
        kind: "payment_link",
        invoiceId: invoice._id.toString(),
        orgId: invoice.orgId.toString(),
        residentId: residentDoc._id.toString(),
      },
      ttlMs
    );
    const baseUrl = getFrontendBaseUrl();
    const paymentUrl = `${baseUrl}/pay/${encodeURIComponent(token)}`;
    const expiresAt = new Date(Date.now() + ttlMs).toISOString();

    let whatsappStatus: string | undefined;
    if (sendWhatsApp && residentDoc?.phone) {
      const wa = createWhatsAppService();
      const message = `Hi ${residentDoc.name}, your rent invoice ${invoice.invoiceNumber} for ${hostelDoc?.name || "your hostel"} (${invoice.period}) has a balance of ₹${(duePaise / 100).toLocaleString("en-IN")}. Pay securely here: ${paymentUrl}`;
      const result = await wa.sendTextMessage({ phone: residentDoc.phone, text: message });
      whatsappStatus = result.success
        ? result.provider === "Mock WhatsApp"
          ? "sent_mock"
          : "sent"
        : `failed: ${result.error || "not configured"}`;
    }

    await logAudit({
      orgId: invoice.orgId,
      userId: req.auth!.userId,
      userName: req.auth!.name,
      action: "PAYMENT_LINK_CREATED",
      entity: "invoice",
      entityId: invoice._id.toString(),
      after: { duePaise, expiresAt, sendWhatsApp, whatsappStatus },
    });

    res.json({
      paymentUrl,
      token,
      duePaise,
      expiresAt,
      whatsappStatus,
    });
  })
);

/* BIL-3, BIL-4, BIL-6: List Payments / Receipts */
router.get(
  "/payments",
  requireRoles("owner", "accountant", "resident"),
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

    const payments = await Payment.find(filter)
      .populate("residentId", "name phone")
      .populate("hostelId", "name code address city")
      .sort({ paidAt: -1 })
      .lean();
    res.json({ payments: await Promise.all(payments.map((payment) => withInvoiceAllocations(payment))) });
  })
);

/* Record manual/cash/bank/UPI payment — restricted to authorised staff only */
router.post(
  "/payments",
  requireRoles("owner", "accountant", "warden"),
  asyncHandler(async (req, res) => {
    const schema = z.object({
      residentId: z.string(),
      amountRupees: z.number().positive(),
      mode: z.enum(["upi", "card", "netbanking", "cash", "bank_transfer"]),
      reference: z.string().optional(),
      paidAt: z.string().optional(),
    });
    const data = schema.parse(req.body);
    const filter = getOrgFilter(req);

    const resident = await Resident.findOne({ _id: data.residentId, ...filter });
    if (!resident) {
      res.status(404).json({ error: "Resident not found" });
      return;
    }

    const amountPaise = rupeesToPaise(data.amountRupees);
    const openInvoices = await Invoice.find({
      orgId: resident.orgId,
      residentId: resident._id,
      status: { $in: ["unpaid", "partial"] },
    }).sort({ dueAt: 1 });

    const { allocations, unallocatedPaise } = allocatePaymentFifo(
      amountPaise,
      openInvoices.map((inv) => ({
        id: inv._id.toString(),
        dueAt: inv.dueAt,
        totalPaise: inv.totalPaise + inv.lateFeePaise,
        paidPaise: inv.paidPaise,
      }))
    );

    const payment = await Payment.create({
      orgId: resident.orgId,
      hostelId: resident.hostelId,
      residentId: resident._id,
      receiptNumber: generateDocNumber("RCP"),
      amountPaise,
      mode: data.mode,
      reference: data.reference || `MANUAL-${Date.now().toString(36).toUpperCase()}`,
      allocations: allocations.map((a) => ({
        invoiceId: new Types.ObjectId(a.invoiceId),
        appliedPaise: a.appliedPaise,
      })),
      status: "captured",
      recordedBy: new Types.ObjectId(req.auth!.userId),
      paidAt: data.paidAt ? new Date(data.paidAt) : new Date(),
    });

    for (const a of allocations) {
      await Invoice.findByIdAndUpdate(a.invoiceId, {
        paidPaise: a.newPaidPaise,
        status: a.newStatus,
      });
      if (a.newStatus === "paid") {
        // Cancel/skip only pending reminders; preserve historical sent/queued_mock/failed records
        await Reminder.updateMany(
          { invoiceId: new Types.ObjectId(a.invoiceId), status: "pending" },
          { $set: { status: "skipped", error: "Invoice paid" } }
        );
      }
    }

    await logAudit({
      orgId: resident.orgId,
      userId: req.auth!.userId,
      userName: req.auth!.name,
      action: "PAYMENT_RECORDED",
      entity: "payment",
      entityId: payment._id.toString(),
      after: { receiptNumber: payment.receiptNumber, amountPaise, mode: data.mode },
    });

    res.status(201).json({ payment, allocations, unallocatedPaise });
  })
);

/* BIL-6: Reverse a payment (never edit or delete!) */
router.post(
  "/payments/:id/reverse",
  requireRoles("owner", "accountant"),
  asyncHandler(async (req, res) => {
    const schema = z.object({ reason: z.string().min(3) });
    const { reason } = schema.parse(req.body);
    const filter = getOrgFilter(req);

    const payment = await Payment.findOne({ _id: req.params.id, ...filter });
    if (!payment) {
      res.status(404).json({ error: "Payment not found" });
      return;
    }
    if (payment.status === "reversed") {
      res.status(409).json({ error: "Payment is already reversed" });
      return;
    }

    // Roll back invoice allocations
    for (const alloc of payment.allocations) {
      const inv = await Invoice.findById(alloc.invoiceId);
      if (inv) {
        inv.paidPaise = Math.max(0, inv.paidPaise - alloc.appliedPaise);
        const totalDue = inv.totalPaise + (inv.lateFeePaise || 0);
        inv.status = inv.paidPaise >= totalDue ? "paid" : inv.paidPaise > 0 ? "partial" : "unpaid";
        await inv.save();
      }
    }

    payment.status = "reversed";
    payment.reversedReason = reason;
    payment.reversedAt = new Date();
    payment.reversedBy = new Types.ObjectId(req.auth!.userId);
    await payment.save();

    await logAudit({
      orgId: payment.orgId,
      userId: req.auth!.userId,
      userName: req.auth!.name,
      action: "PAYMENT_REVERSED",
      entity: "payment",
      entityId: payment._id.toString(),
      after: { receiptNumber: payment.receiptNumber, reason },
    });

    res.json({ payment });
  })
);

/* Deposits Ledger (separate from income) */
router.get(
  "/deposits",
  requireRoles("owner", "accountant", "warden"),
  asyncHandler(async (req, res) => {
    const hostelId = req.query.hostelId as string | undefined;
    const filter = getOrgFilter(req, hostelId);
    const deposits = await Deposit.find(filter)
      .populate("residentId", "name phone status")
      .populate("hostelId", "name code")
      .sort({ createdAt: -1 })
      .lean();
    res.json({ deposits });
  })
);

/* BIL-7: Expenses (reversal only, never deleted) */
router.get(
  "/expenses",
  requireRoles("owner", "accountant", "warden"),
  asyncHandler(async (req, res) => {
    const hostelId = req.query.hostelId as string | undefined;
    const filter = getOrgFilter(req, hostelId);
    const expenses = await Expense.find(filter)
      .populate("hostelId", "name code")
      .sort({ date: -1 })
      .lean();
    res.json({ expenses });
  })
);

const ALLOWED_BILL_MIMES = new Set(["image/png", "image/jpeg", "image/jpg", "application/pdf"]);
const MAX_BILL_BYTES = 2 * 1024 * 1024; // 2 MB decoded

function parseBillDataUrl(value: string): { mime: string; ext: string; buffer: Buffer } | null {
  const match = value.match(/^data:([^;]+);base64,([A-Za-z0-9+/=\s]+)$/);
  if (!match) return null;
  const rawMime = match[1].toLowerCase().trim();
  if (!ALLOWED_BILL_MIMES.has(rawMime)) return null;
  const mime = rawMime === "image/jpg" ? "image/jpeg" : rawMime;
  const ext = mime === "application/pdf" ? "pdf" : mime === "image/png" ? "png" : "jpg";
  const buffer = Buffer.from(match[2].replace(/\s+/g, ""), "base64");
  if (buffer.length === 0 || buffer.length > MAX_BILL_BYTES) return null;
  return { mime, ext, buffer };
}

router.post(
  "/expenses",
  requireRoles("owner", "accountant", "warden"),
  asyncHandler(async (req, res) => {
    const schema = z.object({
      hostelId: z.string(),
      category: z.enum(["electricity", "water", "salary", "maintenance", "food", "internet", "rent", "other"]),
      description: z.string().min(2),
      amountRupees: z.number().positive(),
      date: z.string().optional(),
      billFile: z.string().optional(),
    });
    const data = schema.parse(req.body);
    const trimmedBill = data.billFile?.trim() || undefined;
    if (trimmedBill) {
      if (/^https?:\/\//i.test(trimmedBill)) {
        // valid external cloud/http URL
      } else if (trimmedBill.startsWith("data:")) {
        const parsed = parseBillDataUrl(trimmedBill);
        if (!parsed) {
          res.status(400).json({
            error: "Invalid bill attachment. Only PNG, JPG, JPEG, or PDF files up to 2 MB are allowed.",
            code: "INVALID_BILL_FILE",
          });
          return;
        }
      } else {
        res.status(400).json({
          error: "Bill file must be a PNG, JPG, JPEG, PDF attachment or a valid http(s) URL.",
          code: "INVALID_BILL_FILE",
        });
        return;
      }
    }

    const hId = await assertHostelAccess(req, data.hostelId);
    const expense = await Expense.create({
      orgId: new Types.ObjectId(req.auth!.orgId!),
      hostelId: hId,
      category: data.category,
      description: data.description,
      amountPaise: rupeesToPaise(data.amountRupees),
      date: data.date ? new Date(data.date) : new Date(),
      billFile: trimmedBill,
      status: "recorded",
      recordedBy: new Types.ObjectId(req.auth!.userId),
    });
    res.status(201).json({ expense });
  })
);

/* BIL-7: Securely serve expense bill attachment (strictly scoped by org & assigned hostel) */
router.get(
  "/expenses/:id/bill",
  requireRoles("owner", "accountant", "warden"),
  asyncHandler(async (req, res) => {
    const id = String(req.params.id);
    if (!Types.ObjectId.isValid(id)) {
      res.status(400).json({ error: "Invalid expense id" });
      return;
    }
    const filter = getOrgFilter(req);
    const expense = await Expense.findOne({ _id: id, ...filter })
      .select("billFile description category")
      .lean();
    if (!expense) {
      res.status(404).json({ error: "Expense not found" });
      return;
    }
    if (!expense.billFile) {
      res.status(404).json({ error: "No bill attachment found for this expense" });
      return;
    }

    const asDownload = req.query.download === "1";
    const safeName = `${expense.category}-${expense._id.toString().slice(-6)}`;

    if (expense.billFile.startsWith("data:")) {
      const parsed = parseBillDataUrl(expense.billFile);
      if (!parsed) {
        res.status(415).json({ error: "Unsupported or invalid bill attachment format" });
        return;
      }
      res.setHeader("Content-Type", parsed.mime);
      res.setHeader("Content-Length", String(parsed.buffer.length));
      res.setHeader("X-Content-Type-Options", "nosniff");
      res.setHeader(
        "Content-Disposition",
        `${asDownload ? "attachment" : "inline"}; filename="${safeName}.${parsed.ext}"`
      );
      res.send(parsed.buffer);
      return;
    }

    if (/^https?:\/\//i.test(expense.billFile)) {
      res.redirect(expense.billFile);
      return;
    }

    res.status(415).json({ error: "Unsupported bill attachment format" });
  })
);

router.post(
  "/expenses/:id/reverse",
  requireRoles("owner", "accountant"),
  asyncHandler(async (req, res) => {
    const schema = z.object({ reason: z.string().min(3) });
    const { reason } = schema.parse(req.body);
    const filter = getOrgFilter(req);
    const expense = await Expense.findOne({ _id: req.params.id, ...filter });
    if (!expense) {
      res.status(404).json({ error: "Expense not found" });
      return;
    }
    if (expense.status === "reversed") {
      res.status(409).json({ error: "Expense is already reversed" });
      return;
    }
    expense.status = "reversed";
    expense.reversedReason = reason;
    await expense.save();

    await logAudit({
      orgId: expense.orgId,
      userId: req.auth!.userId,
      userName: req.auth!.name,
      action: "EXPENSE_REVERSED",
      entity: "expense",
      entityId: expense._id.toString(),
      after: { category: expense.category, amountPaise: expense.amountPaise, reason },
    });

    res.json({ expense });
  })
);

/* REP-2: Financial Reports (hostel + date range filters; plan-aware export flag) */
router.get(
  "/reports/financial",
  requireRoles("owner", "accountant"),
  asyncHandler(async (req, res) => {
    const hostelId = req.query.hostelId as string | undefined;
    const from = req.query.from as string | undefined;
    const to = req.query.to as string | undefined;
    const filter = getOrgFilter(req, hostelId);

    const buildDateRange = (fromStr?: string, toStr?: string) => {
      if (!fromStr && !toStr) return undefined;
      const range: Record<string, Date> = {};
      if (fromStr) range.$gte = new Date(fromStr);
      if (toStr) {
        const end = new Date(toStr);
        end.setHours(23, 59, 59, 999);
        range.$lte = end;
      }
      return range;
    };

    const dateRange = buildDateRange(from, to);

    const invoiceFilter: Record<string, unknown> = { ...filter, status: { $ne: "reversed" } };
    const paymentFilter: Record<string, unknown> = { ...filter, status: "captured" };
    const expenseFilter: Record<string, unknown> = { ...filter, status: "recorded" };
    if (dateRange) {
      invoiceFilter.dueAt = dateRange;
      paymentFilter.paidAt = dateRange;
      expenseFilter.date = dateRange;
    }

    const [invoices, payments, expenses, deposits, org] = await Promise.all([
      Invoice.find(invoiceFilter).populate("residentId", "name phone").populate("hostelId", "name code").sort({ dueAt: -1 }).lean(),
      Payment.find(paymentFilter).populate("residentId", "name phone").populate("hostelId", "name code").sort({ paidAt: -1 }).lean(),
      Expense.find(expenseFilter).populate("hostelId", "name code").sort({ date: -1 }).lean(),
      Deposit.find(filter).populate("residentId", "name phone status").populate("hostelId", "name code").sort({ createdAt: -1 }).lean(),
      (await import("../models")).Organisation.findById(req.auth!.orgId).populate("planId").lean(),
    ]);

    const planCode = ((org?.planId as unknown as { code?: string })?.code || "trial").toLowerCase();
    const canExport = planCode !== "starter";

    const totalBilledPaise = invoices.reduce((s, i) => s + i.totalPaise + (i.lateFeePaise || 0), 0);
    const totalCollectedPaise = payments.reduce((s, p) => s + p.amountPaise, 0);
    const totalDuesPaise = invoices.reduce(
      (s, i) => s + Math.max(0, i.totalPaise + (i.lateFeePaise || 0) - i.paidPaise),
      0
    );
    const totalExpensesPaise = expenses.reduce((s, e) => s + e.amountPaise, 0);
    const totalDepositsHeldPaise = deposits
      .filter((d) => d.status === "held")
      .reduce((s, d) => s + d.heldPaise, 0);
    const totalDepositsRefundedPaise = deposits
      .filter((d) => d.status === "settled")
      .reduce((s, d) => s + (d.refundedPaise || 0), 0);

    const expensesByCategory: Record<string, number> = {};
    for (const e of expenses) {
      expensesByCategory[e.category] = (expensesByCategory[e.category] || 0) + e.amountPaise;
    }

    res.json({
      filters: { hostelId: hostelId || null, from: from || null, to: to || null },
      plan: { code: planCode, canExport },
      summary: {
        totalBilledPaise,
        totalCollectedPaise,
        totalDuesPaise,
        totalExpensesPaise,
        netOperatingPaise: totalCollectedPaise - totalExpensesPaise,
        totalDepositsHeldPaise,
        totalDepositsRefundedPaise,
        collectionRate: totalBilledPaise > 0 ? Math.round((totalCollectedPaise / totalBilledPaise) * 100) : 0,
      },
      expensesByCategory,
      invoices,
      payments,
      expenses,
      deposits,
    });
  })
);

/* Billing reminders (scheduled; idempotent) */
router.get(
  "/reminders",
  requireRoles("owner", "accountant", "warden"),
  asyncHandler(async (req, res) => {
    const hostelId = req.query.hostelId as string | undefined;
    const filter = getOrgFilter(req, hostelId);
    const reminders = await Reminder.find(filter)
      .populate("residentId", "name phone email")
      .populate("hostelId", "name code")
      .populate("invoiceId", "invoiceNumber period totalPaise paidPaise status dueAt")
      .sort({ createdAt: -1 })
      .lean();
    res.json({ reminders });
  })
);

router.post(
  "/billing/run-scheduled",
  requireRoles("owner", "accountant"),
  asyncHandler(async (_req, res) => {
    const { runBillingScheduler } = await import("../services/billingScheduler");
    const result = await runBillingScheduler(new Date());
    res.json({ result });
  })
);

/* BIL-8: Search & filter invoices with resident-wise summary */
router.get(
  "/invoices/search",
  requireRoles("owner", "accountant"),
  asyncHandler(async (req, res) => {
    const hostelId = req.query.hostelId as string | undefined;
    const status = req.query.status as string | undefined;
    const monthYear = req.query.monthYear as string | undefined;
    const dateFrom = req.query.dateFrom as string | undefined;
    const dateTo = req.query.dateTo as string | undefined;
    const search = (req.query.search as string || "").trim().toLowerCase();

    const filter = getOrgFilter(req, hostelId);

    // Filter by status
    if (status && status !== "all") {
      if (status === "overdue") {
        filter.status = { $in: ["unpaid", "partial"] };
        filter.dueAt = { $lt: new Date() };
      } else {
        filter.status = status;
      }
    }

    // Filter by month/year
    if (monthYear && /^\d{4}-\d{2}$/.test(monthYear)) {
      filter.period = monthYear;
    }

    // Filter by date range
    if (dateFrom || dateTo) {
      const dateFilter: Record<string, Date> = {};
      if (dateFrom) dateFilter.$gte = new Date(dateFrom);
      if (dateTo) {
        const end = new Date(dateTo);
        end.setHours(23, 59, 59, 999);
        dateFilter.$lte = end;
      }
      filter.dueAt = dateFilter;
    }

    let invoices = await Invoice.find(filter)
      .populate("residentId", "name phone")
      .populate("hostelId", "name code")
      .sort({ createdAt: -1 })
      .lean();

    // Search: resident name, phone, invoice number (case-insensitive)
    if (search) {
      invoices = invoices.filter((inv) => {
        const resident = inv.residentId as unknown as { name: string; phone: string };
        const name = resident?.name?.toLowerCase() || "";
        const phone = resident?.phone?.toLowerCase() || "";
        const invNum = inv.invoiceNumber?.toLowerCase() || "";
        return name.includes(search) || phone.includes(search) || invNum.includes(search);
      });
    }

    // Compute summary
    const summary = {
      totalBilled: invoices.reduce((s, i) => s + i.totalPaise + (i.lateFeePaise || 0), 0),
      totalPaid: invoices.reduce((s, i) => s + i.paidPaise, 0),
      lateFeesTotal: invoices.reduce((s, i) => s + (i.lateFeePaise || 0), 0),
      outstandingBalance: invoices.reduce(
        (s, i) =>
          s +
          Math.max(0, i.totalPaise + (i.lateFeePaise || 0) - i.paidPaise),
        0
      ),
    };

    // Compute counts
    const counts = {
      total: invoices.length,
      paid: invoices.filter((i) => i.status === "paid").length,
      unpaid: invoices.filter((i) => i.status === "unpaid").length,
      partial: invoices.filter((i) => i.status === "partial").length,
      overdue: invoices.filter(
        (i) =>
          (i.status === "unpaid" || i.status === "partial") && i.dueAt < new Date()
      ).length,
    };

    res.json({ invoices, summary, counts });
  })
);

/* BIL-9: Get complete billing history for a resident (invoices, payments, deposits, late fees) */
router.get(
  "/resident/:residentId/history",
  requireRoles("owner", "accountant"),
  asyncHandler(async (req, res) => {
    const residentId = req.params.residentId as string;
    if (!Types.ObjectId.isValid(residentId)) {
      res.status(400).json({ error: "Invalid residentId" });
      return;
    }

    const filter = getOrgFilter(req);
    const residentObjectId = new Types.ObjectId(residentId);
    
    const resident = await Resident.findOne({
      _id: residentObjectId,
      ...filter,
    })
      .select("name phone email hostelId status allotmentId")
      .lean();

    if (!resident) {
      res.status(404).json({ error: "Resident not found" });
      return;
    }

    // Fetch all invoices for resident
    const invoices = await Invoice.find({
      residentId: residentObjectId,
      orgId: filter.orgId,
    })
      .populate("hostelId", "name code")
      .sort({ createdAt: -1 })
      .lean();

    // Fetch all payments for resident
    const payments = await Payment.find({
      residentId: residentObjectId,
      orgId: filter.orgId,
    })
      .populate("hostelId", "name code")
      .sort({ paidAt: -1 })
      .lean();

    // Fetch deposits
    const deposits = await Deposit.findOne({
      residentId: residentObjectId,
      orgId: filter.orgId,
    })
      .populate("hostelId", "name code")
      .lean();

    // Enrich payments with invoice allocations
    const paymentsWithAllocations = await Promise.all(
      payments.map((p) => withInvoiceAllocations(p))
    );

    // Compile late fees & waivers from invoices
    const lateFeesAndWaivers = invoices
      .filter((i) => i.lateFeePaise > 0 || i.waivedPaise > 0)
      .map((i) => ({
        invoiceId: i._id.toString(),
        invoiceNumber: i.invoiceNumber,
        period: i.period,
        lateFees: i.lateFeePaise,
        waived: i.waivedPaise,
        waivedReason: i.waivedReason,
      }));

    res.json({
      resident,
      invoices,
      payments: paymentsWithAllocations,
      deposits: deposits || null,
      lateFeesAndWaivers,
    });
  })
);

/* BIL-10: Export invoices as PDF (resident-wise or filtered) */
router.post(
  "/export-pdf",
  requireRoles("owner", "accountant"),
  asyncHandler(async (req, res) => {
    const schema = z.object({
      residentId: z.string().optional(),
      hostelId: z.string().optional(),
      monthYear: z.string().optional(),
    });
    const data = schema.parse(req.body);

    const filter = getOrgFilter(req, data.hostelId);

    if (data.residentId) {
      if (!Types.ObjectId.isValid(data.residentId)) {
        res.status(400).json({ error: "Invalid residentId" });
        return;
      }
      filter.residentId = new Types.ObjectId(data.residentId);
    }

    if (data.monthYear && /^\d{4}-\d{2}$/.test(data.monthYear)) {
      filter.period = data.monthYear;
    }

    const invoices = await Invoice.find(filter)
      .populate("residentId", "name phone")
      .populate("hostelId", "name code address city")
      .sort({ dueAt: -1 })
      .lean();

    if (invoices.length === 0) {
      res.status(404).json({ error: "No invoices found for export" });
      return;
    }

    const org = await (await import("../models")).Organisation.findById(filter.orgId).lean();

    // Build PDF content as HTML string (basic implementation)
    let htmlContent = `
<!DOCTYPE html>
<html>
<head>
  <meta charset="UTF-8">
  <style>
    body { font-family: Arial, sans-serif; margin: 20px; color: #333; }
    .header { text-align: center; margin-bottom: 30px; border-bottom: 2px solid #333; padding-bottom: 10px; }
    .header h1 { margin: 0; color: #0066cc; }
    .header p { margin: 5px 0; font-size: 12px; }
    .section { margin-top: 20px; }
    .section h2 { font-size: 14px; color: #0066cc; border-bottom: 1px solid #ccc; padding-bottom: 5px; }
    table { width: 100%; border-collapse: collapse; margin-top: 10px; }
    th, td { padding: 8px; text-align: left; border-bottom: 1px solid #ddd; }
    th { background-color: #f0f0f0; font-weight: bold; }
    .text-right { text-align: right; }
    .total-row { background-color: #f9f9f9; font-weight: bold; }
    .footer { margin-top: 30px; padding-top: 10px; border-top: 1px solid #ccc; font-size: 11px; color: #666; }
  </style>
</head>
<body>
  <div class="header">
    <h1>${org?.name || "Hostel Management"}</h1>
    <p>Billing Report</p>
    <p>Generated on ${new Date().toLocaleDateString("en-IN", { year: "numeric", month: "long", day: "numeric" })}</p>
  </div>

  <div class="section">
    <h2>Invoices Summary</h2>
    <table>
      <thead>
        <tr>
          <th>Invoice #</th>
          <th>Resident</th>
          <th>Period</th>
          <th class="text-right">Amount (₹)</th>
          <th class="text-right">Paid (₹)</th>
          <th class="text-right">Due (₹)</th>
          <th>Status</th>
        </tr>
      </thead>
      <tbody>
`;

    let totalAmount = 0,
      totalPaid = 0,
      totalDue = 0;

    for (const inv of invoices) {
      const resident = inv.residentId as unknown as { name: string; phone: string };
      const due = Math.max(0, inv.totalPaise + (inv.lateFeePaise || 0) - inv.paidPaise);
      totalAmount += inv.totalPaise + (inv.lateFeePaise || 0);
      totalPaid += inv.paidPaise;
      totalDue += due;

      htmlContent += `
        <tr>
          <td>${inv.invoiceNumber}</td>
          <td>${resident?.name || ""} (${resident?.phone || ""})</td>
          <td>${inv.period}</td>
          <td class="text-right">₹${((inv.totalPaise + (inv.lateFeePaise || 0)) / 100).toFixed(2)}</td>
          <td class="text-right">₹${(inv.paidPaise / 100).toFixed(2)}</td>
          <td class="text-right">₹${(due / 100).toFixed(2)}</td>
          <td>${inv.status.toUpperCase()}</td>
        </tr>
`;
    }

    htmlContent += `
        <tr class="total-row">
          <td colspan="3">TOTAL</td>
          <td class="text-right">₹${(totalAmount / 100).toFixed(2)}</td>
          <td class="text-right">₹${(totalPaid / 100).toFixed(2)}</td>
          <td class="text-right">₹${(totalDue / 100).toFixed(2)}</td>
          <td></td>
        </tr>
      </tbody>
    </table>
  </div>

  <div class="footer">
    <p>This is a system-generated report. For discrepancies, contact your hostel management.</p>
  </div>
</body>
</html>
`;

    // Return HTML as text that can be printed to PDF by browser
    const pdfBuffer = Buffer.from(htmlContent);
    res.setHeader("Content-Type", "text/html");
    res.setHeader("Content-Disposition", "attachment; filename=billing-report.html");
    res.send(pdfBuffer);
  })
);

/* BIL-11: Export invoices as CSV */
router.post(
  "/export-csv",
  requireRoles("owner", "accountant"),
  asyncHandler(async (req, res) => {
    const schema = z.object({
      residentId: z.string().optional(),
      hostelId: z.string().optional(),
      monthYear: z.string().optional(),
      status: z.string().optional(),
    });
    const data = schema.parse(req.body);

    const filter = getOrgFilter(req, data.hostelId);

    if (data.residentId) {
      if (!Types.ObjectId.isValid(data.residentId)) {
        res.status(400).json({ error: "Invalid residentId" });
        return;
      }
      filter.residentId = new Types.ObjectId(data.residentId);
    }

    if (data.monthYear && /^\d{4}-\d{2}$/.test(data.monthYear)) {
      filter.period = data.monthYear;
    }

    if (data.status && data.status !== "all") {
      filter.status = data.status;
    }

    const invoices = await Invoice.find(filter)
      .populate("residentId", "name phone")
      .populate("hostelId", "name")
      .sort({ createdAt: -1 })
      .lean();

    if (invoices.length === 0) {
      res.status(404).json({ error: "No invoices found for export" });
      return;
    }

    // Build CSV content
    const headers = [
      "Resident Name",
      "Mobile",
      "Invoice #",
      "Period",
      "Amount (₹)",
      "Paid (₹)",
      "Status",
      "Hostel",
      "Date",
    ];

    const rows: string[] = [headers.map((h) => `"${h}"`).join(",")];

    for (const inv of invoices) {
      const resident = inv.residentId as unknown as { name: string; phone: string };
      const hostel = inv.hostelId as unknown as { name: string };
      const amount = (inv.totalPaise + (inv.lateFeePaise || 0)) / 100;
      const paid = inv.paidPaise / 100;

      rows.push(
        [
          `"${resident?.name || ""}"`,
          `"${resident?.phone || ""}"`,
          `"${inv.invoiceNumber}"`,
          `"${inv.period}"`,
          `"${amount.toFixed(2)}"`,
          `"${paid.toFixed(2)}"`,
          `"${inv.status.toUpperCase()}"`,
          `"${hostel?.name || ""}"`,
          `"${inv.createdAt?.toLocaleDateString("en-IN") || ""}"`,
        ].join(",")
      );
    }

    // Add summary section
    const totalAmount = invoices.reduce(
      (s, i) => s + i.totalPaise + (i.lateFeePaise || 0),
      0
    );
    const totalPaid = invoices.reduce((s, i) => s + i.paidPaise, 0);
    rows.push("");
    rows.push(`"SUMMARY"`);
    rows.push(`"Total Invoices","${invoices.length}"`);
    rows.push(`"Total Amount (₹)","${(totalAmount / 100).toFixed(2)}"`);
    rows.push(`"Total Paid (₹)","${(totalPaid / 100).toFixed(2)}"`);
    rows.push(
      `"Outstanding Balance (₹)","${((totalAmount - totalPaid) / 100).toFixed(2)}"`
    );

    const csvContent = rows.join("\n");

    res.setHeader("Content-Type", "text/csv");
    res.setHeader(
      "Content-Disposition",
      `attachment; filename=billing-export-${Date.now()}.csv`
    );
    res.send(csvContent);
  })
);

export default router;
