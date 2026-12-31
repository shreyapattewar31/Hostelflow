import { describe, it, before, after } from "node:test";
import assert from "node:assert";
import { Types } from "mongoose";
import {
  Hostel,
  Invoice,
  Resident,
  Organisation,
  User,
  Payment,
  Deposit,
} from "../src/models";
import { env } from "../src/config/env";
import { signToken } from "../src/middleware/auth";
import { generateDocNumber } from "../src/utils/helpers";

const API_BASE = process.env.TEST_API_URL || "http://localhost:3002/api";

let orgId: Types.ObjectId;
let hostelId: Types.ObjectId;
let residentId: Types.ObjectId;
let ownerId: Types.ObjectId;
let accountantId: Types.ObjectId;
let token: string;
let accountantToken: string;

async function fetchApi<T = unknown>(
  path: string,
  options: RequestInit = {},
  authToken?: string
): Promise<T> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...(options.headers as Record<string, string>),
  };
  if (authToken) headers.Authorization = `Bearer ${authToken}`;

  const res = await fetch(`${API_BASE}${path}`, {
    ...options,
    headers,
  });

  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error(`API error (${res.status}): ${JSON.stringify(data)}`);
  }

  return res.json() as Promise<T>;
}

describe("BIL-8: Billing Search with Filters", () => {
  before(async () => {
    // Create organisation
    const org = await Organisation.create({
      name: "Billing Search Test Org",
      slug: `test-billing-${Date.now()}`,
      planId: new Types.ObjectId(),
      subscriptionStatus: "active",
      renewsAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
      contactPhone: "9999999999",
    });
    orgId = org._id;

    // Create hostel
    const hostel = await Hostel.create({
      orgId,
      name: "Test Hostel",
      code: "TH001",
      address: "123 Main St",
      city: "Test City",
      type: "boys",
      totalBeds: 20,
      billingSettings: {
        invoiceDay: 1,
        dueDay: 5,
        lateFeePerDayPaise: 1000,
        lateFeeCapPaise: 50000,
      },
    });
    hostelId = hostel._id;

    // Create resident
    const resident = await Resident.create({
      orgId,
      hostelId,
      name: "John Doe",
      phone: "9876543210",
      email: "john@example.com",
      status: "active",
    });
    residentId = resident._id;

    // Create owner user
    const owner = await User.create({
      orgId,
      name: "Owner",
      phone: "9000000001",
      role: "owner",
      hostelIds: [hostelId],
      active: true,
    });
    ownerId = owner._id;
    token = signToken({
      userId: owner._id.toString(),
      orgId: org._id.toString(),
      role: "owner",
      name: owner.name,
      phone: owner.phone,
      hostelIds: [hostelId.toString()],
    });

    // Create accountant user
    const accountant = await User.create({
      orgId,
      name: "Accountant",
      phone: "9000000002",
      role: "accountant",
      hostelIds: [hostelId],
      active: true,
    });
    accountantId = accountant._id;
    accountantToken = signToken({
      userId: accountant._id.toString(),
      orgId: org._id.toString(),
      role: "accountant",
      name: accountant.name,
      phone: accountant.phone,
      hostelIds: [hostelId.toString()],
    });

    // Create invoices
    const dueAt = new Date();
    dueAt.setDate(5);

    for (let i = 1; i <= 3; i++) {
      const period = `2024-${String(i).padStart(2, "0")}`;
      await Invoice.create({
        orgId,
        hostelId,
        residentId,
        invoiceNumber: generateDocNumber("INV", dueAt),
        period,
        type: "monthly",
        lines: [{ label: "Rent", category: "rent", amountPaise: 50000 }],
        totalPaise: 50000,
        paidPaise: i === 1 ? 50000 : 0,
        lateFeePaise: i === 3 ? 5000 : 0,
        dueAt,
        status: i === 1 ? "paid" : i === 3 ? "partial" : "unpaid",
      });
    }
  });

  it("should search invoices by resident name", async () => {
    const data = await fetchApi<{ invoices: Invoice[] }>(
      `/billing/invoices/search?search=john`,
      {},
      token
    );
    assert.ok(data.invoices.length > 0, "Should find invoices");
    assert.ok(
      data.invoices.every((inv) => {
        const res = inv.residentId as unknown as { name: string };
        return res.name.toLowerCase().includes("john");
      }),
      "All invoices should match search term"
    );
  });

  it("should filter invoices by status", async () => {
    const data = await fetchApi<{ invoices: Invoice[] }>(
      `/billing/invoices/search?status=paid`,
      {},
      token
    );
    assert.ok(
      data.invoices.every((inv) => inv.status === "paid"),
      "All invoices should be paid"
    );
  });

  it("should compute financial summary", async () => {
    const data = await fetchApi<{
      invoices: Invoice[];
      summary: { totalBilled: number; totalPaid: number; lateFeesTotal: number; outstandingBalance: number };
      counts: { total: number; paid: number; unpaid: number; partial: number; overdue: number };
    }>(`/billing/invoices/search`, {}, token);

    assert.ok(data.summary.totalBilled > 0, "Total billed should be positive");
    assert.ok(data.summary.totalPaid > 0, "Total paid should be positive");
    assert.ok(data.summary.lateFeesTotal >= 0, "Late fees should be non-negative");
    assert.ok(data.counts.total === 3, "Should count 3 invoices");
    assert.ok(data.counts.paid === 1, "Should count 1 paid invoice");
    assert.ok(data.counts.unpaid === 1, "Should count 1 unpaid invoice");
  });

  it("should restrict access to non-owner/accountant roles", async () => {
    const resident = await User.create({
      orgId,
      residentId,
      name: "Resident",
      phone: "9000000003",
      role: "resident",
      active: true,
    });

    const residentToken = signToken({
      userId: resident._id.toString(),
      orgId: orgId.toString(),
      role: "resident",
      name: resident.name,
      phone: resident.phone,
      hostelIds: [],
      residentId: residentId.toString(),
    });

    try {
      await fetchApi(`/billing/invoices/search`, {}, residentToken);
      assert.fail("Resident should not access search endpoint");
    } catch (err) {
      assert.ok(
        (err as Error).message.includes("403"),
        "Should return 403 Forbidden"
      );
    }
  });

  after(async () => {
    // Cleanup
    await Invoice.deleteMany({ residentId });
    await Resident.deleteMany({ _id: residentId });
    await User.deleteMany({ _id: { $in: [ownerId, accountantId] } });
    await Hostel.deleteMany({ _id: hostelId });
    await Organisation.deleteMany({ _id: orgId });
  });
});

describe("BIL-9: Billing History", () => {
  before(async () => {
    // Create organisation
    const org = await Organisation.create({
      name: "Billing History Test Org",
      slug: `test-history-${Date.now()}`,
      planId: new Types.ObjectId(),
      subscriptionStatus: "active",
      renewsAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
      contactPhone: "9999999999",
    });
    orgId = org._id;

    // Create hostel
    const hostel = await Hostel.create({
      orgId,
      name: "Test Hostel",
      code: "TH002",
      address: "456 Main St",
      city: "Test City",
      type: "boys",
      totalBeds: 20,
      billingSettings: {
        invoiceDay: 1,
        dueDay: 5,
        lateFeePerDayPaise: 1000,
        lateFeeCapPaise: 50000,
      },
    });
    hostelId = hostel._id;

    // Create resident
    const resident = await Resident.create({
      orgId,
      hostelId,
      name: "Jane Doe",
      phone: "9876543211",
      email: "jane@example.com",
      status: "active",
    });
    residentId = resident._id;

    // Create owner
    const owner = await User.create({
      orgId,
      name: "Owner2",
      phone: "9000000011",
      role: "owner",
      hostelIds: [hostelId],
      active: true,
    });
    ownerId = owner._id;
    token = signToken({
      userId: owner._id.toString(),
      orgId: org._id.toString(),
      role: "owner",
      name: owner.name,
      phone: owner.phone,
      hostelIds: [hostelId.toString()],
    });

    // Create invoice & payment
    const dueAt = new Date();
    dueAt.setDate(5);

    const invoice = await Invoice.create({
      orgId,
      hostelId,
      residentId,
      invoiceNumber: generateDocNumber("INV", dueAt),
      period: "2024-01",
      type: "monthly",
      lines: [{ label: "Rent", category: "rent", amountPaise: 50000 }],
      totalPaise: 50000,
      paidPaise: 25000,
      lateFeePaise: 2000,
      dueAt,
      status: "partial",
    });

    // Create payment
    await Payment.create({
      orgId,
      hostelId,
      residentId,
      receiptNumber: generateDocNumber("RCP"),
      amountPaise: 25000,
      mode: "upi",
      reference: "UPI123456",
      allocations: [{ invoiceId: invoice._id, appliedPaise: 25000 }],
      status: "captured",
      paidAt: new Date(),
    });

    // Create deposit
    await Deposit.create({
      orgId,
      hostelId,
      residentId,
      heldPaise: 50000,
      status: "held",
    });
  });

  it("should fetch complete billing history", async () => {
    const data = await fetchApi<{
      resident: Resident;
      invoices: Invoice[];
      payments: Payment[];
      deposits: Deposit;
      lateFeesAndWaivers: Array<{ invoiceNumber: string; lateFees: number }>;
    }>(`/billing/resident/${residentId}/history`, {}, token);

    assert.ok(data.resident, "Should return resident info");
    assert.ok(data.invoices.length > 0, "Should return invoices");
    assert.ok(data.payments.length > 0, "Should return payments");
    assert.ok(data.deposits, "Should return deposits");
  });

  it("should handle non-existent resident", async () => {
    const fakeId = new Types.ObjectId();
    try {
      await fetchApi(
        `/billing/resident/${fakeId}/history`,
        {},
        token
      );
      assert.fail("Should not find non-existent resident");
    } catch (err) {
      assert.ok(
        (err as Error).message.includes("404"),
        "Should return 404"
      );
    }
  });

  after(async () => {
    // Cleanup
    await Invoice.deleteMany({ residentId });
    await Payment.deleteMany({ residentId });
    await Deposit.deleteMany({ residentId });
    await Resident.deleteMany({ _id: residentId });
    await User.deleteMany({ _id: ownerId });
    await Hostel.deleteMany({ _id: hostelId });
    await Organisation.deleteMany({ _id: orgId });
  });
});

describe("BIL-10 & BIL-11: Exports", () => {
  before(async () => {
    // Create organisation
    const org = await Organisation.create({
      name: "Billing Export Test Org",
      slug: `test-export-${Date.now()}`,
      planId: new Types.ObjectId(),
      subscriptionStatus: "active",
      renewsAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
      contactPhone: "9999999999",
    });
    orgId = org._id;

    // Create hostel
    const hostel = await Hostel.create({
      orgId,
      name: "Test Hostel",
      code: "TH003",
      address: "789 Main St",
      city: "Test City",
      type: "boys",
      totalBeds: 20,
      billingSettings: {
        invoiceDay: 1,
        dueDay: 5,
        lateFeePerDayPaise: 1000,
        lateFeeCapPaise: 50000,
      },
    });
    hostelId = hostel._id;

    // Create resident
    const resident = await Resident.create({
      orgId,
      hostelId,
      name: "Export Test",
      phone: "9876543212",
      email: "export@example.com",
      status: "active",
    });
    residentId = resident._id;

    // Create owner
    const owner = await User.create({
      orgId,
      name: "Owner3",
      phone: "9000000012",
      role: "owner",
      hostelIds: [hostelId],
      active: true,
    });
    ownerId = owner._id;
    token = signToken({
      userId: owner._id.toString(),
      orgId: org._id.toString(),
      role: "owner",
      name: owner.name,
      phone: owner.phone,
      hostelIds: [hostelId.toString()],
    });

    // Create invoices
    const dueAt = new Date();
    dueAt.setDate(5);

    for (let i = 1; i <= 2; i++) {
      await Invoice.create({
        orgId,
        hostelId,
        residentId,
        invoiceNumber: generateDocNumber("INV", dueAt),
        period: `2024-${String(i).padStart(2, "0")}`,
        type: "monthly",
        lines: [{ label: "Rent", category: "rent", amountPaise: 50000 }],
        totalPaise: 50000,
        paidPaise: 0,
        dueAt,
        status: "unpaid",
      });
    }
  });

  it("should export CSV", async () => {
    const response = await fetch(`${API_BASE}/billing/export-csv`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ hostelId }),
    });

    assert.ok(response.ok, "CSV export should succeed");
    const csv = await response.text();
    assert.ok(csv.includes("Resident Name"), "CSV should contain headers");
    assert.ok(csv.includes("Export Test"), "CSV should contain resident data");
  });

  it("should export HTML/PDF", async () => {
    const response = await fetch(`${API_BASE}/billing/export-pdf`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ hostelId }),
    });

    assert.ok(response.ok, "PDF export should succeed");
    const html = await response.text();
    assert.ok(html.includes("<!DOCTYPE html>"), "Response should be HTML");
    assert.ok(html.includes("Invoices Summary"), "HTML should contain invoice section");
  });

  after(async () => {
    // Cleanup
    await Invoice.deleteMany({ residentId });
    await Resident.deleteMany({ _id: residentId });
    await User.deleteMany({ _id: ownerId });
    await Hostel.deleteMany({ _id: hostelId });
    await Organisation.deleteMany({ _id: orgId });
  });
});
