import mongoose, { Schema, Types } from "mongoose";

/* 10. Invoices (unique per resident, period, type) */
export interface IInvoiceLine {
  label: string;
  category: "rent" | "food" | "electricity" | "late_fee" | "other" | "gst" | "waiver";
  amountPaise: number;
  gstApplied?: boolean;
}

export interface IInvoice {
  _id: Types.ObjectId;
  orgId: Types.ObjectId;
  hostelId: Types.ObjectId;
  residentId: Types.ObjectId;
  invoiceNumber: string;
  period: string; // e.g. "2026-12"
  type: "monthly" | "joining" | "electricity" | "misc";
  lines: IInvoiceLine[];
  totalPaise: number;
  paidPaise: number;
  lateFeePaise: number;
  waivedPaise: number;
  waivedReason?: string;
  dueAt: Date;
  status: "unpaid" | "partial" | "paid" | "waived" | "reversed";
  reversedReason?: string;
  createdAt: Date;
  paymentIds: Types.ObjectId[];
}

const invoiceSchema = new Schema<IInvoice>(
  {
    orgId: { type: Schema.Types.ObjectId, ref: "Organisation", required: true, index: true },
    hostelId: { type: Schema.Types.ObjectId, ref: "Hostel", required: true, index: true },
    residentId: { type: Schema.Types.ObjectId, ref: "Resident", required: true, index: true },
    invoiceNumber: { type: String, required: true, trim: true },
    period: { type: String, required: true, trim: true },
    type: { type: String, enum: ["monthly", "joining", "electricity", "misc"], default: "monthly" },
    lines: [
      {
        label: { type: String, required: true },
        category: {
          type: String,
          enum: ["rent", "food", "electricity", "late_fee", "other", "gst", "waiver"],
          default: "rent",
        },
        amountPaise: { type: Number, required: true },
        gstApplied: { type: Boolean, default: false },
      },
    ],
    totalPaise: { type: Number, required: true, min: 0 },
    paidPaise: { type: Number, default: 0, min: 0 },
    lateFeePaise: { type: Number, default: 0, min: 0 },
    waivedPaise: { type: Number, default: 0, min: 0 },
    waivedReason: { type: String },
    dueAt: { type: Date, required: true },
    status: {
      type: String,
      enum: ["unpaid", "partial", "paid", "waived", "reversed"],
      default: "unpaid",
      index: true,
    },
    reversedReason: { type: String },
    paymentIds: {
      type: [Schema.Types.ObjectId],
      ref: "Payment",
      default: [],
      index: false,
    },
  },
  { timestamps: true }
);
invoiceSchema.index({ orgId: 1, residentId: 1, period: 1, type: 1 }, { unique: true });

export const Invoice = mongoose.model<IInvoice>("Invoice", invoiceSchema);

/* 11. Payments (gatewayId unique; reversal only, never deleted) */
export interface IPayment {
  _id: Types.ObjectId;
  orgId: Types.ObjectId;
  hostelId: Types.ObjectId;
  residentId: Types.ObjectId;
  receiptNumber: string;
  amountPaise: number;
  mode: "upi" | "card" | "netbanking" | "cash" | "bank_transfer";
  gatewayId?: string;
  razorpayOrderId?: string;
  razorpayPaymentId?: string;
  gatewayMethod?: string;
  source: "manual" | "razorpay";
  reference?: string;
  allocations: Array<{
    invoiceId: Types.ObjectId;
    appliedPaise: number;
  }>;
  status: "captured" | "reversed";
  reversedReason?: string;
  reversedAt?: Date;
  reversedBy?: Types.ObjectId;
  recordedBy?: Types.ObjectId;
  paidAt: Date;
  createdAt: Date;
}

const paymentSchema = new Schema<IPayment>(
  {
    orgId: { type: Schema.Types.ObjectId, ref: "Organisation", required: true, index: true },
    hostelId: { type: Schema.Types.ObjectId, ref: "Hostel", required: true, index: true },
    residentId: { type: Schema.Types.ObjectId, ref: "Resident", required: true, index: true },
    receiptNumber: { type: String, required: true, trim: true },
    amountPaise: { type: Number, required: true, min: 1 },
    mode: {
      type: String,
      enum: ["upi", "card", "netbanking", "cash", "bank_transfer"],
      required: true,
    },
    gatewayId: { type: String },
    razorpayOrderId: { type: String, trim: true },
    razorpayPaymentId: { type: String, trim: true },
    gatewayMethod: { type: String, trim: true },
    source: { type: String, enum: ["manual", "razorpay"], default: "manual" },
    reference: { type: String },
    allocations: [
      {
        invoiceId: { type: Schema.Types.ObjectId, ref: "Invoice", required: true },
        appliedPaise: { type: Number, required: true },
      },
    ],
    status: { type: String, enum: ["captured", "reversed"], default: "captured" },
    reversedReason: { type: String },
    reversedAt: { type: Date },
    reversedBy: { type: Schema.Types.ObjectId, ref: "User" },
    recordedBy: { type: Schema.Types.ObjectId, ref: "User" },
    paidAt: { type: Date, default: Date.now },
  },
  { timestamps: true }
);
paymentSchema.index({ gatewayId: 1 }, { unique: true, sparse: true });
paymentSchema.index({ razorpayOrderId: 1 }, { unique: true, sparse: true });
paymentSchema.index({ razorpayPaymentId: 1 }, { unique: true, sparse: true });
paymentSchema.index({ orgId: 1, receiptNumber: 1 }, { unique: true });

export const Payment = mongoose.model<IPayment>("Payment", paymentSchema);

/* 12. Deposits (liability held separate from income) */
export interface IDeposit {
  _id: Types.ObjectId;
  orgId: Types.ObjectId;
  hostelId: Types.ObjectId;
  residentId: Types.ObjectId;
  heldPaise: number;
  deductions: Array<{
    label: string;
    amountPaise: number;
    category: "unpaid_invoices" | "electricity" | "damage" | "notice_shortfall" | "other";
  }>;
  refundedPaise: number;
  status: "held" | "settled";
  settledAt?: Date;
  settlementRef?: string;
  createdAt: Date;
}

const depositSchema = new Schema<IDeposit>(
  {
    orgId: { type: Schema.Types.ObjectId, ref: "Organisation", required: true, index: true },
    hostelId: { type: Schema.Types.ObjectId, ref: "Hostel", required: true, index: true },
    residentId: { type: Schema.Types.ObjectId, ref: "Resident", required: true, unique: true },
    heldPaise: { type: Number, required: true, min: 0 },
    deductions: [
      {
        label: { type: String, required: true },
        amountPaise: { type: Number, required: true, min: 0 },
        category: {
          type: String,
          enum: ["unpaid_invoices", "electricity", "damage", "notice_shortfall", "other"],
          default: "other",
        },
      },
    ],
    refundedPaise: { type: Number, default: 0, min: 0 },
    status: { type: String, enum: ["held", "settled"], default: "held" },
    settledAt: { type: Date },
    settlementRef: { type: String },
  },
  { timestamps: true }
);

export const Deposit = mongoose.model<IDeposit>("Deposit", depositSchema);

/* 13. Expenses (reversal only, no delete — BIL-7) */
export interface IExpense {
  _id: Types.ObjectId;
  orgId: Types.ObjectId;
  hostelId: Types.ObjectId;
  category: "electricity" | "water" | "salary" | "maintenance" | "food" | "internet" | "rent" | "other";
  description: string;
  amountPaise: number;
  date: Date;
  billFile?: string;
  status: "recorded" | "reversed";
  reversedReason?: string;
  recordedBy?: Types.ObjectId;
  createdAt: Date;
}

const expenseSchema = new Schema<IExpense>(
  {
    orgId: { type: Schema.Types.ObjectId, ref: "Organisation", required: true, index: true },
    hostelId: { type: Schema.Types.ObjectId, ref: "Hostel", required: true, index: true },
    category: {
      type: String,
      enum: ["electricity", "water", "salary", "maintenance", "food", "internet", "rent", "other"],
      required: true,
    },
    description: { type: String, required: true, trim: true },
    amountPaise: { type: Number, required: true, min: 1 },
    date: { type: Date, required: true },
    billFile: { type: String },
    status: { type: String, enum: ["recorded", "reversed"], default: "recorded" },
    reversedReason: { type: String },
    recordedBy: { type: Schema.Types.ObjectId, ref: "User" },
  },
  { timestamps: true }
);

export const Expense = mongoose.model<IExpense>("Expense", expenseSchema);

/* 14. Billing reminders (idempotent, sent by the scheduled job) */
export type BillingReminderType = "before" | "on_due" | "after";

export interface IReminder {
  _id: Types.ObjectId;
  orgId: Types.ObjectId;
  hostelId: Types.ObjectId;
  residentId: Types.ObjectId;
  invoiceId: Types.ObjectId;
  reminderType: BillingReminderType;
  scheduledFor: Date;
  sentAt?: Date;
  status: "pending" | "sent" | "queued_mock" | "failed" | "skipped";
  channel: "email" | "sms" | "whatsapp";
  messageId?: string;
  error?: string;
  key: string;
  createdAt: Date;
}

const reminderSchema = new Schema<IReminder>(
  {
    orgId: { type: Schema.Types.ObjectId, ref: "Organisation", required: true, index: true },
    hostelId: { type: Schema.Types.ObjectId, ref: "Hostel", required: true, index: true },
    residentId: { type: Schema.Types.ObjectId, ref: "Resident", required: true, index: true },
    invoiceId: { type: Schema.Types.ObjectId, ref: "Invoice", required: true, index: true },
    reminderType: { type: String, enum: ["before", "on_due", "after"], required: true },
    scheduledFor: { type: Date, required: true },
    sentAt: { type: Date },
    status: { type: String, enum: ["pending", "sent", "queued_mock", "failed", "skipped"], default: "pending" },
    channel: { type: String, enum: ["email", "sms", "whatsapp"], required: true },
    messageId: { type: String },
    error: { type: String },
    key: { type: String, required: true, unique: true },
  },
  { timestamps: true }
);

reminderSchema.index({ invoiceId: 1, reminderType: 1, scheduledFor: 1 }, { unique: true });

export const Reminder = mongoose.model<IReminder>("Reminder", reminderSchema);
