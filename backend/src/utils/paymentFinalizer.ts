import { Types } from "mongoose";
import { Invoice, Payment, PaymentOrder, Resident } from "../models";
import { generateDocNumber } from "./helpers";
import { logAudit } from "./audit";
import { mapRazorpayMethod } from "./razorpay";

export class PaymentError extends Error {
  statusCode: number;
  code?: string;

  constructor(message: string, statusCode = 400, code?: string) {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
  }
}

export interface FinalizeCapturedInput {
  razorpayOrderId: string;
  razorpayPaymentId: string;
  amountPaise: number;
  currency: string;
  method?: string;
  source?: "verify" | "webhook";
  eventId?: string;
  actor?: { userId?: string; userName?: string };
}

export interface FinalizeResult {
  payment: any;
  order: any;
  idempotent: boolean;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function generateUniquePayment(input: {
  orgId: Types.ObjectId;
  hostelId: Types.ObjectId;
  residentId: Types.ObjectId;
  razorpayOrderId: string;
  razorpayPaymentId: string;
  amountPaise: number;
  method?: string;
  allocations: Array<{ invoiceId: Types.ObjectId; appliedPaise: number }>;
  actor?: { userId?: string; userName?: string };
}): Promise<any> {
  const base = {
    orgId: input.orgId,
    hostelId: input.hostelId,
    residentId: input.residentId,
    amountPaise: input.amountPaise,
    mode: mapRazorpayMethod(input.method),
    gatewayId: input.razorpayOrderId,
    razorpayOrderId: input.razorpayOrderId,
    razorpayPaymentId: input.razorpayPaymentId,
    gatewayMethod: input.method,
    source: "razorpay" as const,
    allocations: input.allocations,
    status: "captured" as const,
    paidAt: new Date(),
    recordedBy: input.actor?.userId ? new Types.ObjectId(input.actor.userId) : undefined,
  };

  for (let attempt = 0; attempt < 5; attempt += 1) {
    try {
      return await Payment.create({ ...base, receiptNumber: generateDocNumber("RCP") });
    } catch (err: any) {
      if (err?.code !== 11000) throw err;
      const existingByOrder = await Payment.findOne({ razorpayOrderId: input.razorpayOrderId });
      if (existingByOrder) return existingByOrder;
      // Duplicate receipt number: retry with a fresh receipt number.
    }
  }
  throw new PaymentError("Could not allocate a unique receipt number", 500, "RECEIPT_COLLISION");
}

async function applyInvoiceAllocations(order: any, payment: any): Promise<void> {
  for (const allocation of payment.allocations || []) {
    const invoice = await Invoice.findOne({
      _id: allocation.invoiceId,
      orgId: order.orgId,
    }).lean();

    if (!invoice) {
      throw new PaymentError("Invoice is no longer open for this payment", 409, "INVOICE_NOT_OPEN");
    }

    const alreadyApplied = (invoice.paymentIds || []).some(
      (id: unknown) => String(id) === payment._id.toString()
    );
    if (alreadyApplied) continue;

    if (!["unpaid", "partial"].includes(invoice.status)) {
      throw new PaymentError("Invoice is no longer open for this payment", 409, "INVOICE_NOT_OPEN");
    }

    const due = invoice.totalPaise - invoice.paidPaise;
    if (due <= 0 || allocation.appliedPaise > due) {
      throw new PaymentError("Invoice allocation exceeds outstanding balance", 409, "ALLOCATION_EXCEEDED");
    }

    const result = await Invoice.updateOne(
      {
        _id: invoice._id,
        orgId: order.orgId,
        paymentIds: { $ne: payment._id },
      },
      [
        {
          $set: {
            paidPaise: { $add: ["$paidPaise", allocation.appliedPaise] },
            status: {
              $cond: [
                { $gte: [{ $add: ["$paidPaise", allocation.appliedPaise] }, "$totalPaise"] },
                "paid",
                {
                  $cond: [
                    { $gt: [{ $add: ["$paidPaise", allocation.appliedPaise] }, 0] },
                    "partial",
                    "unpaid",
                  ],
                },
              ],
            },
            paymentIds: { $concatArrays: [{ $ifNull: ["$paymentIds", []] }, [payment._id]] },
          },
        },
      ]
    );

    if (result.matchedCount === 0) {
      throw new PaymentError("Invoice was modified by another payment", 409, "INVOICE_CONFLICT");
    }
  }
}

async function waitForCompletion(orderId: string, razorpayOrderId: string, razorpayPaymentId: string) {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    const freshOrder = await PaymentOrder.findById(orderId).lean();
    if (!freshOrder) throw new PaymentError("Payment order disappeared", 404, "ORDER_NOT_FOUND");

    const existing = await Payment.findOne({ razorpayOrderId: razorpayOrderId });
    if (existing && existing.razorpayPaymentId === razorpayPaymentId) {
      await applyInvoiceAllocations(freshOrder, existing);
      if (freshOrder.status !== "captured") {
        await PaymentOrder.updateOne(
          { _id: freshOrder._id },
          { $set: { status: "captured", active: false, razorpayPaymentId: existing.razorpayPaymentId, capturedAt: new Date() } }
        );
      }
      return { payment: existing, order: freshOrder, idempotent: true };
    }
    if (freshOrder.status === "failed" || freshOrder.status === "cancelled" || freshOrder.status === "expired") {
      throw new PaymentError("Payment order is no longer payable", 409, "ORDER_NOT_PAYABLE");
    }
    await sleep(100);
  }
  throw new PaymentError("Payment is already being processed", 409, "PROCESSING_IN_PROGRESS");
}

export async function finalizeCapturedPayment(input: FinalizeCapturedInput): Promise<FinalizeResult> {
  if (input.currency !== "INR") throw new PaymentError("Only INR payments are supported", 400, "CURRENCY_MISMATCH");
  if (!Number.isFinite(input.amountPaise) || input.amountPaise <= 0) {
    throw new PaymentError("Invalid payment amount", 400, "INVALID_AMOUNT");
  }

  const order = await PaymentOrder.findOne({ razorpayOrderId: input.razorpayOrderId });
  if (!order) throw new PaymentError("Unknown Razorpay order", 404, "ORDER_NOT_FOUND");

  const resident = await Resident.findOne({
    _id: order.residentId,
    orgId: order.orgId,
    status: { $ne: "moved_out" },
  }).lean();
  if (!resident) throw new PaymentError("Resident is not active for this payment", 409, "RESIDENT_INACTIVE");

  if (order.amountPaise !== input.amountPaise || order.currency !== input.currency) {
    if (order.active) {
      await PaymentOrder.findOneAndUpdate(
        { _id: order._id, active: true },
        {
          $set: {
            status: "failed",
            active: false,
            failureReason: "amount_or_currency_mismatch",
            failedAt: new Date(),
          },
        }
      );
      await logAudit({
        orgId: order.orgId,
        action: "PAYMENT_AMOUNT_MISMATCH",
        entity: "payment_order",
        entityId: order._id.toString(),
        after: {
          razorpayOrderId: order.razorpayOrderId,
          razorpayPaymentId: input.razorpayPaymentId,
          orderAmountPaise: order.amountPaise,
          receivedAmountPaise: input.amountPaise,
        },
      });
    }
    throw new PaymentError("Payment amount or currency does not match the order", 409, "AMOUNT_MISMATCH");
  }

  if (order.status === "captured") {
    if (order.razorpayPaymentId === input.razorpayPaymentId) {
      const existing = await Payment.findOne({ razorpayOrderId: order.razorpayOrderId });
      if (existing) {
        await applyInvoiceAllocations(order, existing);
        return { payment: existing, order, idempotent: true };
      }
    }
    throw new PaymentError("Order is already captured with a different payment", 409, "ORDER_ALREADY_CAPTURED");
  }

  if (order.status === "failed" || order.status === "cancelled" || order.status === "expired") {
    throw new PaymentError("Payment order is no longer payable", 409, "ORDER_NOT_PAYABLE");
  }

  const existingByPayment = await Payment.findOne({ razorpayPaymentId: input.razorpayPaymentId });
  if (existingByPayment) {
    if (existingByPayment.razorpayOrderId === order.razorpayOrderId) {
      await applyInvoiceAllocations(order, existingByPayment);
      await PaymentOrder.updateOne(
        { _id: order._id },
        { $set: { status: "captured", active: false, razorpayPaymentId: existingByPayment.razorpayPaymentId, capturedAt: new Date() } }
      );
      return { payment: existingByPayment, order, idempotent: true };
    }
    throw new PaymentError("This Razorpay payment is already attached to another order", 409, "PAYMENT_REPLAY");
  }

  const locked = await PaymentOrder.findOneAndUpdate(
    { _id: order._id, active: true, status: { $in: ["created", "processing"] } },
    {
      $set: {
        status: "capturing",
        active: false,
        finalizingAt: new Date(),
      },
    },
    { new: true }
  );

  if (!locked) {
    return waitForCompletion(order._id.toString(), order.razorpayOrderId, input.razorpayPaymentId);
  }

  const invoice = await Invoice.findOne({
    _id: order.invoiceId,
    orgId: order.orgId,
    residentId: order.residentId,
    status: { $in: ["unpaid", "partial"] },
  }).lean();

  if (!invoice) {
    await PaymentOrder.findOneAndUpdate(
      { _id: order._id, active: true },
      { $set: { status: "failed", active: false, failureReason: "invoice_not_open", failedAt: new Date() } }
    );
    throw new PaymentError("Invoice is no longer open for this payment", 409, "INVOICE_NOT_OPEN");
  }

  const due = invoice.totalPaise - invoice.paidPaise;
  if (due <= 0 || input.amountPaise > due) {
    await PaymentOrder.findOneAndUpdate(
      { _id: order._id, active: true },
      { $set: { status: "failed", active: false, failureReason: "amount_exceeds_outstanding", failedAt: new Date() } }
    );
    throw new PaymentError("Payment amount exceeds the invoice outstanding balance", 409, "AMOUNT_EXCEEDS_OUTSTANDING");
  }

  const allocations = [{ invoiceId: invoice._id, appliedPaise: input.amountPaise }];

  let payment: any;
  try {
    payment = await generateUniquePayment({
      orgId: order.orgId,
      hostelId: order.hostelId,
      residentId: order.residentId,
      razorpayOrderId: order.razorpayOrderId,
      razorpayPaymentId: input.razorpayPaymentId,
      amountPaise: input.amountPaise,
      method: input.method,
      allocations,
      actor: input.actor,
    });
  } catch (err) {
    await PaymentOrder.updateOne(
      { _id: order._id, active: true },
      { $set: { status: "failed", active: false, failureReason: "payment_creation_failed", failedAt: new Date() } }
    );
    throw err;
  }

  await applyInvoiceAllocations(order, payment);

  await PaymentOrder.findByIdAndUpdate(order._id, {
    $set: {
      status: "captured",
      active: false,
      razorpayPaymentId: payment.razorpayPaymentId,
      capturedAt: new Date(),
      finalizingAt: undefined,
      failureReason: undefined,
    },
  });

  await logAudit({
    orgId: order.orgId,
    userId: input.actor?.userId,
    userName: input.actor?.userName,
    action: "PAYMENT_FINALIZED",
    entity: "payment",
    entityId: payment._id.toString(),
    after: {
      receiptNumber: payment.receiptNumber,
      razorpayOrderId: payment.razorpayOrderId,
      razorpayPaymentId: payment.razorpayPaymentId,
      amountPaise: payment.amountPaise,
      source: input.source || "verify",
      eventId: input.eventId,
    },
  });

  return { payment, order, idempotent: false };
}

export async function markFailedPayment(input: {
  razorpayOrderId: string;
  razorpayPaymentId: string;
  reason?: string;
  source?: "verify" | "webhook";
  eventId?: string;
}): Promise<{ status: "failed" | "ignored_captured" | "already_failed" | "unknown"; order: any }> {
  const order = await PaymentOrder.findOne({ razorpayOrderId: input.razorpayOrderId });
  if (!order) return { status: "unknown", order: null };

  if (order.status === "captured") return { status: "ignored_captured", order };
  if (order.status === "failed") return { status: "already_failed", order };

  // A failed attempt does not invalidate the Razorpay order: another attempt or an
  // out-of-order captured event may still succeed. Failed events must not touch balances.
  await logAudit({
    orgId: order.orgId,
    action: "PAYMENT_FAILED",
    entity: "payment_order",
    entityId: order._id.toString(),
    after: {
      razorpayOrderId: order.razorpayOrderId,
      razorpayPaymentId: input.razorpayPaymentId,
      reason: input.reason,
      source: input.source || "webhook",
      eventId: input.eventId,
    },
  });

  return { status: "failed", order };
}