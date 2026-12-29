import { Router } from "express";
import crypto from "crypto";
import { Types } from "mongoose";
import { z } from "zod";
import { Bed, Enquiry, Hostel, Invoice, Payment, PaymentOrder, Resident } from "../models";
import { env } from "../config/env";
import { asyncHandler } from "../utils/helpers";
import { rupeesToPaise } from "../utils/billingRules";
import { logAudit } from "../utils/audit";
import {
  KycViewTokenPayload,
  PaymentLinkTokenPayload,
  verifySignedToken,
} from "../utils/signedLinks";
import {
  captureRazorpayPayment,
  createRazorpayOrder,
  fetchRazorpayPayment,
  verifyRazorpayPaymentSignature,
} from "../utils/razorpay";
import {
  finalizeCapturedPayment,
  markFailedPayment,
  PaymentError,
} from "../utils/paymentFinalizer";

const router = Router();

/* Public hostel info for shareable enquiry form (RES-1) */
router.get(
  "/hostels/:hostelId",
  asyncHandler(async (req, res) => {
    if (!Types.ObjectId.isValid(String(req.params.hostelId))) {
      res.status(400).json({ error: "Invalid hostel id" });
      return;
    }
    const hostel = await Hostel.findOne({ _id: req.params.hostelId, deleted: false })
      .select("name code address city type")
      .lean();
    if (!hostel) {
      res.status(404).json({ error: "Hostel not found" });
      return;
    }
    const vacantBeds = await Bed.countDocuments({ hostelId: hostel._id, status: "vacant" });
    res.json({ hostel, vacantBeds });
  })
);

/* Public enquiry submission from shareable link (no auth required) */
router.post(
  "/enquiries/:hostelId",
  asyncHandler(async (req, res) => {
    if (!Types.ObjectId.isValid(String(req.params.hostelId))) {
      res.status(400).json({ error: "Invalid hostel id" });
      return;
    }
    const schema = z.object({
      name: z.string().min(2),
      phone: z.string().min(8),
      email: z.string().email().optional().or(z.literal("")),
      preferredSharing: z.number().int().min(1).max(8).optional(),
      budgetRupees: z.number().optional(),
      notes: z.string().optional(),
    });
    const data = schema.parse(req.body);
    const hostel = await Hostel.findOne({ _id: req.params.hostelId, deleted: false }).lean();
    if (!hostel) {
      res.status(404).json({ error: "Hostel not found" });
      return;
    }

    const vacantBeds = await Bed.countDocuments({ hostelId: hostel._id, status: "vacant" });
    const enquiry = await Enquiry.create({
      orgId: hostel.orgId,
      hostelId: hostel._id,
      name: data.name,
      phone: data.phone,
      email: data.email || undefined,
      source: "shareable_form",
      preferredSharing: data.preferredSharing,
      budgetPaise: data.budgetRupees ? rupeesToPaise(data.budgetRupees) : undefined,
      status: vacantBeds > 0 ? "new" : "waitlisted",
      notes: data.notes,
    });

    res.status(201).json({
      enquiryId: enquiry._id,
      status: enquiry.status,
      message:
        vacantBeds > 0
          ? "Thank you! Our warden will contact you shortly."
          : "All beds are currently full. You have been added to our waiting list.",
    });
  })
);

/* DPDP: 5-minute signed KYC view link verification & audit log */
router.get(
  "/kyc/view/:token",
  asyncHandler(async (req, res) => {
    const payload = verifySignedToken<KycViewTokenPayload>(String(req.params.token), "kyc_view");
    if (!payload) {
      res.status(401).json({ error: "This KYC view link is invalid or has expired (5-minute limit)." });
      return;
    }

    const resident = await Resident.findOne({
      _id: payload.residentId,
      orgId: payload.orgId,
    })
      .select("name kycFiles orgId")
      .lean();
    const doc = resident?.kycFiles?.[payload.fileIndex];
    if (!resident || !doc) {
      res.status(404).json({ error: "KYC document not found or purged per retention policy." });
      return;
    }

    await logAudit({
      orgId: resident.orgId,
      userId: payload.issuedBy,
      userName: "SignedLinkViewer",
      action: "KYC_VIEWED",
      entity: "resident",
      entityId: resident._id.toString(),
      after: { fileIndex: payload.fileIndex, type: doc.type },
    });

    res.json({
      residentName: resident.name,
      document: {
        type: doc.type,
        maskedNumber: doc.maskedNumber || null,
        fileRef: doc.fileRef,
        uploadedAt: doc.uploadedAt,
        verified: doc.verified,
      },
      expiresAt: new Date(payload.exp).toISOString(),
    });
  })
);

/* Public rent payment link details (no login required, strictly scoped by HMAC token) */
router.get(
  "/pay/:token",
  asyncHandler(async (req, res) => {
    const payload = verifySignedToken<PaymentLinkTokenPayload>(String(req.params.token), "payment_link");
    if (!payload) {
      res.status(401).json({ error: "This payment link is invalid or has expired." });
      return;
    }

    const invoice = await Invoice.findOne({
      _id: payload.invoiceId,
      orgId: payload.orgId,
      residentId: payload.residentId,
    })
      .populate("hostelId", "name city address")
      .populate("residentId", "name phone email")
      .lean();
    if (!invoice) {
      res.status(404).json({ error: "Invoice not found." });
      return;
    }

    const duePaise = Math.max(0, invoice.totalPaise + (invoice.lateFeePaise || 0) - invoice.paidPaise);
    const hostelDoc = invoice.hostelId as unknown as { name: string; city?: string; address?: string };
    const residentDoc = invoice.residentId as unknown as { name: string; phone: string; email?: string };

    res.json({
      invoice: {
        _id: invoice._id,
        invoiceNumber: invoice.invoiceNumber,
        period: invoice.period,
        status: invoice.status,
        lines: invoice.lines,
        totalPaise: invoice.totalPaise,
        lateFeePaise: invoice.lateFeePaise || 0,
        paidPaise: invoice.paidPaise,
        duePaise,
        dueAt: invoice.dueAt,
      },
      hostel: {
        name: hostelDoc?.name || "Hostel",
        city: hostelDoc?.city,
        address: hostelDoc?.address,
      },
      resident: {
        name: residentDoc?.name || "Resident",
        phoneMasked: residentDoc?.phone ? `${residentDoc.phone.slice(0, 2)}******${residentDoc.phone.slice(-2)}` : "",
      },
      razorpayConfigured: Boolean(env.razorpayKeyId && env.razorpayKeySecret),
      expiresAt: new Date(payload.exp).toISOString(),
    });
  })
);

/* Create Razorpay Test Mode order from signed public payment link */
router.post(
  "/pay/:token/create-order",
  asyncHandler(async (req, res) => {
    const payload = verifySignedToken<PaymentLinkTokenPayload>(String(req.params.token), "payment_link");
    if (!payload) {
      res.status(401).json({ error: "This payment link is invalid or has expired." });
      return;
    }

    const invoice = await Invoice.findOne({
      _id: payload.invoiceId,
      orgId: payload.orgId,
      residentId: payload.residentId,
      status: { $in: ["unpaid", "partial"] },
    }).lean();
    if (!invoice) {
      res.status(404).json({ error: "Invoice not found or already paid." });
      return;
    }

    const resident = await Resident.findOne({ _id: payload.residentId, orgId: payload.orgId })
      .select("name phone email")
      .lean();
    if (!resident) {
      res.status(404).json({ error: "Resident not found." });
      return;
    }

    const duePaise = Math.max(0, invoice.totalPaise + (invoice.lateFeePaise || 0) - invoice.paidPaise);
    if (duePaise <= 0) {
      res.status(409).json({ error: "Invoice is already fully paid." });
      return;
    }

    const activeOrder = await PaymentOrder.findOne({ invoiceId: invoice._id, active: true }).lean();
    if (activeOrder && activeOrder.status !== "captured") {
      res.json({
        orderId: activeOrder.razorpayOrderId,
        razorpayOrderId: activeOrder.razorpayOrderId,
        amountPaise: activeOrder.amountPaise,
        currency: activeOrder.currency,
        keyId: env.razorpayKeyId,
        description: `${invoice.invoiceNumber} - ${invoice.period}`,
        prefill: { name: resident.name, contact: resident.phone, email: resident.email || undefined },
      });
      return;
    }

    if (!env.razorpayKeyId || !env.razorpayKeySecret) {
      res.status(503).json({ error: "Online payments are not configured yet. Please contact the hostel office." });
      return;
    }

    const receipt = `pl_${crypto.randomBytes(10).toString("hex")}`;
    let razorpayOrder;
    try {
      razorpayOrder = await createRazorpayOrder({
        amountPaise: duePaise,
        receipt,
        notes: {
          invoiceId: invoice._id.toString(),
          residentId: payload.residentId,
          orgId: payload.orgId,
          kind: "payment_link",
        },
      });
    } catch {
      res.status(502).json({ error: "Could not create Razorpay payment order." });
      return;
    }

    const order = await PaymentOrder.create({
      orgId: new Types.ObjectId(payload.orgId),
      hostelId: invoice.hostelId,
      residentId: new Types.ObjectId(payload.residentId),
      invoiceId: invoice._id,
      razorpayOrderId: razorpayOrder.id,
      amountPaise: duePaise,
      currency: "INR",
      status: "created",
      active: true,
    });

    res.status(201).json({
      orderId: order.razorpayOrderId,
      razorpayOrderId: order.razorpayOrderId,
      amountPaise: order.amountPaise,
      currency: order.currency,
      keyId: env.razorpayKeyId,
      description: `${invoice.invoiceNumber} - ${invoice.period}`,
      prefill: { name: resident.name, contact: resident.phone, email: resident.email || undefined },
    });
  })
);

/* Verify Razorpay payment for a signed public payment link */
router.post(
  "/pay/:token/verify",
  asyncHandler(async (req, res) => {
    const payload = verifySignedToken<PaymentLinkTokenPayload>(String(req.params.token), "payment_link");
    if (!payload) {
      res.status(401).json({ error: "This payment link is invalid or has expired." });
      return;
    }

    const schema = z
      .object({
        razorpay_order_id: z.string().min(1),
        razorpay_payment_id: z.string().min(1),
        razorpay_signature: z.string().min(1),
      })
      .strict();
    const { razorpay_order_id, razorpay_payment_id, razorpay_signature } = schema.parse(req.body);

    if (!env.razorpayKeySecret) {
      res.status(503).json({ error: "Razorpay key is not configured." });
      return;
    }
    if (!verifyRazorpayPaymentSignature(razorpay_order_id, razorpay_payment_id, razorpay_signature)) {
      res.status(400).json({ error: "Invalid payment signature." });
      return;
    }

    const order = await PaymentOrder.findOne({
      razorpayOrderId: razorpay_order_id,
      orgId: payload.orgId,
      residentId: payload.residentId,
      invoiceId: payload.invoiceId,
    }).lean();
    if (!order) {
      res.status(404).json({ error: "Payment order not found." });
      return;
    }
    if (order.status === "captured") {
      const existing = await Payment.findOne({ razorpayOrderId: razorpay_order_id }).lean();
      res.json({
        status: "captured",
        idempotent: true,
        receiptNumber: existing?.receiptNumber,
      });
      return;
    }

    let gatewayPayment = await fetchRazorpayPayment(razorpay_payment_id);
    if (gatewayPayment.order_id !== order.razorpayOrderId || Number(gatewayPayment.amount) !== order.amountPaise || gatewayPayment.currency !== "INR") {
      res.status(400).json({ error: "Payment verification mismatch." });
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
      res.status(402).json({ error: "Payment was not captured." });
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
      });
      res.json({
        status: "captured",
        idempotent: result.idempotent,
        receiptNumber: result.payment.receiptNumber,
      });
    } catch (err) {
      if (err instanceof PaymentError) {
        res.status(err.statusCode).json({ error: err.message, code: err.code });
        return;
      }
      throw err;
    }
  })
);

export default router;
