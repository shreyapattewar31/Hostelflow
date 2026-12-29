/**
 * Pure billing rules engine matching the Hostel Management Software project document (Pages 6-7).
 * All money values are stored and computed in PAISE (1 INR = 100 paise) as integers.
 * Rounding happens to the nearest rupee (nearest 100 paise) on the invoice total only.
 */

export const DEFAULT_BILLING_SETTINGS = {
  invoiceDay: 1,
  dueDay: 5,
  lateFeePerDayPaise: 5000, // ₹50 / day
  lateFeeCapPaise: 50000, // ₹500 / month
  securityDepositMonths: 2,
  noticePeriodDays: 30,
  gstExemptThresholdMonthlyPaise: 2000000, // ₹20,000 / month
  gstMinContinuousDays: 90,
  gstRatePercent: 5,
  curfewTime: "22:30",
  mealOptOutCutoffHour: 20, // 8 PM previous day
  waiverLimitPaise: 100000, // ₹1,000 (above this only Owner can waive)
};

export type BillingSettings = typeof DEFAULT_BILLING_SETTINGS;

/** Convert rupees to integer paise */
export function rupeesToPaise(rupees: number): number {
  return Math.round(rupees * 100);
}

/** Round paise amount to the nearest whole rupee (multiple of 100 paise) */
export function roundToNearestRupeePaise(paise: number): number {
  return Math.round(paise / 100) * 100;
}

/** Format integer paise into Indian Rupee string */
export function formatINR(paise: number): string {
  const rupees = Math.round(paise) / 100;
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: rupees % 1 === 0 ? 0 : 2,
  }).format(rupees);
}

/**
 * Number of days in a given month (1-indexed month: 1 = Jan ... 12 = Dec).
 */
export function getDaysInMonth(year: number, month1Based: number): number {
  return new Date(year, month1Based, 0).getDate();
}

/**
 * Part-month rent at joining (Page 6):
 * monthly rent ÷ days in that month × days stayed, counting the joining day.
 * Example from PDF: joining on 12 January at ₹9,000/month => 20 of 31 days => ₹5,806.
 * Returns rounded nearest-rupee amount in paise.
 */
export function calculateJoiningRentPaise(
  monthlyRentPaise: number,
  joiningDate: Date
): { amountPaise: number; daysStayed: number; daysInMonth: number } {
  const year = joiningDate.getFullYear();
  const month1Based = joiningDate.getMonth() + 1;
  const dayOfMonth = joiningDate.getDate();
  const daysInMonth = getDaysInMonth(year, month1Based);
  const daysStayed = daysInMonth - dayOfMonth + 1; // inclusive of joining day
  const exactPaise = (monthlyRentPaise * daysStayed) / daysInMonth;
  const amountPaise = roundToNearestRupeePaise(exactPaise);
  return { amountPaise, daysStayed, daysInMonth };
}

/**
 * Pro-rata rent for bed transfer (BED-4) or mid-month move-out.
 */
export function calculateProRataPaise(
  monthlyRentPaise: number,
  daysStayed: number,
  daysInMonth: number
): number {
  if (daysStayed <= 0 || daysInMonth <= 0) return 0;
  return Math.round((monthlyRentPaise * daysStayed) / daysInMonth);
}

/**
 * Late fee rule (Page 6):
 * Default ₹50/day after due date, capped at ₹500/month.
 */
export function calculateLateFeePaise(
  dueDate: Date,
  asOfDate: Date,
  settings: Pick<BillingSettings, "lateFeePerDayPaise" | "lateFeeCapPaise"> = DEFAULT_BILLING_SETTINGS
): { daysLate: number; feePaise: number } {
  const dueStart = new Date(dueDate.getFullYear(), dueDate.getMonth(), dueDate.getDate()).getTime();
  const asOfStart = new Date(asOfDate.getFullYear(), asOfDate.getMonth(), asOfDate.getDate()).getTime();
  const diffDays = Math.floor((asOfStart - dueStart) / (1000 * 60 * 60 * 24));
  if (diffDays <= 0) return { daysLate: 0, feePaise: 0 };
  const raw = diffDays * settings.lateFeePerDayPaise;
  return {
    daysLate: diffDays,
    feePaise: Math.min(raw, settings.lateFeeCapPaise),
  };
}

/**
 * Split a room's electricity charge between residents by days stayed (BIL-2).
 */
export function splitElectricityByDays(
  totalAmountPaise: number,
  residents: Array<{ residentId: string; daysStayed: number }>
): Array<{ residentId: string; daysStayed: number; amountPaise: number }> {
  const totalDays = residents.reduce((sum, r) => sum + Math.max(0, r.daysStayed), 0);
  if (totalDays === 0 || residents.length === 0) return [];

  let allocated = 0;
  return residents.map((r, idx) => {
    if (idx === residents.length - 1) {
      return {
        residentId: r.residentId,
        daysStayed: r.daysStayed,
        amountPaise: Math.max(0, totalAmountPaise - allocated),
      };
    }
    const share = Math.round((totalAmountPaise * Math.max(0, r.daysStayed)) / totalDays);
    allocated += share;
    return {
      residentId: r.residentId,
      daysStayed: r.daysStayed,
      amountPaise: share,
    };
  });
}

/**
 * Notice period shortfall & move-out settlement (Page 6):
 * Each missing day is charged at monthly rent ÷ 30.
 * Example from PDF:
 *   Deposit held: ₹18,000 (2 months × ₹9,000)
 *   Unpaid electricity: -₹640
 *   Damage found: -₹1,200
 *   Notice shortfall (10 days at ₹300): -₹3,000
 *   Refund to resident: ₹13,160
 */
export function calculateMoveOutSettlement(input: {
  depositHeldPaise: number;
  monthlyRentPaise: number;
  noticeGivenDays: number;
  noticePeriodDays?: number;
  unpaidInvoicesPaise?: number;
  unpaidElectricityPaise?: number;
  damagePaise?: number;
  otherDeductionsPaise?: number;
}): {
  depositHeldPaise: number;
  noticeShortfallDays: number;
  noticeShortfallPaise: number;
  perDayNoticeRatePaise: number;
  unpaidInvoicesPaise: number;
  unpaidElectricityPaise: number;
  damagePaise: number;
  otherDeductionsPaise: number;
  totalDeductionsPaise: number;
  refundPaise: number;
  amountDueFromResidentPaise: number;
} {
  const requiredDays = input.noticePeriodDays ?? DEFAULT_BILLING_SETTINGS.noticePeriodDays;
  const noticeShortfallDays = Math.max(0, requiredDays - Math.max(0, input.noticeGivenDays));
  const perDayNoticeRatePaise = Math.round(input.monthlyRentPaise / 30);
  const noticeShortfallPaise = noticeShortfallDays * perDayNoticeRatePaise;

  const unpaidInvoicesPaise = Math.max(0, Math.round(input.unpaidInvoicesPaise ?? 0));
  const unpaidElectricityPaise = Math.max(0, Math.round(input.unpaidElectricityPaise ?? 0));
  const damagePaise = Math.max(0, Math.round(input.damagePaise ?? 0));
  const otherDeductionsPaise = Math.max(0, Math.round(input.otherDeductionsPaise ?? 0));

  const totalDeductionsPaise =
    unpaidInvoicesPaise +
    unpaidElectricityPaise +
    damagePaise +
    noticeShortfallPaise +
    otherDeductionsPaise;

  const net = input.depositHeldPaise - totalDeductionsPaise;
  return {
    depositHeldPaise: input.depositHeldPaise,
    noticeShortfallDays,
    noticeShortfallPaise,
    perDayNoticeRatePaise,
    unpaidInvoicesPaise,
    unpaidElectricityPaise,
    damagePaise,
    otherDeductionsPaise,
    totalDeductionsPaise,
    refundPaise: Math.max(0, net),
    amountDueFromResidentPaise: Math.max(0, -net),
  };
}

/**
 * GST check per Page 7:
 * Exempt when monthly charge (accommodation + food) <= ₹20,000 AND stay >= 90 continuous days.
 */
export function calculateGstPaise(input: {
  taxableAmountPaise: number;
  monthlyEquivalentChargePaise: number;
  expectedContinuousStayDays: number;
  gstEnabled: boolean;
  gstRatePercent?: number;
}): { gstPaise: number; exempt: boolean; reason: string } {
  if (!input.gstEnabled) {
    return { gstPaise: 0, exempt: true, reason: "GST not enabled on charge" };
  }
  if (
    input.monthlyEquivalentChargePaise <= DEFAULT_BILLING_SETTINGS.gstExemptThresholdMonthlyPaise &&
    input.expectedContinuousStayDays >= DEFAULT_BILLING_SETTINGS.gstMinContinuousDays
  ) {
    return {
      gstPaise: 0,
      exempt: true,
      reason: "Exempt: ≤ ₹20,000/month for ≥ 90 continuous days",
    };
  }
  const rate = input.gstRatePercent ?? DEFAULT_BILLING_SETTINGS.gstRatePercent;
  return {
    gstPaise: Math.round((input.taxableAmountPaise * rate) / 100),
    exempt: false,
    reason: `GST applied at ${rate}%`,
  };
}

/**
 * Allocate a payment amount across unpaid invoices using FIFO (oldest due date first) (BIL-4).
 */
export function allocatePaymentFifo(
  paymentPaise: number,
  invoices: Array<{ id: string; dueAt: Date; totalPaise: number; paidPaise: number }>
): {
  allocations: Array<{ invoiceId: string; appliedPaise: number; newPaidPaise: number; newStatus: "paid" | "partial" | "unpaid" }>;
  unallocatedPaise: number;
} {
  const sorted = [...invoices].sort((a, b) => a.dueAt.getTime() - b.dueAt.getTime());
  let remaining = Math.max(0, Math.round(paymentPaise));
  const allocations: Array<{
    invoiceId: string;
    appliedPaise: number;
    newPaidPaise: number;
    newStatus: "paid" | "partial" | "unpaid";
  }> = [];

  for (const inv of sorted) {
    if (remaining <= 0) break;
    const due = Math.max(0, inv.totalPaise - inv.paidPaise);
    if (due <= 0) continue;
    const applied = Math.min(due, remaining);
    remaining -= applied;
    const newPaidPaise = inv.paidPaise + applied;
    const newStatus = newPaidPaise >= inv.totalPaise ? "paid" : newPaidPaise > 0 ? "partial" : "unpaid";
    allocations.push({
      invoiceId: inv.id,
      appliedPaise: applied,
      newPaidPaise,
      newStatus,
    });
  }

  return { allocations, unallocatedPaise: remaining };
}
