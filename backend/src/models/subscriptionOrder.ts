import mongoose, { Schema, Types } from "mongoose";

export type SubscriptionOrderStatus = "created" | "captured" | "failed" | "cancelled";

/**
 * Separate ledger for SaaS subscription payments (org -> HostelFlow platform).
 * Strictly isolated from resident rent PaymentOrder / Payment collections.
 */
export interface ISubscriptionOrder {
  _id: Types.ObjectId;
  orgId: Types.ObjectId;
  planId: Types.ObjectId;
  planCode: string;
  planName: string;
  initiatedBy: Types.ObjectId;
  razorpayOrderId: string;
  razorpayPaymentId?: string;
  amountPaise: number;
  currency: "INR";
  status: SubscriptionOrderStatus;
  failureReason?: string;
  capturedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const subscriptionOrderSchema = new Schema<ISubscriptionOrder>(
  {
    orgId: { type: Schema.Types.ObjectId, ref: "Organisation", required: true, index: true },
    planId: { type: Schema.Types.ObjectId, ref: "Plan", required: true },
    planCode: { type: String, required: true, trim: true, lowercase: true },
    planName: { type: String, required: true, trim: true },
    initiatedBy: { type: Schema.Types.ObjectId, ref: "User", required: true },
    razorpayOrderId: { type: String, required: true, trim: true },
    razorpayPaymentId: { type: String, trim: true },
    amountPaise: { type: Number, required: true, min: 1 },
    currency: { type: String, required: true, enum: ["INR"], default: "INR" },
    status: {
      type: String,
      enum: ["created", "captured", "failed", "cancelled"],
      default: "created",
      index: true,
    },
    failureReason: { type: String },
    capturedAt: { type: Date },
  },
  { timestamps: true }
);

subscriptionOrderSchema.index({ razorpayOrderId: 1 }, { unique: true });
subscriptionOrderSchema.index({ razorpayPaymentId: 1 }, { unique: true, sparse: true });

export const SubscriptionOrder = mongoose.model<ISubscriptionOrder>(
  "SubscriptionOrder",
  subscriptionOrderSchema
);
