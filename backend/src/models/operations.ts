import mongoose, { Schema, Types } from "mongoose";

/* 14. Complaints (status changes appended — OPS-1 & OPS-2) */
export interface IComplaint {
  _id: Types.ObjectId;
  orgId: Types.ObjectId;
  hostelId: Types.ObjectId;
  residentId: Types.ObjectId;
  roomNumber?: string;
  category: "plumbing" | "electrical" | "wifi" | "cleaning" | "food" | "security" | "other";
  title: string;
  description: string;
  photoUrl?: string;
  status: "open" | "in_progress" | "resolved" | "closed";
  priority: "low" | "medium" | "high";
  dueAt: Date;
  escalatedToOwner: boolean;
  history: Array<{
    status: string;
    note: string;
    byName: string;
    at: Date;
  }>;
  createdAt: Date;
}

const complaintSchema = new Schema<IComplaint>(
  {
    orgId: { type: Schema.Types.ObjectId, ref: "Organisation", required: true, index: true },
    hostelId: { type: Schema.Types.ObjectId, ref: "Hostel", required: true, index: true },
    residentId: { type: Schema.Types.ObjectId, ref: "Resident", required: true, index: true },
    roomNumber: { type: String },
    category: {
      type: String,
      enum: ["plumbing", "electrical", "wifi", "cleaning", "food", "security", "other"],
      required: true,
    },
    title: { type: String, required: true, trim: true },
    description: { type: String, required: true },
    photoUrl: { type: String },
    status: {
      type: String,
      enum: ["open", "in_progress", "resolved", "closed"],
      default: "open",
      index: true,
    },
    priority: { type: String, enum: ["low", "medium", "high"], default: "medium" },
    dueAt: { type: Date, required: true },
    escalatedToOwner: { type: Boolean, default: false },
    history: [
      {
        status: { type: String, required: true },
        note: { type: String, required: true },
        byName: { type: String, required: true },
        at: { type: Date, default: Date.now },
      },
    ],
  },
  { timestamps: true }
);

export const Complaint = mongoose.model<IComplaint>("Complaint", complaintSchema);

/* 15. Leaves (no overlapping approved leave — OPS-3) */
export interface ILeave {
  _id: Types.ObjectId;
  orgId: Types.ObjectId;
  hostelId: Types.ObjectId;
  residentId: Types.ObjectId;
  from: Date;
  to: Date;
  reason: string;
  destination?: string;
  status: "pending" | "approved" | "rejected" | "returned" | "cancelled";
  approvedBy?: Types.ObjectId;
  guardianNotified: boolean;
  guardianNotifiedAt?: Date;
  rejectionReason?: string;
  createdAt: Date;
}

const leaveSchema = new Schema<ILeave>(
  {
    orgId: { type: Schema.Types.ObjectId, ref: "Organisation", required: true, index: true },
    hostelId: { type: Schema.Types.ObjectId, ref: "Hostel", required: true, index: true },
    residentId: { type: Schema.Types.ObjectId, ref: "Resident", required: true, index: true },
    from: { type: Date, required: true },
    to: { type: Date, required: true },
    reason: { type: String, required: true },
    destination: { type: String },
    status: {
      type: String,
      enum: ["pending", "approved", "rejected", "returned", "cancelled"],
      default: "pending",
    },
    approvedBy: { type: Schema.Types.ObjectId, ref: "User" },
    guardianNotified: { type: Boolean, default: false },
    guardianNotifiedAt: { type: Date },
    rejectionReason: { type: String },
  },
  { timestamps: true }
);

export const Leave = mongoose.model<ILeave>("Leave", leaveSchema);

/* 16. Gate Logs (clientId prevents double sync offline — OPS-4, OPS-5, OPS-7) */
export interface IGateLog {
  _id: Types.ObjectId;
  orgId: Types.ObjectId;
  hostelId: Types.ObjectId;
  residentId: Types.ObjectId;
  direction: "exit" | "entry";
  at: Date;
  guardId?: Types.ObjectId;
  clientId: string;
  method: "qr" | "search" | "offline_sync";
  note?: string;
  isLateReturn: boolean;
}

const gateLogSchema = new Schema<IGateLog>(
  {
    orgId: { type: Schema.Types.ObjectId, ref: "Organisation", required: true, index: true },
    hostelId: { type: Schema.Types.ObjectId, ref: "Hostel", required: true, index: true },
    residentId: { type: Schema.Types.ObjectId, ref: "Resident", required: true, index: true },
    direction: { type: String, enum: ["exit", "entry"], required: true },
    at: { type: Date, required: true, default: Date.now },
    guardId: { type: Schema.Types.ObjectId, ref: "User" },
    clientId: { type: String, required: true, unique: true },
    method: { type: String, enum: ["qr", "search", "offline_sync"], default: "qr" },
    note: { type: String },
    isLateReturn: { type: Boolean, default: false },
  },
  { timestamps: true }
);

export const GateLog = mongoose.model<IGateLog>("GateLog", gateLogSchema);

/* 17. Visitors (OPS-6) */
export interface IVisitor {
  _id: Types.ObjectId;
  orgId: Types.ObjectId;
  hostelId: Types.ObjectId;
  residentId: Types.ObjectId;
  name: string;
  phone: string;
  purpose?: string;
  inAt: Date;
  outAt?: Date;
  guardId?: Types.ObjectId;
}

const visitorSchema = new Schema<IVisitor>(
  {
    orgId: { type: Schema.Types.ObjectId, ref: "Organisation", required: true, index: true },
    hostelId: { type: Schema.Types.ObjectId, ref: "Hostel", required: true, index: true },
    residentId: { type: Schema.Types.ObjectId, ref: "Resident", required: true, index: true },
    name: { type: String, required: true, trim: true },
    phone: { type: String, required: true, trim: true },
    purpose: { type: String },
    inAt: { type: Date, default: Date.now },
    outAt: { type: Date },
    guardId: { type: Schema.Types.ObjectId, ref: "User" },
  },
  { timestamps: true }
);

export const Visitor = mongoose.model<IVisitor>("Visitor", visitorSchema);

/* 18. Notices (audience is hostel, floor or room — COM-1) */
export interface INotice {
  _id: Types.ObjectId;
  orgId: Types.ObjectId;
  hostelId: Types.ObjectId;
  title: string;
  body: string;
  audienceType: "hostel" | "floor" | "room";
  audienceValue?: string; // floor number or room number
  pinned: boolean;
  readBy: Array<{
    residentId: Types.ObjectId;
    name: string;
    at: Date;
  }>;
  postedBy?: Types.ObjectId;
  createdAt: Date;
}

const noticeSchema = new Schema<INotice>(
  {
    orgId: { type: Schema.Types.ObjectId, ref: "Organisation", required: true, index: true },
    hostelId: { type: Schema.Types.ObjectId, ref: "Hostel", required: true, index: true },
    title: { type: String, required: true, trim: true },
    body: { type: String, required: true },
    audienceType: { type: String, enum: ["hostel", "floor", "room"], default: "hostel" },
    audienceValue: { type: String },
    pinned: { type: Boolean, default: false },
    readBy: [
      {
        residentId: { type: Schema.Types.ObjectId, ref: "Resident" },
        name: { type: String },
        at: { type: Date, default: Date.now },
      },
    ],
    postedBy: { type: Schema.Types.ObjectId, ref: "User" },
  },
  { timestamps: true }
);

export const Notice = mongoose.model<INotice>("Notice", noticeSchema);

/* 19. Weekly Menus & Meal Opt-Outs (COM-2) */
export interface IWeeklyMenu {
  _id: Types.ObjectId;
  orgId: Types.ObjectId;
  hostelId: Types.ObjectId;
  weekStart: string; // YYYY-MM-DD
  days: Array<{
    day: string; // Mon..Sun
    breakfast: string;
    lunch: string;
    dinner: string;
  }>;
}

const weeklyMenuSchema = new Schema<IWeeklyMenu>(
  {
    orgId: { type: Schema.Types.ObjectId, ref: "Organisation", required: true, index: true },
    hostelId: { type: Schema.Types.ObjectId, ref: "Hostel", required: true, index: true },
    weekStart: { type: String, required: true },
    days: [
      {
        day: { type: String, required: true },
        breakfast: { type: String, default: "" },
        lunch: { type: String, default: "" },
        dinner: { type: String, default: "" },
      },
    ],
  },
  { timestamps: true }
);
weeklyMenuSchema.index({ hostelId: 1, weekStart: 1 }, { unique: true });

export const WeeklyMenu = mongoose.model<IWeeklyMenu>("WeeklyMenu", weeklyMenuSchema);

export interface IMealOptOut {
  _id: Types.ObjectId;
  orgId: Types.ObjectId;
  hostelId: Types.ObjectId;
  residentId: Types.ObjectId;
  date: string; // YYYY-MM-DD
  meal: "breakfast" | "lunch" | "dinner";
  createdAt: Date;
}

const mealOptOutSchema = new Schema<IMealOptOut>(
  {
    orgId: { type: Schema.Types.ObjectId, ref: "Organisation", required: true, index: true },
    hostelId: { type: Schema.Types.ObjectId, ref: "Hostel", required: true, index: true },
    residentId: { type: Schema.Types.ObjectId, ref: "Resident", required: true, index: true },
    date: { type: String, required: true },
    meal: { type: String, enum: ["breakfast", "lunch", "dinner"], required: true },
  },
  { timestamps: true }
);
mealOptOutSchema.index({ residentId: 1, date: 1, meal: 1 }, { unique: true });

export const MealOptOut = mongoose.model<IMealOptOut>("MealOptOut", mealOptOutSchema);

/* 20. Audit Logs (append only) */
export interface IAuditLog {
  _id: Types.ObjectId;
  orgId?: Types.ObjectId;
  userId?: Types.ObjectId;
  userName?: string;
  action: string;
  entity: string;
  entityId?: string;
  before?: Record<string, unknown>;
  after?: Record<string, unknown>;
  at: Date;
}

const auditLogSchema = new Schema<IAuditLog>({
  orgId: { type: Schema.Types.ObjectId, ref: "Organisation", index: true },
  userId: { type: Schema.Types.ObjectId, ref: "User" },
  userName: { type: String },
  action: { type: String, required: true },
  entity: { type: String, required: true },
  entityId: { type: String },
  before: { type: Schema.Types.Mixed },
  after: { type: Schema.Types.Mixed },
  at: { type: Date, default: Date.now, index: true },
});

const auditLogImmutableError = () => new Error("Audit logs are append-only and cannot be modified or deleted.");
auditLogSchema.pre("updateOne", function () { throw auditLogImmutableError(); });
auditLogSchema.pre("updateMany", function () { throw auditLogImmutableError(); });
auditLogSchema.pre("findOneAndUpdate", function () { throw auditLogImmutableError(); });
auditLogSchema.pre("replaceOne", function () { throw auditLogImmutableError(); });
auditLogSchema.pre("deleteOne", function () { throw auditLogImmutableError(); });
auditLogSchema.pre("deleteMany", function () { throw auditLogImmutableError(); });
auditLogSchema.pre("findOneAndDelete", function () { throw auditLogImmutableError(); });

export const AuditLog = mongoose.model<IAuditLog>("AuditLog", auditLogSchema);
