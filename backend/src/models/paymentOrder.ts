import mongoose, { Schema, Types } from "mongoose";

export type PaymentOrderStatus =
  | "created"
  | "processing"
  | "capturing"
  | "captured"
  | "failed"
  | "cancelled"
  | "expired";

export interface IPaymentOrder {
  _id: Types.ObjectId;
  orgId: Types.ObjectId;
  hostelId: Types.ObjectId;
  residentId: Types.ObjectId;
  invoiceId: Types.ObjectId;
  razorpayOrderId: string;
  razorpayPaymentId?: string;
  amountPaise: number;
  currency: "INR";
  status: PaymentOrderStatus;
  active: boolean;
  failureReason?: string;
  capturedAt?: Date;
  failedAt?: Date;
  finalizingAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const paymentOrderSchema = new Schema<IPaymentOrder>(
  {
    orgId: { type: Schema.Types.ObjectId, ref: "Organisation", required: true, index: true },
    hostelId: { type: Schema.Types.ObjectId, ref: "Hostel", required: true, index: true },
    residentId: { type: Schema.Types.ObjectId, ref: "Resident", required: true, index: true },
    invoiceId: { type: Schema.Types.ObjectId, ref: "Invoice", required: true },
    razorpayOrderId: { type: String, required: true, trim: true },
    razorpayPaymentId: { type: String, trim: true },
    amountPaise: { type: Number, required: true, min: 1 },
    currency: { type: String, required: true, enum: ["INR"], default: "INR" },
    status: {
      type: String,
      enum: ["created", "processing", "capturing", "captured", "failed", "cancelled", "expired"],
      default: "created",
      index: true,
    },
    active: { type: Boolean, default: true, index: true },
    failureReason: { type: String },
    capturedAt: { type: Date },
    failedAt: { type: Date },
    finalizingAt: { type: Date },
  },
  { timestamps: true }
);

paymentOrderSchema.index({ razorpayOrderId: 1 }, { unique: true });
paymentOrderSchema.index({ razorpayPaymentId: 1 }, { unique: true, sparse: true });
// Only one live order per invoice. Failed/cancelled/captured orders release the invoice slot.
paymentOrderSchema.index(
  { invoiceId: 1 },
  { unique: true, partialFilterExpression: { active: true } }
);

export const PaymentOrder = mongoose.model<IPaymentOrder>("PaymentOrder", paymentOrderSchema);