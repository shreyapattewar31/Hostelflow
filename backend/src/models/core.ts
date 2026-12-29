import mongoose, { Schema, Types } from "mongoose";

export type Role =
  | "super_admin"
  | "owner"
  | "warden"
  | "accountant"
  | "guard"
  | "resident";

export type BedStatus =
  | "vacant"
  | "reserved"
  | "occupied"
  | "on_notice"
  | "maintenance";

export type SubscriptionStatus =
  | "trial"
  | "active"
  | "past_due"
  | "read_only"
  | "suspended"
  | "cancelled";

/* 1. Plans (managed by Super Admin only, no orgId) */
export interface IPlan {
  _id: Types.ObjectId;
  code: string;
  name: string;
  priceMonthlyPaise: number;
  isCustomPricing?: boolean;
  customPricingLabel?: string;
  bedLimit: number; // -1 for custom/configurable (>750 beds)
  hostelLimit: number; // -1 for unlimited
  features: string[];
  active: boolean;
}

const planSchema = new Schema<IPlan>(
  {
    code: { type: String, required: true, unique: true, lowercase: true, trim: true },
    name: { type: String, required: true, trim: true },
    priceMonthlyPaise: { type: Number, required: true, min: 0 },
    isCustomPricing: { type: Boolean, default: false },
    customPricingLabel: { type: String, trim: true },
    bedLimit: { type: Number, required: true, min: -1 },
    hostelLimit: { type: Number, required: true }, // -1 unlimited
    features: [{ type: String }],
    active: { type: Boolean, default: true },
  },
  { timestamps: true }
);

export const Plan = mongoose.model<IPlan>("Plan", planSchema);

/* 2. Organisations (one per SaaS customer) */
export interface IOrganisation {
  _id: Types.ObjectId;
  name: string;
  slug: string;
  planId: Types.ObjectId;
  subscriptionStatus: SubscriptionStatus;
  renewsAt: Date;
  contactPhone: string;
  contactEmail?: string;
  city?: string;
  customBedLimit?: number;
  smsCredits: number;
  whatsappCredits: number;
  suspendedReason?: string;
  razorpayKeyId?: string;
  createdAt: Date;
  updatedAt: Date;
}

const organisationSchema = new Schema<IOrganisation>(
  {
    name: { type: String, required: true, trim: true },
    slug: { type: String, required: true, unique: true, lowercase: true, trim: true },
    planId: { type: Schema.Types.ObjectId, ref: "Plan", required: true },
    subscriptionStatus: {
      type: String,
      enum: ["trial", "active", "past_due", "read_only", "suspended", "cancelled"],
      default: "trial",
    },
    renewsAt: { type: Date, required: true },
    contactPhone: { type: String, required: true, trim: true },
    contactEmail: { type: String, trim: true },
    city: { type: String, trim: true },
    customBedLimit: { type: Number, min: 1 },
    smsCredits: { type: Number, default: 250 },
    whatsappCredits: { type: Number, default: 250 },
    suspendedReason: { type: String },
    razorpayKeyId: { type: String },
  },
  { timestamps: true }
);

export const Organisation = mongoose.model<IOrganisation>("Organisation", organisationSchema);

/* 3. Users (phone unique within an organisation) */
export interface IUser {
  _id: Types.ObjectId;
  orgId?: Types.ObjectId; // undefined only for platform super_admin
  name: string;
  phone: string;
  email?: string;
  passwordHash?: string;
  role: Role;
  hostelIds: Types.ObjectId[];
  residentId?: Types.ObjectId;
  active: boolean;
  tokenVersion: number;
  deactivatedAt?: Date;
  twoFactorEnabled: boolean;
  createdAt: Date;
}

const userSchema = new Schema<IUser>(
  {
    orgId: { type: Schema.Types.ObjectId, ref: "Organisation", index: true },
    name: { type: String, required: true, trim: true },
    phone: { type: String, required: true, trim: true },
    email: { type: String, trim: true, lowercase: true },
    passwordHash: { type: String },
    role: {
      type: String,
      enum: ["super_admin", "owner", "warden", "accountant", "guard", "resident"],
      required: true,
    },
    hostelIds: [{ type: Schema.Types.ObjectId, ref: "Hostel" }],
    residentId: { type: Schema.Types.ObjectId, ref: "Resident" },
    active: { type: Boolean, default: true },
    tokenVersion: { type: Number, default: 0 },
    deactivatedAt: { type: Date },
    twoFactorEnabled: { type: Boolean, default: false },
  },
  { timestamps: true }
);
userSchema.index({ orgId: 1, phone: 1 }, { unique: true });

export const User = mongoose.model<IUser>("User", userSchema);

/* 4. Hostels */
export interface IBillingSettings {
  invoiceDay: number;
  dueDay: number;
  lateFeePerDayPaise: number;
  lateFeeCapPaise: number;
  securityDepositMonths: number;
  noticePeriodDays: number;
  gstEnabled: boolean;
  gstRatePercent: number;
  waiverLimitPaise: number;
  reminderDaysBefore: number[];
  reminderDaysAfter: number[];
}

export interface IHostel {
  _id: Types.ObjectId;
  orgId: Types.ObjectId;
  name: string;
  code: string;
  address: string;
  city: string;
  type: "boys" | "girls" | "coed";
  curfewTime: string; // HH:mm
  mealOptOutCutoffHour: number;
  billingSettings: IBillingSettings;
  deleted: boolean;
  createdAt: Date;
}

const hostelSchema = new Schema<IHostel>(
  {
    orgId: { type: Schema.Types.ObjectId, ref: "Organisation", required: true, index: true },
    name: { type: String, required: true, trim: true },
    code: { type: String, required: true, trim: true, uppercase: true },
    address: { type: String, required: true, trim: true },
    city: { type: String, required: true, trim: true },
    type: { type: String, enum: ["boys", "girls", "coed"], default: "coed" },
    curfewTime: { type: String, default: "22:30" },
    mealOptOutCutoffHour: { type: Number, default: 20 },
    billingSettings: {
      invoiceDay: { type: Number, default: 1 },
      dueDay: { type: Number, default: 5 },
      lateFeePerDayPaise: { type: Number, default: 5000 },
      lateFeeCapPaise: { type: Number, default: 50000 },
      securityDepositMonths: { type: Number, default: 2 },
      noticePeriodDays: { type: Number, default: 30 },
      gstEnabled: { type: Boolean, default: false },
      gstRatePercent: { type: Number, default: 5 },
      waiverLimitPaise: { type: Number, default: 100000 },
      reminderDaysBefore: { type: [Number], default: [3, 1] },
      reminderDaysAfter: { type: [Number], default: [1, 3, 7] },
    },
    deleted: { type: Boolean, default: false },
  },
  { timestamps: true }
);
hostelSchema.index({ orgId: 1, code: 1 }, { unique: true });

export const Hostel = mongoose.model<IHostel>("Hostel", hostelSchema);

/* 5. Rooms (number unique within a hostel) */
export interface IRoom {
  _id: Types.ObjectId;
  orgId: Types.ObjectId;
  hostelId: Types.ObjectId;
  floor: number;
  number: string;
  sharing: number;
  baseRentPaise: number;
  hasAc: boolean;
  amenities: string[];
}

const roomSchema = new Schema<IRoom>(
  {
    orgId: { type: Schema.Types.ObjectId, ref: "Organisation", required: true, index: true },
    hostelId: { type: Schema.Types.ObjectId, ref: "Hostel", required: true, index: true },
    floor: { type: Number, required: true },
    number: { type: String, required: true, trim: true },
    sharing: { type: Number, required: true, min: 1, max: 12 },
    baseRentPaise: { type: Number, required: true, min: 0 },
    hasAc: { type: Boolean, default: false },
    amenities: [{ type: String }],
  },
  { timestamps: true }
);
roomSchema.index({ hostelId: 1, number: 1 }, { unique: true });

export const Room = mongoose.model<IRoom>("Room", roomSchema);

/* 6. Beds (counts towards plan limit) */
export interface IBed {
  _id: Types.ObjectId;
  orgId: Types.ObjectId;
  hostelId: Types.ObjectId;
  roomId: Types.ObjectId;
  label: string;
  status: BedStatus;
  rentOverridePaise?: number;
  currentResidentId?: Types.ObjectId;
  reservedUntil?: Date;
  reservedForName?: string;
}

const bedSchema = new Schema<IBed>(
  {
    orgId: { type: Schema.Types.ObjectId, ref: "Organisation", required: true, index: true },
    hostelId: { type: Schema.Types.ObjectId, ref: "Hostel", required: true, index: true },
    roomId: { type: Schema.Types.ObjectId, ref: "Room", required: true, index: true },
    label: { type: String, required: true, trim: true },
    status: {
      type: String,
      enum: ["vacant", "reserved", "occupied", "on_notice", "maintenance"],
      default: "vacant",
      index: true,
    },
    rentOverridePaise: { type: Number, min: 0 },
    currentResidentId: { type: Schema.Types.ObjectId, ref: "Resident" },
    reservedUntil: { type: Date },
    reservedForName: { type: String },
  },
  { timestamps: true }
);
bedSchema.index({ roomId: 1, label: 1 }, { unique: true });

export const Bed = mongoose.model<IBed>("Bed", bedSchema);

/* 7. Enquiries (converts to resident once) */
export interface IEnquiry {
  _id: Types.ObjectId;
  orgId: Types.ObjectId;
  hostelId: Types.ObjectId;
  name: string;
  phone: string;
  email?: string;
  source: "walk_in" | "shareable_form" | "whatsapp" | "referral" | "phone";
  preferredSharing?: number;
  budgetPaise?: number;
  followUpAt?: Date;
  status: "new" | "contacted" | "waitlisted" | "offered" | "booked" | "converted" | "lost";
  notes?: string;
  bookingAmountPaise?: number;
  reservedBedId?: Types.ObjectId;
  holdExpiresAt?: Date;
  convertedResidentId?: Types.ObjectId;
  createdAt: Date;
}

const enquirySchema = new Schema<IEnquiry>(
  {
    orgId: { type: Schema.Types.ObjectId, ref: "Organisation", required: true, index: true },
    hostelId: { type: Schema.Types.ObjectId, ref: "Hostel", required: true, index: true },
    name: { type: String, required: true, trim: true },
    phone: { type: String, required: true, trim: true },
    email: { type: String, trim: true },
    source: {
      type: String,
      enum: ["walk_in", "shareable_form", "whatsapp", "referral", "phone"],
      default: "walk_in",
    },
    preferredSharing: { type: Number },
    budgetPaise: { type: Number },
    followUpAt: { type: Date },
    status: {
      type: String,
      enum: ["new", "contacted", "waitlisted", "offered", "booked", "converted", "lost"],
      default: "new",
    },
    notes: { type: String },
    bookingAmountPaise: { type: Number, default: 0 },
    reservedBedId: { type: Schema.Types.ObjectId, ref: "Bed" },
    holdExpiresAt: { type: Date },
    convertedResidentId: { type: Schema.Types.ObjectId, ref: "Resident" },
  },
  { timestamps: true }
);

export const Enquiry = mongoose.model<IEnquiry>("Enquiry", enquirySchema);

/* 8. Residents */
export interface IResident {
  _id: Types.ObjectId;
  orgId: Types.ObjectId;
  hostelId: Types.ObjectId;
  name: string;
  phone: string;
  email?: string;
  dob: Date;
  gender: "male" | "female" | "other";
  occupation?: string;
  organization?: string;
  photoUrl?: string;
  permanentAddress?: string;
  guardian: {
    name: string;
    phone: string;
    relation: string;
  };
  emergencyContact: {
    name: string;
    phone: string;
  };
  kycFiles: Array<{
    type: "aadhaar_masked" | "college_id" | "office_id" | "passport" | "other";
    maskedNumber?: string;
    fileRef: string;
    uploadedAt: Date;
    verified: boolean;
  }>;
  consent: {
    privacyNoticeAccepted: boolean;
    privacyAcceptedAt?: Date;
    guardianConsentRecorded: boolean;
    guardianConsentAt?: Date;
    guardianConsentBy?: string;
    guardianConsentNote?: string;
  };
  foodIncluded: boolean;
  expectedStayDays: number;
  qrCode: string;
  status: "active" | "on_notice" | "moved_out" | "draft";
  currentBedId?: Types.ObjectId;
  currentRoomId?: Types.ObjectId;
  joinedAt: Date;
  noticeGivenAt?: Date;
  intendedMoveOutAt?: Date;
  movedOutAt?: Date;
  inspectionNote?: string;
  inspectionDamagePaise?: number;
  createdAt: Date;
}

const residentSchema = new Schema<IResident>(
  {
    orgId: { type: Schema.Types.ObjectId, ref: "Organisation", required: true, index: true },
    hostelId: { type: Schema.Types.ObjectId, ref: "Hostel", required: true, index: true },
    name: { type: String, required: true, trim: true },
    phone: { type: String, required: true, trim: true },
    email: { type: String, trim: true },
    dob: { type: Date, required: true },
    gender: { type: String, enum: ["male", "female", "other"], default: "male" },
    occupation: { type: String },
    organization: { type: String },
    photoUrl: { type: String },
    permanentAddress: { type: String },
    guardian: {
      name: { type: String, required: true },
      phone: { type: String, required: true },
      relation: { type: String, default: "Parent" },
    },
    emergencyContact: {
      name: { type: String, required: true },
      phone: { type: String, required: true },
    },
    kycFiles: [
      {
        type: {
          type: String,
          enum: ["aadhaar_masked", "college_id", "office_id", "passport", "other"],
          default: "aadhaar_masked",
        },
        maskedNumber: { type: String },
        fileRef: { type: String, required: true },
        uploadedAt: { type: Date, default: Date.now },
        verified: { type: Boolean, default: false },
      },
    ],
    consent: {
      privacyNoticeAccepted: { type: Boolean, default: false },
      privacyAcceptedAt: { type: Date },
      guardianConsentRecorded: { type: Boolean, default: false },
      guardianConsentAt: { type: Date },
      guardianConsentBy: { type: String },
      guardianConsentNote: { type: String },
    },
    foodIncluded: { type: Boolean, default: true },
    expectedStayDays: { type: Number, default: 180 },
    qrCode: { type: String, required: true, unique: true },
    status: {
      type: String,
      enum: ["active", "on_notice", "moved_out", "draft"],
      default: "draft",
      index: true,
    },
    currentBedId: { type: Schema.Types.ObjectId, ref: "Bed" },
    currentRoomId: { type: Schema.Types.ObjectId, ref: "Room" },
    joinedAt: { type: Date, default: Date.now },
    noticeGivenAt: { type: Date },
    intendedMoveOutAt: { type: Date },
    movedOutAt: { type: Date },
    inspectionNote: { type: String },
    inspectionDamagePaise: { type: Number, default: 0 },
  },
  { timestamps: true }
);

export const Resident = mongoose.model<IResident>("Resident", residentSchema);

/* 9. Allotments (UNIQUE index on bedId while active — BED-3!) */
export interface IAllotment {
  _id: Types.ObjectId;
  orgId: Types.ObjectId;
  hostelId: Types.ObjectId;
  residentId: Types.ObjectId;
  bedId: Types.ObjectId;
  roomId: Types.ObjectId;
  rentPaise: number;
  from: Date;
  to?: Date;
  status: "active" | "transferred" | "ended";
  transferReason?: string;
}

const allotmentSchema = new Schema<IAllotment>(
  {
    orgId: { type: Schema.Types.ObjectId, ref: "Organisation", required: true, index: true },
    hostelId: { type: Schema.Types.ObjectId, ref: "Hostel", required: true, index: true },
    residentId: { type: Schema.Types.ObjectId, ref: "Resident", required: true, index: true },
    bedId: { type: Schema.Types.ObjectId, ref: "Bed", required: true },
    roomId: { type: Schema.Types.ObjectId, ref: "Room", required: true },
    rentPaise: { type: Number, required: true, min: 0 },
    from: { type: Date, required: true },
    to: { type: Date },
    status: { type: String, enum: ["active", "transferred", "ended"], default: "active" },
    transferReason: { type: String },
  },
  { timestamps: true }
);

// Enforces BED-3 at the database level: a bed can never have two active allotments
allotmentSchema.index(
  { bedId: 1 },
  { unique: true, partialFilterExpression: { status: "active" } }
);

export const Allotment = mongoose.model<IAllotment>("Allotment", allotmentSchema);

/* 10. Staff Invitations (single-use, expiring, SHA-256 hashed tokens) */
export interface IStaffInvitation {
  _id: Types.ObjectId;
  orgId: Types.ObjectId;
  hostelIds: Types.ObjectId[];
  email: string;
  phone: string;
  name: string;
  role: Role;
  tokenHash: string; // SHA-256 hash of single-use invite token (never stored in plaintext)
  accepted: boolean;
  usedAt?: Date;
  expiresAt: Date;
  invitedBy?: Types.ObjectId;
  selectedChannels?: Array<"email" | "whatsapp">;
  deliveryChannels?: {
    email?: { sent: boolean; sentAt?: Date; messageId?: string; error?: string };
    whatsapp?: { sent: boolean; sentAt?: Date; messageId?: string; error?: string };
  };
  createdAt: Date;
}

const staffInvitationSchema = new Schema<IStaffInvitation>(
  {
    orgId: { type: Schema.Types.ObjectId, ref: "Organisation", required: true, index: true },
    hostelIds: [{ type: Schema.Types.ObjectId, ref: "Hostel", required: true }],
    email: { type: String, required: true, trim: true, lowercase: true },
    phone: { type: String, required: true, trim: true },
    name: { type: String, required: true, trim: true },
    role: {
      type: String,
      enum: ["warden", "accountant", "guard"],
      required: true,
    },
    tokenHash: { type: String, required: true, unique: true, index: true },
    accepted: { type: Boolean, default: false },
    usedAt: { type: Date },
    expiresAt: { type: Date, required: true, expires: 0 },
    invitedBy: { type: Schema.Types.ObjectId, ref: "User" },
    selectedChannels: {
      type: [String],
      enum: ["email", "whatsapp"],
      default: undefined,
    },
    deliveryChannels: {
      email: {
        sent: { type: Boolean },
        sentAt: { type: Date },
        messageId: { type: String },
        error: { type: String },
      },
      whatsapp: {
        sent: { type: Boolean },
        sentAt: { type: Date },
        messageId: { type: String },
        error: { type: String },
      },
    },
  },
  { timestamps: true }
);

staffInvitationSchema.index(
  { orgId: 1, email: 1 },
  { unique: true, partialFilterExpression: { accepted: { $eq: false } } }
);

export const StaffInvitation = mongoose.model<IStaffInvitation>("StaffInvitation", staffInvitationSchema);
