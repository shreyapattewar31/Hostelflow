import bcrypt from "bcryptjs";
import { Types } from "mongoose";
import { connectDB, disconnectDB } from "./config/db";
import {
  Plan,
  Organisation,
  User,
  Hostel,
  Room,
  Bed,
  Enquiry,
  Resident,
  Allotment,
  Invoice,
  Payment,
  Deposit,
  Expense,
  Complaint,
  Leave,
  GateLog,
  Visitor,
  Notice,
  WeeklyMenu,
  AuditLog,
} from "./models";
import { rupeesToPaise } from "./utils/billingRules";
import { generateResidentQrCode } from "./utils/helpers";

export async function seedDemoDataIfEmpty(): Promise<boolean> {
  const [existingOrgs, existingUsers] = await Promise.all([
    Organisation.countDocuments(),
    User.countDocuments(),
  ]);
  if (existingOrgs > 0 || existingUsers > 0) {
    console.log("[seed] Existing records detected — skipping demo seed to prevent duplicates.");
    return false;
  }

  console.log("[seed] Initializing demo dataset (two organisations, all roles, full modules)...");

  /* 1. SaaS Plans (Page 7) */
  const [trialPlan, starterPlan, growthPlan, businessPlan, enterprisePlan] = await Plan.insertMany([
    {
      code: "trial",
      name: "Trial",
      priceMonthlyPaise: 0,
      isCustomPricing: false,
      bedLimit: 50,
      hostelLimit: 1,
      features: ["14 days free", "50 beds · 1 hostel", "All Growth features"],
    },
    {
      code: "starter",
      name: "Starter",
      priceMonthlyPaise: rupeesToPaise(499),
      isCustomPricing: false,
      bedLimit: 50,
      hostelLimit: 1,
      features: ["Beds & rooms", "Residents", "Billing & receipts", "Complaints", "Notices"],
    },
    {
      code: "growth",
      name: "Growth",
      priceMonthlyPaise: rupeesToPaise(1499),
      isCustomPricing: false,
      bedLimit: 200,
      hostelLimit: 3,
      features: ["Everything in Starter", "Leave management", "Gate log", "Visitors", "Food menu", "All reports"],
    },
    {
      code: "business",
      name: "Business",
      priceMonthlyPaise: rupeesToPaise(3999),
      isCustomPricing: false,
      bedLimit: 750,
      hostelLimit: -1,
      features: ["Everything in Growth", "Audit log export", "API access (deferred)", "Priority support (deferred)"],
    },
    {
      code: "enterprise",
      name: "Enterprise",
      priceMonthlyPaise: 0,
      isCustomPricing: true,
      customPricingLabel: "Custom Quote",
      bedLimit: -1,
      hostelLimit: -1,
      features: ["Over 750 beds (configurable)", "Unlimited hostels", "Custom terms", "Dedicated onboarding (deferred)"],
    },
  ]);

  /* 2. Organisations (two orgs to demonstrate strict multi-tenant isolation) */
  const nextMonth = new Date();
  nextMonth.setDate(nextMonth.getDate() + 30);
  const trialEnd = new Date();
  trialEnd.setDate(trialEnd.getDate() + 14);

  const sunriseOrg = await Organisation.create({
    name: "Sunrise Stays PG",
    slug: "sunrise-stays",
    planId: growthPlan._id,
    subscriptionStatus: "active",
    renewsAt: nextMonth,
    contactPhone: "9820011223",
    contactEmail: "owner@sunrisestays.in",
    city: "Pune",
    smsCredits: 840,
    whatsappCredits: 1200,
  });

  const metroOrg = await Organisation.create({
    name: "Metro Living Hostels",
    slug: "metro-living",
    planId: trialPlan._id,
    subscriptionStatus: "trial",
    renewsAt: trialEnd,
    contactPhone: "9876500011",
    contactEmail: "admin@metroliving.in",
    city: "Bengaluru",
    smsCredits: 180,
    whatsappCredits: 220,
  });

  /* 3. Hostels */
  const puneBoys = await Hostel.create({
    orgId: sunriseOrg._id,
    name: "Sunrise Kothrud Boys PG",
    code: "SKB",
    address: "Near MIT Gate, Kothrud",
    city: "Pune",
    type: "boys",
    curfewTime: "22:30",
    mealOptOutCutoffHour: 20,
  });

  const puneGirls = await Hostel.create({
    orgId: sunriseOrg._id,
    name: "Sunrise Viman Nagar Girls PG",
    code: "SVG",
    address: "Lane 4, Viman Nagar",
    city: "Pune",
    type: "girls",
    curfewTime: "21:30",
    mealOptOutCutoffHour: 20,
  });

  const metroHostel = await Hostel.create({
    orgId: metroOrg._id,
    name: "Metro Indiranagar Co-Living",
    code: "MIC",
    address: "100 Feet Road, Indiranagar",
    city: "Bengaluru",
    type: "coed",
    curfewTime: "23:00",
  });

  /* 4. Users across all roles */
  const defaultHash = await bcrypt.hash("Demo@123", 10);

  await User.create({
    name: "Platform Super Admin",
    phone: "9999999999",
    email: "admin@webteam.in",
    passwordHash: defaultHash,
    role: "super_admin",
    hostelIds: [],
    twoFactorEnabled: true,
  });

  const owner = await User.create({
    orgId: sunriseOrg._id,
    name: "Rajesh Kulkarni",
    phone: "9820011223",
    email: "owner@sunrisestays.in",
    passwordHash: defaultHash,
    role: "owner",
    hostelIds: [puneBoys._id, puneGirls._id],
  });

  const warden = await User.create({
    orgId: sunriseOrg._id,
    name: "Suresh Patil",
    phone: "9820011224",
    email: "warden@sunrisestays.in",
    passwordHash: defaultHash,
    role: "warden",
    hostelIds: [puneBoys._id],
  });

  await User.create({
    orgId: sunriseOrg._id,
    name: "Meena Deshmukh",
    phone: "9820011225",
    email: "accounts@sunrisestays.in",
    passwordHash: defaultHash,
    role: "accountant",
    hostelIds: [puneBoys._id, puneGirls._id],
  });

  const guard = await User.create({
    orgId: sunriseOrg._id,
    name: "Ramesh Jadhav",
    phone: "9820011226",
    passwordHash: defaultHash,
    role: "guard",
    hostelIds: [puneBoys._id],
  });

  await User.create({
    orgId: metroOrg._id,
    name: "Ananya Rao",
    phone: "9876500011",
    email: "admin@metroliving.in",
    passwordHash: defaultHash,
    role: "owner",
    hostelIds: [metroHostel._id],
  });

  /* 5. Rooms & Beds for Sunrise Kothrud Boys PG (12 beds across 2 floors) */
  const roomDefs = [
    { floor: 1, number: "101", sharing: 2, rent: 9000, ac: true, amenities: ["AC", "Attached Bath", "WiFi", "Study Desk"] },
    { floor: 1, number: "102", sharing: 3, rent: 7500, ac: false, amenities: ["WiFi", "Wardrobe", "Balcony"] },
    { floor: 2, number: "201", sharing: 2, rent: 9500, ac: true, amenities: ["AC", "Attached Bath", "WiFi", "Mini Fridge"] },
    { floor: 2, number: "202", sharing: 3, rent: 7000, ac: false, amenities: ["WiFi", "Wardrobe"] },
    { floor: 3, number: "301", sharing: 2, rent: 8500, ac: false, amenities: ["WiFi", "Attached Bath", "Terrace"] },
  ];

  const createdRooms: Array<{ _id: Types.ObjectId; number: string; floor: number; baseRentPaise: number; beds: Array<{ _id: Types.ObjectId; label: string }> }> = [];
  for (const r of roomDefs) {
    const room = await Room.create({
      orgId: sunriseOrg._id,
      hostelId: puneBoys._id,
      floor: r.floor,
      number: r.number,
      sharing: r.sharing,
      baseRentPaise: rupeesToPaise(r.rent),
      hasAc: r.ac,
      amenities: r.amenities,
    });
    const labels = ["A", "B", "C", "D"].slice(0, r.sharing);
    const beds = await Bed.insertMany(
      labels.map((label) => ({
        orgId: sunriseOrg._id,
        hostelId: puneBoys._id,
        roomId: room._id,
        label,
        status: "vacant",
      }))
    );
    createdRooms.push({
      _id: room._id,
      number: room.number,
      floor: room.floor,
      baseRentPaise: room.baseRentPaise,
      beds: beds.map((b) => ({ _id: b._id, label: b.label })),
    });
  }

  // Second hostel (Viman Nagar Girls PG) - 2 rooms
  const gRoom1 = await Room.create({
    orgId: sunriseOrg._id,
    hostelId: puneGirls._id,
    floor: 1,
    number: "G101",
    sharing: 2,
    baseRentPaise: rupeesToPaise(10500),
    hasAc: true,
    amenities: ["AC", "WiFi", "Attached Bath"],
  });
  await Bed.insertMany([
    { orgId: sunriseOrg._id, hostelId: puneGirls._id, roomId: gRoom1._id, label: "A", status: "vacant" },
    { orgId: sunriseOrg._id, hostelId: puneGirls._id, roomId: gRoom1._id, label: "B", status: "vacant" },
  ]);

  // Metro hostel room (tenant isolation demo)
  const mRoom = await Room.create({
    orgId: metroOrg._id,
    hostelId: metroHostel._id,
    floor: 1,
    number: "M101",
    sharing: 2,
    baseRentPaise: rupeesToPaise(12000),
    hasAc: true,
    amenities: ["AC", "WiFi"],
  });
  await Bed.insertMany([
    { orgId: metroOrg._id, hostelId: metroHostel._id, roomId: mRoom._id, label: "A", status: "vacant" },
    { orgId: metroOrg._id, hostelId: metroHostel._id, roomId: mRoom._id, label: "B", status: "vacant" },
  ]);

  /* 6. Residents & Active Allotments */
  const residentData = [
    {
      name: "Aarav Sharma",
      phone: "9890112201",
      dob: new Date("2002-05-14"),
      guardian: { name: "Vinod Sharma", phone: "9890110001", relation: "Father" },
      roomIdx: 0,
      bedIdx: 0,
      status: "active" as const,
      occupation: "Software Engineer",
      organization: "Infosys",
      paidCurrent: true,
    },
    {
      name: "Rohan Verma",
      phone: "9890112202",
      dob: new Date("2003-08-22"),
      guardian: { name: "Sanjay Verma", phone: "9890110002", relation: "Father" },
      roomIdx: 0,
      bedIdx: 1,
      status: "on_notice" as const,
      occupation: "MBA Student",
      organization: "MIT-WPU",
      paidCurrent: false,
      noticeDaysAgo: 20,
    },
    {
      name: "Siddharth Joshi",
      phone: "9890112203",
      dob: new Date("2009-02-10"), // Minor (<18) with recorded guardian consent (RES-4)
      guardian: { name: "Prakash Joshi", phone: "9890110003", relation: "Father" },
      roomIdx: 1,
      bedIdx: 0,
      status: "active" as const,
      occupation: "Junior College",
      organization: "Fergusson College",
      paidCurrent: true,
      minor: true,
    },
    {
      name: "Karan Nair",
      phone: "9890112204",
      dob: new Date("2001-11-04"),
      guardian: { name: "Suresh Nair", phone: "9890110004", relation: "Father" },
      roomIdx: 1,
      bedIdx: 1,
      status: "active" as const,
      occupation: "Product Analyst",
      organization: "TCS",
      paidCurrent: false,
      partialPaid: rupeesToPaise(4000),
    },
    {
      name: "Vikramaditya Rao",
      phone: "9890112205",
      dob: new Date("2000-03-18"),
      guardian: { name: "Madhav Rao", phone: "9890110005", relation: "Father" },
      roomIdx: 2,
      bedIdx: 0,
      status: "active" as const,
      occupation: "Designer",
      organization: "Persistent",
      paidCurrent: true,
    },
    {
      name: "Pranav Kulkarni",
      phone: "9890112206",
      dob: new Date("2004-07-01"),
      guardian: { name: "Anil Kulkarni", phone: "9890110006", relation: "Father" },
      roomIdx: 3,
      bedIdx: 0,
      status: "active" as const,
      occupation: "B.Tech Student",
      organization: "COEP",
      paidCurrent: false,
    },
  ];

  const currentPeriod = `${new Date().getFullYear()}-${String(new Date().getMonth() + 1).padStart(2, "0")}`;
  const dueAt = new Date(new Date().getFullYear(), new Date().getMonth(), 5);
  const residentsCreated = [];

  for (let i = 0; i < residentData.length; i++) {
    const rd = residentData[i];
    const room = createdRooms[rd.roomIdx];
    const bed = room.beds[rd.bedIdx];
    const joinedAt = new Date(new Date().getFullYear(), new Date().getMonth() - 3, 1);

    const resident = await Resident.create({
      orgId: sunriseOrg._id,
      hostelId: puneBoys._id,
      name: rd.name,
      phone: rd.phone,
      dob: rd.dob,
      gender: "male",
      occupation: rd.occupation,
      organization: rd.organization,
      guardian: rd.guardian,
      emergencyContact: { name: rd.guardian.name, phone: rd.guardian.phone },
      kycFiles: [
        {
          type: "aadhaar_masked",
          maskedNumber: `XXXX-XXXX-${4100 + i}`,
          fileRef: `s3://kyc/${puneBoys.code}/${rd.phone}-aadhaar.pdf`,
          uploadedAt: joinedAt,
          verified: true,
        },
      ],
      consent: {
        privacyNoticeAccepted: true,
        privacyAcceptedAt: joinedAt,
        guardianConsentRecorded: true,
        guardianConsentAt: joinedAt,
        guardianConsentBy: rd.guardian.name,
        guardianConsentNote: rd.minor ? "Signed consent uploaded at check-in" : "Standard emergency contact",
      },
      foodIncluded: true,
      expectedStayDays: 180,
      qrCode: generateResidentQrCode("SKB"),
      status: rd.status,
      currentBedId: bed._id,
      currentRoomId: room._id,
      joinedAt,
      noticeGivenAt: rd.noticeDaysAgo
        ? new Date(Date.now() - rd.noticeDaysAgo * 86400000)
        : undefined,
      intendedMoveOutAt: rd.noticeDaysAgo
        ? new Date(Date.now() + 10 * 86400000)
        : undefined,
    });
    residentsCreated.push(resident);

    // Bed status
    await Bed.findByIdAndUpdate(bed._id, {
      status: rd.status === "on_notice" ? "on_notice" : "occupied",
      currentResidentId: resident._id,
    });

    // Active Allotment (unique bedId while active)
    await Allotment.create({
      orgId: sunriseOrg._id,
      hostelId: puneBoys._id,
      residentId: resident._id,
      bedId: bed._id,
      roomId: room._id,
      rentPaise: room.baseRentPaise,
      from: joinedAt,
      status: "active",
    });

    // Security Deposit (2 months rent, held as liability separate from income)
    await Deposit.create({
      orgId: sunriseOrg._id,
      hostelId: puneBoys._id,
      residentId: resident._id,
      heldPaise: room.baseRentPaise * 2,
      deductions: [],
      refundedPaise: 0,
      status: "held",
    });

    // Monthly Invoice
    const totalPaise = room.baseRentPaise;
    const paidPaise = rd.paidCurrent ? totalPaise : rd.partialPaid || 0;
    const status = paidPaise >= totalPaise ? "paid" : paidPaise > 0 ? "partial" : "unpaid";

    const inv = await Invoice.create({
      orgId: sunriseOrg._id,
      hostelId: puneBoys._id,
      residentId: resident._id,
      invoiceNumber: `INV-${currentPeriod.replace("-", "")}-${1001 + i}`,
      period: currentPeriod,
      type: "monthly",
      lines: [
        { label: `Monthly Rent & Food (${currentPeriod})`, category: "rent", amountPaise: totalPaise },
      ],
      totalPaise,
      paidPaise,
      lateFeePaise: status === "unpaid" ? rupeesToPaise(250) : 0,
      dueAt,
      status,
    });

    if (paidPaise > 0) {
      await Payment.create({
        orgId: sunriseOrg._id,
        hostelId: puneBoys._id,
        residentId: resident._id,
        receiptNumber: `RCP-${currentPeriod.replace("-", "")}-${2001 + i}`,
        amountPaise: paidPaise,
        mode: i % 2 === 0 ? "upi" : "bank_transfer",
        gatewayId: `pay_seed_${i + 1}`,
        reference: `UTR2026${1000 + i}`,
        allocations: [{ invoiceId: inv._id, appliedPaise: paidPaise }],
        status: "captured",
        recordedBy: owner._id,
        paidAt: new Date(new Date().getFullYear(), new Date().getMonth(), 3 + (i % 2)),
      });
    }
  }

  // Create resident login user linked to Aarav Sharma
  await User.create({
    orgId: sunriseOrg._id,
    name: "Aarav Sharma",
    phone: "9890112201",
    passwordHash: defaultHash,
    role: "resident",
    hostelIds: [puneBoys._id],
    residentId: residentsCreated[0]._id,
  });

  // Mark one bed as reserved & one as maintenance so all 5 bed statuses appear on the map!
  await Bed.findByIdAndUpdate(createdRooms[2].beds[1]._id, {
    status: "reserved",
    reservedForName: "Nikhil Pawar",
    reservedUntil: new Date(Date.now() + 3 * 86400000),
  });
  await Bed.findByIdAndUpdate(createdRooms[4].beds[1]._id, {
    status: "maintenance",
  });

  /* 7. Enquiries & Waitlist */
  await Enquiry.insertMany([
    {
      orgId: sunriseOrg._id,
      hostelId: puneBoys._id,
      name: "Nikhil Pawar",
      phone: "9811223344",
      source: "shareable_form",
      preferredSharing: 2,
      budgetPaise: rupeesToPaise(9500),
      followUpAt: new Date(Date.now() + 86400000),
      status: "booked",
      bookingAmountPaise: rupeesToPaise(2000),
      reservedBedId: createdRooms[2].beds[1]._id,
      holdExpiresAt: new Date(Date.now() + 3 * 86400000),
      notes: "Paid ₹2,000 booking token via UPI",
    },
    {
      orgId: sunriseOrg._id,
      hostelId: puneBoys._id,
      name: "Aditya Gokhale",
      phone: "9811223355",
      source: "walk_in",
      preferredSharing: 2,
      budgetPaise: rupeesToPaise(9000),
      followUpAt: new Date(Date.now() + 2 * 86400000),
      status: "waitlisted",
      notes: "Interested when Room 101 bed B vacates",
    },
    {
      orgId: sunriseOrg._id,
      hostelId: puneBoys._id,
      name: "Omkar Shinde",
      phone: "9811223366",
      source: "whatsapp",
      preferredSharing: 3,
      budgetPaise: rupeesToPaise(7500),
      followUpAt: new Date(Date.now() + 86400000),
      status: "new",
    },
  ]);

  /* 8. Expenses */
  await Expense.insertMany([
    {
      orgId: sunriseOrg._id,
      hostelId: puneBoys._id,
      category: "electricity",
      description: "MSEDCL Electricity Bill — Common & Rooms",
      amountPaise: rupeesToPaise(18400),
      date: new Date(new Date().getFullYear(), new Date().getMonth(), 2),
      status: "recorded",
      recordedBy: owner._id,
    },
    {
      orgId: sunriseOrg._id,
      hostelId: puneBoys._id,
      category: "food",
      description: "Mess Groceries & Vegetables (Week 1-2)",
      amountPaise: rupeesToPaise(24500),
      date: new Date(new Date().getFullYear(), new Date().getMonth(), 4),
      status: "recorded",
      recordedBy: warden._id,
    },
    {
      orgId: sunriseOrg._id,
      hostelId: puneBoys._id,
      category: "internet",
      description: "Act Fibernet 300 Mbps Annual/Monthly Plan",
      amountPaise: rupeesToPaise(3200),
      date: new Date(new Date().getFullYear(), new Date().getMonth(), 5),
      status: "recorded",
      recordedBy: owner._id,
    },
  ]);

  /* 9. Complaints */
  await Complaint.insertMany([
    {
      orgId: sunriseOrg._id,
      hostelId: puneBoys._id,
      residentId: residentsCreated[0]._id,
      roomNumber: "101",
      category: "wifi",
      title: "WiFi drops frequently in Room 101",
      description: "Signal weakens after 9 PM near the study desk.",
      status: "in_progress",
      priority: "high",
      dueAt: new Date(Date.now() + 12 * 3600000),
      escalatedToOwner: false,
      history: [
        { status: "open", note: "Complaint raised by resident", byName: "Aarav Sharma", at: new Date(Date.now() - 8 * 3600000) },
        { status: "in_progress", note: "ISP technician scheduled for today evening", byName: "Suresh Patil", at: new Date(Date.now() - 3 * 3600000) },
      ],
    },
    {
      orgId: sunriseOrg._id,
      hostelId: puneBoys._id,
      residentId: residentsCreated[3]._id,
      roomNumber: "102",
      category: "plumbing",
      title: "Leaking tap in washroom",
      description: "Continuous drip since yesterday morning.",
      status: "open",
      priority: "medium",
      dueAt: new Date(Date.now() - 4 * 3600000), // overdue -> escalated
      escalatedToOwner: true,
      history: [
        { status: "open", note: "Complaint raised by resident", byName: "Karan Nair", at: new Date(Date.now() - 28 * 3600000) },
      ],
    },
  ]);

  /* 10. Leaves */
  await Leave.insertMany([
    {
      orgId: sunriseOrg._id,
      hostelId: puneBoys._id,
      residentId: residentsCreated[2]._id,
      from: new Date(Date.now() + 2 * 86400000),
      to: new Date(Date.now() + 5 * 86400000),
      reason: "Visiting home for family function",
      destination: "Satara",
      status: "pending",
      guardianNotified: false,
    },
    {
      orgId: sunriseOrg._id,
      hostelId: puneBoys._id,
      residentId: residentsCreated[4]._id,
      from: new Date(Date.now() - 1 * 86400000),
      to: new Date(Date.now() + 2 * 86400000),
      reason: "Weekend trip home",
      destination: "Nagpur",
      status: "approved",
      approvedBy: warden._id,
      guardianNotified: true,
      guardianNotifiedAt: new Date(Date.now() - 2 * 86400000),
    },
  ]);

  /* 11. Gate Logs & Visitors */
  await GateLog.insertMany([
    {
      orgId: sunriseOrg._id,
      hostelId: puneBoys._id,
      residentId: residentsCreated[0]._id,
      direction: "exit",
      at: new Date(Date.now() - 6 * 3600000),
      guardId: guard._id,
      clientId: "seed-gate-1",
      method: "qr",
      isLateReturn: false,
    },
    {
      orgId: sunriseOrg._id,
      hostelId: puneBoys._id,
      residentId: residentsCreated[0]._id,
      direction: "entry",
      at: new Date(Date.now() - 2 * 3600000),
      guardId: guard._id,
      clientId: "seed-gate-2",
      method: "qr",
      isLateReturn: false,
    },
    {
      orgId: sunriseOrg._id,
      hostelId: puneBoys._id,
      residentId: residentsCreated[5]._id,
      direction: "exit",
      at: new Date(Date.now() - 5 * 3600000),
      guardId: guard._id,
      clientId: "seed-gate-3",
      method: "search",
      isLateReturn: false,
    },
  ]);

  await Visitor.create({
    orgId: sunriseOrg._id,
    hostelId: puneBoys._id,
    residentId: residentsCreated[0]._id,
    name: "Devendra Joshi",
    phone: "9822334455",
    purpose: "Document drop-off",
    inAt: new Date(Date.now() - 90 * 60000),
    guardId: guard._id,
  });

  /* 12. Notices */
  await Notice.insertMany([
    {
      orgId: sunriseOrg._id,
      hostelId: puneBoys._id,
      title: "Water tank cleaning — Sunday 10 AM to 1 PM",
      body: "Overhead water tank cleaning is scheduled this Sunday. Please store water in advance.",
      audienceType: "hostel",
      pinned: true,
      readBy: [{ residentId: residentsCreated[0]._id, name: "Aarav Sharma", at: new Date() }],
      postedBy: warden._id,
    },
    {
      orgId: sunriseOrg._id,
      hostelId: puneBoys._id,
      title: "Floor 1 corridor WiFi upgrade",
      body: "A new dual-band router is being installed on Floor 1 tomorrow at 4 PM.",
      audienceType: "floor",
      audienceValue: "1",
      pinned: false,
      readBy: [],
      postedBy: owner._id,
    },
  ]);

  /* 13. Weekly Menu */
  const today = new Date();
  const monday = new Date(today);
  const diff = today.getDay() === 0 ? -6 : 1 - today.getDay();
  monday.setDate(today.getDate() + diff);
  const weekStart = monday.toISOString().slice(0, 10);

  await WeeklyMenu.create({
    orgId: sunriseOrg._id,
    hostelId: puneBoys._id,
    weekStart,
    days: [
      { day: "Mon", breakfast: "Poha & Chai", lunch: "Dal Tadka, Jeera Rice, Roti, Bhindi", dinner: "Paneer Butter Masala, Roti, Salad" },
      { day: "Tue", breakfast: "Idli Sambar", lunch: "Rajma Chawal, Roti, Curd", dinner: "Veg Pulao, Raita, Papad" },
      { day: "Wed", breakfast: "Upma & Chutney", lunch: "Chole, Roti, Rice, Onion", dinner: "Dal Makhani, Paratha, Sweet" },
      { day: "Thu", breakfast: "Aloo Paratha", lunch: "Kadhi Pakora, Rice, Roti", dinner: "Mix Veg, Dal Fry, Roti" },
      { day: "Fri", breakfast: "Dosa & Sambar", lunch: "Aloo Gobhi, Dal, Rice, Roti", dinner: "Veg Biryani, Raita" },
      { day: "Sat", breakfast: "Misal Pav", lunch: "Pav Bhaji, Pulao", dinner: "Palak Paneer, Roti, Rice" },
      { day: "Sun", breakfast: "Bread Butter & Omelette/Poha", lunch: "Special Thali (Paneer, Puri, Kheer)", dinner: "Light Khichdi, Kadhi" },
    ],
  });

  await AuditLog.create({
    orgId: sunriseOrg._id,
    userId: owner._id,
    userName: owner.name,
    action: "SEED_INITIALIZED",
    entity: "organisation",
    entityId: sunriseOrg._id.toString(),
    after: { hostels: 2, rooms: 6, beds: 14, residents: 6 },
  });

  console.log("[seed] Done! Demo credentials (OTP: 123456 or Password: Demo@123):");
  console.log("  Super Admin : 9999999999");
  console.log("  Owner       : 9820011223 (Sunrise Stays PG)");
  console.log("  Warden      : 9820011224 (Sunrise Kothrud Boys PG)");
  console.log("  Accountant  : 9820011225 (Sunrise Stays PG)");
  console.log("  Guard       : 9820011226 (Sunrise Kothrud Boys PG)");
  console.log("  Resident    : 9890112201 (Aarav Sharma)");
  console.log("  Other Org   : 9876500011 (Metro Living Hostels - isolated tenant)");
  return true;
}

async function seed() {
  await connectDB();
  console.log("[seed] Clearing existing collections...");
  await Promise.all([
    Plan.deleteMany({}),
    Organisation.deleteMany({}),
    User.deleteMany({}),
    Hostel.deleteMany({}),
    Room.deleteMany({}),
    Bed.deleteMany({}),
    Enquiry.deleteMany({}),
    Resident.deleteMany({}),
    Allotment.deleteMany({}),
    Invoice.deleteMany({}),
    Payment.deleteMany({}),
    Deposit.deleteMany({}),
    Expense.deleteMany({}),
    Complaint.deleteMany({}),
    Leave.deleteMany({}),
    GateLog.deleteMany({}),
    Visitor.deleteMany({}),
    Notice.deleteMany({}),
    WeeklyMenu.deleteMany({}),
    AuditLog.collection.deleteMany({}),
  ]);
  await seedDemoDataIfEmpty();
  await disconnectDB();
}

const isCliRun =
  typeof process !== "undefined" &&
  Array.isArray(process.argv) &&
  /seed\.(ts|js)$/.test(process.argv[1] || "");

if (isCliRun) {
  seed().catch((err) => {
    console.error("[seed] Error:", err);
    process.exit(1);
  });
}
