import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  allocatePaymentFifo,
  calculateGstPaise,
  calculateJoiningRentPaise,
  calculateLateFeePaise,
  calculateMoveOutSettlement,
  rupeesToPaise,
  splitElectricityByDays,
} from "../src/utils/billingRules";
import { calculateAgeYears, maskAadhaar } from "../src/utils/helpers";

describe("Billing Rules Engine (PDF Page 6 & 7)", () => {
  it("calculates part-month joining rent matching exact PDF example (Jan 12 at ₹9,000 => ₹5,806)", () => {
    const result = calculateJoiningRentPaise(rupeesToPaise(9000), new Date(2026, 0, 12));
    assert.equal(result.daysStayed, 20);
    assert.equal(result.daysInMonth, 31);
    assert.equal(result.amountPaise, rupeesToPaise(5806));
  });

  it("calculates move-out settlement matching exact PDF example (Refund => ₹13,160)", () => {
    const settlement = calculateMoveOutSettlement({
      depositHeldPaise: rupeesToPaise(18000),
      monthlyRentPaise: rupeesToPaise(9000),
      noticeGivenDays: 20,
      noticePeriodDays: 30,
      unpaidElectricityPaise: rupeesToPaise(640),
      damagePaise: rupeesToPaise(1200),
    });
    assert.equal(settlement.noticeShortfallDays, 10);
    assert.equal(settlement.noticeShortfallPaise, rupeesToPaise(3000));
    assert.equal(settlement.totalDeductionsPaise, rupeesToPaise(4840));
    assert.equal(settlement.refundPaise, rupeesToPaise(13160));
    assert.equal(settlement.amountDueFromResidentPaise, 0);
  });

  it("caps late fee at ₹500 per month (₹50/day after due date)", () => {
    const due = new Date(2026, 11, 5);
    assert.equal(calculateLateFeePaise(due, new Date(2026, 11, 5)).feePaise, 0);
    assert.equal(calculateLateFeePaise(due, new Date(2026, 11, 8)).feePaise, rupeesToPaise(150));
    assert.equal(calculateLateFeePaise(due, new Date(2026, 11, 25)).feePaise, rupeesToPaise(500));
  });

  it("splits room electricity proportionally by days stayed (BIL-2)", () => {
    const split = splitElectricityByDays(rupeesToPaise(3000), [
      { residentId: "r1", daysStayed: 20 },
      { residentId: "r2", daysStayed: 10 },
    ]);
    assert.equal(split[0].amountPaise, rupeesToPaise(2000));
    assert.equal(split[1].amountPaise, rupeesToPaise(1000));
  });

  it("allocates part payments FIFO (oldest due first, BIL-4)", () => {
    const res = allocatePaymentFifo(rupeesToPaise(10000), [
      { id: "inv-new", dueAt: new Date(2026, 11, 5), totalPaise: rupeesToPaise(9000), paidPaise: 0 },
      { id: "inv-old", dueAt: new Date(2026, 10, 5), totalPaise: rupeesToPaise(8000), paidPaise: 0 },
    ]);
    assert.equal(res.allocations[0].invoiceId, "inv-old");
    assert.equal(res.allocations[0].newStatus, "paid");
    assert.equal(res.allocations[1].invoiceId, "inv-new");
    assert.equal(res.allocations[1].appliedPaise, rupeesToPaise(2000));
    assert.equal(res.allocations[1].newStatus, "partial");
  });

  it("exempts GST when charge <= ₹20,000/month and stay >= 90 continuous days", () => {
    const exempt = calculateGstPaise({
      taxableAmountPaise: rupeesToPaise(9000),
      monthlyEquivalentChargePaise: rupeesToPaise(9000),
      expectedContinuousStayDays: 180,
      gstEnabled: true,
    });
    assert.equal(exempt.exempt, true);
    assert.equal(exempt.gstPaise, 0);

    const taxable = calculateGstPaise({
      taxableAmountPaise: rupeesToPaise(9000),
      monthlyEquivalentChargePaise: rupeesToPaise(9000),
      expectedContinuousStayDays: 30,
      gstEnabled: true,
    });
    assert.equal(taxable.exempt, false);
    assert.equal(taxable.gstPaise, rupeesToPaise(450));
  });

  it("detects minors (<18) and masks Aadhaar numbers (RES-4 & Privacy)", () => {
    assert.equal(calculateAgeYears(new Date("2009-02-10"), new Date("2026-12-22")) < 18, true);
    assert.equal(calculateAgeYears(new Date("2000-02-10"), new Date("2026-12-22")) < 18, false);
    assert.equal(maskAadhaar("1234 5678 9012"), "XXXX-XXXX-9012");
  });
});
