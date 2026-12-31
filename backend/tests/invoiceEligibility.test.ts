import assert from "node:assert/strict";
import { describe, it, before, after, beforeEach } from "node:test";
import mongoose from "mongoose";
import { Allotment, Bed, Hostel, Invoice, Organisation, Plan, Resident, Room } from "../src/models";
import { generateMonthlyInvoices } from "../src/services/invoiceGenerator";
import { runBillingScheduler } from "../src/services/billingScheduler";

describe("Monthly Invoice Eligibility & Joining-Month Proration Safeguards", () => {
  let orgId: mongoose.Types.ObjectId;
  let hostelId: mongoose.Types.ObjectId;
  let roomId: mongoose.Types.ObjectId;

  before(async () => {
    process.env.NODE_ENV = "test";
    const uri = "mongodb://127.0.0.1:27017/hostel_saas_invoice_elig_test";
    if (mongoose.connection.readyState !== 0) await mongoose.disconnect();
    await mongoose.connect(uri);
  });

  after(async () => {
    await mongoose.connection.dropDatabase().catch(() => undefined);
    await mongoose.disconnect();
  });

  beforeEach(async () => {
    await Promise.all([
      Plan.deleteMany({}),
      Organisation.deleteMany({}),
      Hostel.deleteMany({}),
      Room.deleteMany({}),
      Bed.deleteMany({}),
      Resident.deleteMany({}),
      Allotment.deleteMany({}),
      Invoice.deleteMany({}),
    ]);

    const plan = await Plan.create({
      code: "growth",
      name: "Growth",
      priceMonthlyPaise: 149900,
      bedLimit: 200,
      hostelLimit: 3,
      features: [],
    });
    const org = await Organisation.create({
      name: "Test Org",
      slug: "test-org-inv",
      planId: plan._id,
      subscriptionStatus: "active",
      renewsAt: new Date("2028-01-01"),
      contactPhone: "9800000001",
    });
    orgId = org._id;

    const hostel = await Hostel.create({
      orgId,
      name: "Millenium Test Hostel",
      code: "MTH",
      address: "Pune",
      city: "Pune",
      type: "girls",
      billingSettings: {
        invoiceDay: 1,
        dueDay: 5,
        lateFeePerDayPaise: 5000,
        lateFeeCapPaise: 50000,
        securityDepositMonths: 1,
        noticePeriodDays: 30,
        gstEnabled: false,
        gstRatePercent: 5,
        waiverLimitPaise: 50000,
        reminderDaysBefore: [],
        reminderDaysAfter: [],
      },
    });
    hostelId = hostel._id;

    const room = await Room.create({
      orgId,
      hostelId,
      floor: 1,
      number: "101",
      sharing: 2,
      baseRentPaise: 850000,
      hasAc: false,
      amenities: [],
    });
    roomId = room._id;
  });

  async function seedResident(label: string, joinedAt: Date, withJoiningInvoice: boolean) {
    const bed = await Bed.create({ orgId, hostelId, roomId, label, status: "occupied" });
    const resident = await Resident.create({
      orgId,
      hostelId,
      name: `Resident ${label}`,
      phone: `91000000${label.charCodeAt(0)}`,
      dob: new Date("2002-01-01"),
      gender: "female",
      guardian: { name: "G", phone: "9000000000", relation: "Father" },
      emergencyContact: { name: "E", phone: "9000000000" },
      qrCode: `QR-${label}`,
      status: "active",
      currentBedId: bed._id,
      currentRoomId: roomId,
      joinedAt,
      foodIncluded: true,
    });
    await Allotment.create({
      orgId,
      hostelId,
      residentId: resident._id,
      bedId: bed._id,
      roomId,
      rentPaise: 850000,
      from: joinedAt,
      status: "active",
    });
    if (withJoiningInvoice) {
      const period = `${joinedAt.getFullYear()}-${String(joinedAt.getMonth() + 1).padStart(2, "0")}`;
      await Invoice.create({
        orgId,
        hostelId,
        residentId: resident._id,
        invoiceNumber: `INV-JOIN-${label}`,
        period,
        type: "joining",
        lines: [{ label: "Joining rent", category: "rent", amountPaise: 82300 }],
        totalPaise: 82300,
        paidPaise: 82300,
        lateFeePaise: 0,
        dueAt: new Date(joinedAt.getTime() + 3 * 86400000),
        status: "paid",
      });
    }
    return resident;
  }

  it("1. skips mid-month joiner in joining month (preview & generate), bills normally next month", async () => {
    const priya = await seedResident("A", new Date("2026-12-29T00:00:00.000Z"), true);

    // Preview Rent Run for 2026-12 must skip Priya
    const prevDec = await generateMonthlyInvoices({ orgId, hostelId, period: "2026-12", preview: true });
    assert.equal(prevDec.createdCount, 0);
    assert.equal(prevDec.skippedCount, 1);
    assert.equal(prevDec.items[0].skipped, true);

    // Actual generate for 2026-12 must NOT create a duplicate monthly invoice
    const genDec = await generateMonthlyInvoices({ orgId, hostelId, period: "2026-12", preview: false });
    assert.equal(genDec.createdCount, 0);
    assert.equal(await Invoice.countDocuments({ residentId: priya._id, type: "monthly" }), 0);

    // Next month (2027-01) MUST generate normally and be idempotent on repeat
    const genJan1 = await generateMonthlyInvoices({ orgId, hostelId, period: "2027-01", preview: false });
    assert.equal(genJan1.createdCount, 1);
    const genJan2 = await generateMonthlyInvoices({ orgId, hostelId, period: "2027-01", preview: false });
    assert.equal(genJan2.createdCount, 0);
    assert.equal(genJan2.skippedCount, 1);
  });

  it("2. skips first-day admission in joining month and pre-admission months", async () => {
    await seedResident("B", new Date("2026-12-01T00:00:00.000Z"), true);

    const pre = await generateMonthlyInvoices({ orgId, hostelId, period: "2026-11", preview: true });
    assert.equal(pre.skippedCount, 1);

    const same = await generateMonthlyInvoices({ orgId, hostelId, period: "2026-12", preview: false });
    assert.equal(same.createdCount, 0);
    assert.equal(same.skippedCount, 1);

    const next = await generateMonthlyInvoices({ orgId, hostelId, period: "2027-01", preview: false });
    assert.equal(next.createdCount, 1);
  });

  it("3. scheduler never accrues late fees on invoices whose due date precedes joinedAt", async () => {
    const r = await seedResident("C", new Date("2026-12-29T00:00:00.000Z"), true);
    const badInv = await Invoice.create({
      orgId,
      hostelId,
      residentId: r._id,
      invoiceNumber: "INV-BAD-LATE",
      period: "2026-11",
      type: "monthly",
      lines: [{ label: "Old invoice", category: "rent", amountPaise: 850000 }],
      totalPaise: 850000,
      paidPaise: 0,
      lateFeePaise: 0,
      dueAt: new Date("2026-11-05T00:00:00.000Z"),
      status: "unpaid",
    });

    await runBillingScheduler(new Date("2026-12-30T10:00:00.000Z"));
    const reloaded = await Invoice.findById(badInv._id).lean();
    assert.equal(reloaded?.lateFeePaise, 0);
  });
});
