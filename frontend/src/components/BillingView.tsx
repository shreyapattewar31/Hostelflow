"use client";

import { useEffect, useState } from "react";
import {
  Bell,
  Download,
  FileText,
  Landmark,
  Paperclip,
  Plus,
  Printer,
  RotateCcw,
  Sparkles,
  X,
  Zap,
} from "lucide-react";
import { API_BASE, apiFetch, formatDate, formatINR, getToken, logApiError } from "@/lib/api";

interface InvoiceRow {
  _id: string;
  invoiceNumber: string;
  period: string;
  type: string;
  totalPaise: number;
  paidPaise: number;
  lateFeePaise: number;
  dueAt: string;
  status: string;
  reversedReason?: string;
  residentId?: { _id: string; name: string; phone: string };
  hostelId?: { _id?: string; name: string; code?: string };
}

interface PaymentRow {
  _id: string;
  receiptNumber: string;
  amountPaise: number;
  mode: string;
  reference?: string;
  status: string;
  paidAt: string;
  reversedReason?: string;
  residentId?: { name: string; phone: string };
  hostelId?: { name: string; address?: string; city?: string };
}

interface ExpenseRow {
  _id: string;
  category: string;
  description: string;
  amountPaise: number;
  date: string;
  status: string;
  billFile?: string;
  reversedReason?: string;
  hostelId?: { name: string; code?: string };
}

interface DepositRow {
  _id: string;
  heldPaise: number;
  refundedPaise: number;
  status: "held" | "settled" | "forfeited";
  settlementRef?: string;
  settledAt?: string;
  deductions?: Array<{ label: string; amountPaise: number; category: string }>;
  residentId?: { _id: string; name: string; phone: string; status: string };
  hostelId?: { name: string; code?: string };
}

interface ReminderRow {
  _id: string;
  reminderType: "before" | "on_due" | "after";
  channel: string;
  status: string;
  scheduledFor?: string;
  sentAt?: string;
  createdAt?: string;
  residentId?: { name: string; phone: string; email?: string };
  invoiceId?: { invoiceNumber: string; period: string; totalPaise: number; paidPaise: number; status: string };
  hostelId?: { name: string; code?: string };
}

interface FinancialReport {
  filters: { hostelId: string | null; from: string | null; to: string | null };
  plan: { code: string; canExport: boolean };
  summary: {
    totalBilledPaise: number;
    totalCollectedPaise: number;
    totalDuesPaise: number;
    totalExpensesPaise: number;
    netOperatingPaise: number;
    totalDepositsHeldPaise: number;
    totalDepositsRefundedPaise: number;
    collectionRate: number;
  };
  expensesByCategory: Record<string, number>;
  invoices: InvoiceRow[];
  payments: PaymentRow[];
  expenses: ExpenseRow[];
  deposits: DepositRow[];
}

interface ResidentOption {
  _id: string;
  name: string;
  phone: string;
  status: string;
}

interface SettlementPreview {
  resident: { _id: string; name: string; status: string };
  noticePeriodDays: number;
  noticeGivenDays: number;
  monthlyRentPaise: number;
  calculation: {
    depositHeldPaise: number;
    unpaidInvoicesPaise: number;
    unpaidElectricityPaise: number;
    damagePaise: number;
    noticeShortfallDays: number;
    noticeShortfallPaise: number;
    totalDeductionsPaise: number;
    refundPaise: number;
    balanceDuePaise: number;
  };
}

type SubTab = "invoices" | "payments" | "expenses" | "deposits" | "reminders" | "reports";

function csvEscape(val: unknown): string {
  const s = String(val ?? "");
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function downloadCsv(filename: string, headers: string[], rows: Array<Array<unknown>>) {
  const csv = [headers.map(csvEscape).join(","), ...rows.map((r) => r.map(csvEscape).join(","))].join("\n");
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export function BillingView({ hostelId, canEdit }: { hostelId: string; canEdit: boolean }) {
  const [subTab, setSubTab] = useState<SubTab>("invoices");
  const [invoices, setInvoices] = useState<InvoiceRow[]>([]);
  const [payments, setPayments] = useState<PaymentRow[]>([]);
  const [expenses, setExpenses] = useState<ExpenseRow[]>([]);
  const [deposits, setDeposits] = useState<DepositRow[]>([]);
  const [reminders, setReminders] = useState<ReminderRow[]>([]);
  const [report, setReport] = useState<FinancialReport | null>(null);
  const [reportFrom, setReportFrom] = useState("");
  const [reportTo, setReportTo] = useState("");
  const [reportLoading, setReportLoading] = useState(false);

  const [msg, setMsg] = useState("");
  const [receipt, setReceipt] = useState<PaymentRow | null>(null);
  const [payTarget, setPayTarget] = useState<InvoiceRow | null>(null);
  const [payAmount, setPayAmount] = useState("");
  const [payMode, setPayMode] = useState("upi");
  const [waiveTarget, setWaiveTarget] = useState<InvoiceRow | null>(null);
  const [waiveAmount, setWaiveAmount] = useState("");
  const [waiveReason, setWaiveReason] = useState("");

  // Expense form
  const [showExpense, setShowExpense] = useState(false);
  const [expForm, setExpForm] = useState({
    category: "electricity",
    description: "",
    amountRupees: "",
    billFile: "",
    billFileName: "",
  });
  const [billPreview, setBillPreview] = useState<{
    expense: ExpenseRow;
    url: string;
    mime: string;
    filename: string;
  } | null>(null);
  const [billLoadingId, setBillLoadingId] = useState<string | null>(null);

  // Electricity split modal (BIL-2)
  const [showSplit, setShowSplit] = useState(false);
  const [splitResidents, setSplitResidents] = useState<ResidentOption[]>([]);
  const [splitPeriod, setSplitPeriod] = useState(new Date().toISOString().slice(0, 7));
  const [splitTotal, setSplitTotal] = useState("");
  const [splitShares, setSplitShares] = useState<Record<string, string>>({});
  const [splitPreview, setSplitPreview] = useState<Array<{ residentId: string; daysStayed: number; amountPaise: number }> | null>(null);

  // Deposit settlement modal (RES-5)
  const [settleTarget, setSettleTarget] = useState<DepositRow | null>(null);
  const [settlePreview, setSettlePreview] = useState<SettlementPreview | null>(null);
  const [settleForm, setSettleForm] = useState({
    noticeGivenDays: "",
    electricityRupees: "",
    damageRupees: "0",
    inspectionNote: "",
    settlementRef: "",
  });

  const load = () => {
    const q = hostelId ? `?hostelId=${hostelId}` : "";
    Promise.all([
      apiFetch<{ invoices: InvoiceRow[] }>(`/invoices${q}`),
      apiFetch<{ payments: PaymentRow[] }>(`/payments${q}`),
      apiFetch<{ expenses: ExpenseRow[] }>(`/expenses${q}`),
      apiFetch<{ deposits: DepositRow[] }>(`/deposits${q}`).catch(() => ({ deposits: [] })),
      apiFetch<{ reminders: ReminderRow[] }>(`/reminders${q}`).catch(() => ({ reminders: [] })),
    ])
      .then(([i, p, e, d, r]) => {
        setInvoices(i.invoices || []);
        setPayments(p.payments || []);
        setExpenses(e.expenses || []);
        setDeposits(d.deposits || []);
        setReminders(r.reminders || []);
      })
      .catch(logApiError);
  };

  const loadReport = async () => {
    setReportLoading(true);
    try {
      const params = new URLSearchParams();
      if (hostelId) params.set("hostelId", hostelId);
      if (reportFrom) params.set("from", reportFrom);
      if (reportTo) params.set("to", reportTo);
      const qs = params.toString() ? `?${params.toString()}` : "";
      const data = await apiFetch<FinancialReport>(`/reports/financial${qs}`);
      setReport(data);
    } catch (err) {
      setMsg(err instanceof Error ? err.message : "Failed to load financial report");
    } finally {
      setReportLoading(false);
    }
  };

  useEffect(() => {
    setMsg("");
    load();
  }, [hostelId]);

  useEffect(() => {
    setMsg("");
  }, [subTab]);

  useEffect(() => {
    if (subTab === "reports") loadReport();
  }, [subTab, hostelId, reportFrom, reportTo]);

  const handleGenerate = async (preview: boolean) => {
    if (!hostelId) return setMsg("Please select a specific hostel first.");
    const period = new Date().toISOString().slice(0, 7);
    try {
      const res = await apiFetch<{
        createdCount: number;
        skippedCount: number;
        items: Array<{ skipped?: boolean; reason?: string; residentName?: string }>;
      }>("/invoices/generate", {
        method: "POST",
        body: JSON.stringify({ hostelId, period, preview }),
      });

      const skippedItems = (res.items || []).filter((item) => item.skipped);
      const uniqueReasons = Array.from(
        new Set(skippedItems.map((item) => item.reason).filter(Boolean))
      );
      let skippedSummary = `${res.skippedCount} skipped`;
      if (res.skippedCount > 0 && uniqueReasons.length === 1) {
        skippedSummary = `${res.skippedCount} skipped: ${uniqueReasons[0]}`;
      } else if (res.skippedCount > 0 && uniqueReasons.length > 1) {
        skippedSummary = `${res.skippedCount} skipped (${uniqueReasons.join("; ")})`;
      }

      const newCount = (res.items || []).length - res.skippedCount;
      setMsg(
        preview
          ? `Preview for ${period}: ${newCount} new invoice(s) would be generated${
              res.skippedCount > 0 ? ` (${skippedSummary})` : ""
            }.`
          : `Generated ${res.createdCount} invoice(s) for ${period}${
              res.skippedCount > 0 ? ` (${skippedSummary})` : ""
            }.`
      );
      if (!preview) load();
    } catch (err) {
      setMsg(err instanceof Error ? err.message : "Generation failed");
    }
  };

  const openElectricitySplit = async () => {
    if (!hostelId) return setMsg("Please select a specific hostel first.");
    setSplitPreview(null);
    setShowSplit(true);
    try {
      const res = await apiFetch<{ residents: ResidentOption[] }>(`/residents?hostelId=${hostelId}`);
      const active = (res.residents || []).filter((r) => r.status === "active" || r.status === "on_notice");
      setSplitResidents(active);
      const defaults: Record<string, string> = {};
      for (const r of active) defaults[r._id] = "30";
      setSplitShares(defaults);
    } catch (err) {
      setMsg(err instanceof Error ? err.message : "Failed to load residents for split");
    }
  };

  const handleElectricitySplit = async (apply: boolean) => {
    if (!hostelId) return setMsg("Please select a specific hostel first.");
    const shares = splitResidents
      .map((r) => ({ residentId: r._id, daysStayed: Number(splitShares[r._id] || 0) }))
      .filter((s) => s.daysStayed > 0);
    if (!shares.length || Number(splitTotal) <= 0) {
      return setMsg("Enter a positive bill amount and at least one resident with days stayed.");
    }
    try {
      const res = await apiFetch<{
        split: Array<{ residentId: string; daysStayed: number; amountPaise: number }>;
        applied?: Array<{ residentId: string; invoiceId: string; created: boolean }>;
      }>("/invoices/split-electricity", {
        method: "POST",
        body: JSON.stringify({
          hostelId,
          period: splitPeriod,
          totalRupees: Number(splitTotal),
          shares,
          apply,
        }),
      });
      setSplitPreview(res.split);
      if (apply) {
        setMsg(`Electricity bill split and applied to ${res.applied?.length || 0} resident invoice(s).`);
        setShowSplit(false);
        load();
      }
    } catch (err) {
      setMsg(err instanceof Error ? err.message : "Electricity split failed");
    }
  };

  const handleRecordPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!payTarget?.residentId) return;
    try {
      await apiFetch("/payments", {
        method: "POST",
        body: JSON.stringify({
          residentId: payTarget.residentId._id,
          amountRupees: Number(payAmount),
          mode: payMode,
        }),
      });
      setPayTarget(null);
      setPayAmount("");
      setMsg("Payment recorded! Allocated FIFO (oldest due first) & receipt issued.");
      load();
    } catch (err) {
      setMsg(err instanceof Error ? err.message : "Payment failed");
    }
  };

  const handleWaiveInvoice = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!waiveTarget) return;
    try {
      await apiFetch(`/invoices/${waiveTarget._id}/waive`, {
        method: "POST",
        body: JSON.stringify({
          amountRupees: Number(waiveAmount),
          reason: waiveReason.trim(),
        }),
      });
      setWaiveTarget(null);
      setWaiveAmount("");
      setWaiveReason("");
      setMsg(`Waived ₹${waiveAmount} on invoice ${waiveTarget.invoiceNumber}.`);
      load();
    } catch (err) {
      setMsg(err instanceof Error ? err.message : "Waiver failed");
    }
  };

  const handleReversePayment = async (p: PaymentRow) => {
    const reason = prompt(`Enter reversal reason for ${p.receiptNumber} (entries are never deleted):`);
    if (!reason) return;
    try {
      await apiFetch(`/payments/${p._id}/reverse`, {
        method: "POST",
        body: JSON.stringify({ reason }),
      });
      setMsg(`Receipt ${p.receiptNumber} reversed and invoice dues updated.`);
      load();
    } catch (err) {
      setMsg(err instanceof Error ? err.message : "Reversal failed");
    }
  };

  const handleAddExpense = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!hostelId) return setMsg("Please select a specific hostel first.");
    try {
      await apiFetch("/expenses", {
        method: "POST",
        body: JSON.stringify({
          hostelId,
          category: expForm.category,
          description: expForm.description,
          amountRupees: Number(expForm.amountRupees),
          billFile: expForm.billFile.trim() || undefined,
        }),
      });
      setShowExpense(false);
      setExpForm({ category: "electricity", description: "", amountRupees: "", billFile: "", billFileName: "" });
      setMsg("Expense recorded!");
      load();
    } catch (err) {
      setMsg(err instanceof Error ? err.message : "Failed");
    }
  };

  const handleExpenseFileSelect = (file: File | null) => {
    if (!file) return;
    const allowedTypes = ["image/png", "image/jpeg", "image/jpg", "application/pdf"];
    if (!allowedTypes.includes(file.type)) {
      setMsg("Only PNG, JPG, JPEG, or PDF bill files are allowed.");
      return;
    }
    if (file.size > 2 * 1024 * 1024) {
      setMsg("Bill file must be under 2 MB or paste a cloud file URL.");
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        setExpForm((prev) => ({
          ...prev,
          billFile: reader.result as string,
          billFileName: file.name,
        }));
      }
    };
    reader.readAsDataURL(file);
  };

  const closeBillPreview = () => {
    if (billPreview?.url?.startsWith("blob:")) {
      URL.revokeObjectURL(billPreview.url);
    }
    setBillPreview(null);
  };

  const handleViewBill = async (ex: ExpenseRow) => {
    if (!ex.billFile) return;
    setMsg("");
    setBillLoadingId(ex._id);
    try {
      if (/^https?:\/\//i.test(ex.billFile)) {
        const isPdf = /\.pdf(\?|$)/i.test(ex.billFile);
        setBillPreview({
          expense: ex,
          url: ex.billFile,
          mime: isPdf ? "application/pdf" : "image/png",
          filename: `${ex.category}-bill.${isPdf ? "pdf" : "png"}`,
        });
        return;
      }

      const token = getToken();
      const res = await fetch(`${API_BASE}/expenses/${ex._id}/bill`, {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData.error || "Could not load bill attachment");
      }
      const blob = await res.blob();
      const mime = blob.type || "application/octet-stream";
      const ext = mime === "application/pdf" ? "pdf" : mime === "image/png" ? "png" : "jpg";
      const blobUrl = URL.createObjectURL(blob);
      setBillPreview({
        expense: ex,
        url: blobUrl,
        mime,
        filename: `${ex.category}-${ex._id.slice(-6)}.${ext}`,
      });
    } catch (err) {
      setMsg(err instanceof Error ? err.message : "Failed to load bill attachment");
    } finally {
      setBillLoadingId(null);
    }
  };

  const handleReverseExpense = async (ex: ExpenseRow) => {
    const reason = prompt(`Enter reversal reason for "${ex.description}" (expenses are never deleted):`);
    if (!reason) return;
    try {
      await apiFetch(`/expenses/${ex._id}/reverse`, {
        method: "POST",
        body: JSON.stringify({ reason }),
      });
      setMsg("Expense reversed and logged in audit trail.");
      load();
    } catch (err) {
      setMsg(err instanceof Error ? err.message : "Expense reversal failed");
    }
  };

  const fetchSettlementPreview = async (
    residentId: string,
    opts?: { noticeGivenDays?: string; electricityRupees?: string; damageRupees?: string }
  ) => {
    // Build query params only for explicitly provided values
    // Empty/0 values allow backend to auto-populate from inspection
    const params = new URLSearchParams();
    const ng = opts?.noticeGivenDays ?? settleForm.noticeGivenDays;
    const el = opts?.electricityRupees ?? settleForm.electricityRupees;
    const dm = opts?.damageRupees ?? settleForm.damageRupees;
    
    // Only add notice days if explicitly set (non-empty)
    if (ng) {
      params.set("noticeGivenDays", ng);
    }
    
    // Only add electricity if user explicitly entered a non-zero value
    const electricityNum = Number(el || 0);
    if (electricityNum > 0) {
      params.set("electricityRupees", el);
    }
    
    // Only add damage if user explicitly entered a non-zero value
    // This allows backend to auto-populate from inspection record
    const damageNum = Number(dm || 0);
    if (damageNum > 0) {
      params.set("damageRupees", dm);
    }
    
    const data = await apiFetch<SettlementPreview & { 
      inspectionDamagePaise?: number;
      inspectionNote?: string;
      noticeGivenDays?: number;
    }>(`/residents/${residentId}/settlement-preview?${params.toString()}`);
    setSettlePreview(data);
    
    // Auto-populate form fields from inspection record on first load
    if (settleForm.noticeGivenDays === "" && data.noticeGivenDays !== undefined) {
      setSettleForm(f => ({ ...f, noticeGivenDays: (data.noticeGivenDays || 0).toString() }));
    }
    if (settleForm.damageRupees === "0" && data.inspectionDamagePaise) {
      const damageRupees = Math.round(data.inspectionDamagePaise / 100);
      setSettleForm(f => ({ ...f, damageRupees: damageRupees.toString() }));
    }
    if (settleForm.inspectionNote === "" && data.inspectionNote) {
      setSettleForm(f => ({ ...f, inspectionNote: data.inspectionNote || "" }));
    }
    if (settleForm.electricityRupees === "") {
      setSettleForm(f => ({ ...f, electricityRupees: "0" }));
    }
  };

  const openSettleModal = async (dep: DepositRow) => {
    if (!dep.residentId?._id) return;
    setSettleTarget(dep);
    setSettlePreview(null);
    // Initialize with empty values to trigger auto-population
    const defaults = {
      noticeGivenDays: "",
      electricityRupees: "",
      damageRupees: "0",
      inspectionNote: "",
      settlementRef: "",
    };
    setSettleForm(defaults);
    try {
      await fetchSettlementPreview(dep.residentId._id, defaults);
    } catch (err) {
      setMsg(err instanceof Error ? err.message : "Failed to load settlement preview");
    }
  };

  const handleFinalizeSettlement = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!settleTarget?.residentId?._id) return;
    try {
      await apiFetch(`/residents/${settleTarget.residentId._id}/move-out`, {
        method: "POST",
        body: JSON.stringify({
          noticeGivenDays: Number(settleForm.noticeGivenDays || 0),
          electricityRupees: Number(settleForm.electricityRupees || 0),
          damageRupees: Number(settleForm.damageRupees || 0),
          inspectionNote: settleForm.inspectionNote.trim() || "Room inspected and cleared",
          settlementRef: settleForm.settlementRef.trim() || undefined,
        }),
      });
      setMsg(`Deposit settled for ${settleTarget.residentId.name} and bed released.`);
      setSettleTarget(null);
      setSettlePreview(null);
      load();
    } catch (err) {
      setMsg(err instanceof Error ? err.message : "Settlement failed");
    }
  };

  const handleRunScheduler = async () => {
    try {
      await apiFetch("/billing/run-scheduled", { method: "POST" });
      setMsg("Scheduled billing & reminders check completed.");
      load();
    } catch (err) {
      setMsg(err instanceof Error ? err.message : "Failed to run scheduled billing");
    }
  };

  const heldTotalPaise = deposits.filter((d) => d.status === "held").reduce((s, d) => s + d.heldPaise, 0);
  const refundedTotalPaise = deposits.filter((d) => d.status === "settled").reduce((s, d) => s + (d.refundedPaise || 0), 0);

  const exportCollectionCsv = () => {
    if (!report || !report.plan.canExport) return;
    downloadCsv(
      "collection-report.csv",
      ["Receipt #", "Date", "Resident", "Hostel", "Mode", "Reference", "Amount (INR)"],
      report.payments.map((p) => [
        p.receiptNumber,
        formatDate(p.paidAt),
        p.residentId?.name || "",
        p.hostelId?.name || "",
        p.mode,
        p.reference || "",
        (p.amountPaise / 100).toFixed(2),
      ])
    );
  };

  const exportDuesCsv = () => {
    if (!report || !report.plan.canExport) return;
    downloadCsv(
      "dues-report.csv",
      ["Invoice #", "Period", "Resident", "Hostel", "Total (INR)", "Late Fee (INR)", "Paid (INR)", "Balance Due (INR)", "Due Date", "Status"],
      report.invoices.map((i) => {
        const due = Math.max(0, i.totalPaise + (i.lateFeePaise || 0) - i.paidPaise);
        return [
          i.invoiceNumber,
          i.period,
          i.residentId?.name || "",
          i.hostelId?.name || "",
          (i.totalPaise / 100).toFixed(2),
          ((i.lateFeePaise || 0) / 100).toFixed(2),
          (i.paidPaise / 100).toFixed(2),
          (due / 100).toFixed(2),
          formatDate(i.dueAt),
          i.status,
        ];
      })
    );
  };

  const exportExpensesCsv = () => {
    if (!report || !report.plan.canExport) return;
    downloadCsv(
      "expenses-report.csv",
      ["Date", "Category", "Description", "Hostel", "Amount (INR)", "Status"],
      report.expenses.map((ex) => [
        formatDate(ex.date),
        ex.category,
        ex.description,
        ex.hostelId?.name || "",
        (ex.amountPaise / 100).toFixed(2),
        ex.status,
      ])
    );
  };

  const tabMeta: Array<{ id: SubTab; label: string; count?: number }> = [
    { id: "invoices", label: "invoices", count: invoices.length },
    { id: "payments", label: "payments", count: payments.length },
    { id: "expenses", label: "expenses", count: expenses.length },
    { id: "deposits", label: "deposits", count: deposits.length },
    { id: "reminders", label: "reminders", count: reminders.length },
    { id: "reports", label: "reports" },
  ];

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3 no-print">
        <div className="flex flex-wrap gap-1 bg-white p-1 rounded-lg border border-slate-200">
          {tabMeta.map((t) => (
            <button
              key={t.id}
              onClick={() => setSubTab(t.id)}
              className={`px-3.5 py-1.5 text-xs font-semibold rounded-md capitalize ${
                subTab === t.id ? "bg-indigo-600 text-white" : "text-slate-600 hover:bg-slate-50"
              }`}
            >
              {t.label}
              {typeof t.count === "number" ? ` (${t.count})` : ""}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap gap-2">
          {canEdit && subTab === "invoices" && (
            <>
              <button
                onClick={openElectricitySplit}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold border border-amber-300 bg-amber-50 text-amber-800 rounded-lg hover:bg-amber-100"
              >
                <Zap className="w-3.5 h-3.5" /> Electricity Split
              </button>
              <button
                onClick={() => handleGenerate(true)}
                className="px-3 py-2 text-xs font-semibold border border-slate-300 bg-white rounded-lg hover:border-indigo-400"
              >
                Preview Rent Run
              </button>
              <button
                onClick={() => handleGenerate(false)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-indigo-600 text-white rounded-lg hover:bg-indigo-700"
              >
                <Sparkles className="w-3.5 h-3.5" /> Generate Monthly Invoices
              </button>
            </>
          )}
          {canEdit && subTab === "expenses" && (
            <button
              onClick={() => setShowExpense(true)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-indigo-600 text-white rounded-lg"
            >
              <Plus className="w-3.5 h-3.5" /> Record Expense
            </button>
          )}
          {canEdit && subTab === "reminders" && (
            <button
              onClick={handleRunScheduler}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-indigo-600 text-white rounded-lg hover:bg-indigo-700"
            >
              <Bell className="w-3.5 h-3.5" /> Run Scheduled Billing
            </button>
          )}
        </div>
      </div>

      {msg && (
        <div className="p-3 bg-indigo-50 border border-indigo-200 text-indigo-800 text-sm rounded-lg flex justify-between no-print">
          <span>{msg}</span>
          <button onClick={() => setMsg("")}><X className="w-4 h-4" /></button>
        </div>
      )}

      {subTab === "invoices" && (
        <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-xs uppercase text-slate-500">
              <tr>
                <th className="text-left px-4 py-3">Invoice</th>
                <th className="text-left px-4 py-3">Resident</th>
                <th className="text-left px-4 py-3">Total + Late</th>
                <th className="text-left px-4 py-3">Paid</th>
                <th className="text-left px-4 py-3">Due Date</th>
                <th className="text-left px-4 py-3">Status</th>
                <th className="text-right px-4 py-3">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {invoices.map((inv) => {
                const due = inv.totalPaise + inv.lateFeePaise - inv.paidPaise;
                const isReversed = inv.status === "reversed";
                const isActionable = !isReversed && inv.status !== "paid" && inv.status !== "waived" && due > 0;
                return (
                  <tr key={inv._id} className={isReversed ? "opacity-60 bg-slate-50/50" : ""}>
                    <td className="px-4 py-3">
                      <div className="font-semibold text-slate-900">{inv.invoiceNumber}</div>
                      <div className="text-xs text-slate-500">{inv.period} · {inv.type}</div>
                      {isReversed && inv.reversedReason && (
                        <div className="text-[10px] text-slate-500 mt-0.5 max-w-[260px]">{inv.reversedReason}</div>
                      )}
                    </td>
                    <td className="px-4 py-3 text-xs font-medium">{inv.residentId?.name || "—"}</td>
                    <td className="px-4 py-3 text-xs">
                      <span className="font-semibold">{formatINR(inv.totalPaise)}</span>
                      {inv.lateFeePaise > 0 && <span className="text-rose-600 ml-1">(+{formatINR(inv.lateFeePaise)} late)</span>}
                    </td>
                    <td className="px-4 py-3 text-xs text-emerald-700 font-medium">{formatINR(inv.paidPaise)}</td>
                    <td className="px-4 py-3 text-xs text-slate-500">{formatDate(inv.dueAt)}</td>
                    <td className="px-4 py-3">
                      <span className={`px-2 py-0.5 rounded-full text-xs font-semibold capitalize ${
                        inv.status === "paid"
                          ? "bg-emerald-50 text-emerald-700"
                          : inv.status === "partial"
                          ? "bg-amber-50 text-amber-700"
                          : inv.status === "reversed"
                          ? "bg-slate-100 text-slate-600 border border-slate-200"
                          : "bg-rose-50 text-rose-700"
                      }`}>
                        {inv.status}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-right space-x-1.5 whitespace-nowrap">
                      {canEdit && isActionable && (
                        <>
                          <button
                            onClick={() => {
                              setWaiveTarget(inv);
                              setWaiveAmount("");
                              setWaiveReason("");
                            }}
                            className="px-2.5 py-1 border border-amber-200 bg-amber-50 text-amber-800 text-xs font-semibold rounded-md hover:bg-amber-100"
                          >
                            Waive
                          </button>
                          <button
                            onClick={() => {
                              setPayTarget(inv);
                              setPayAmount(String(due / 100));
                            }}
                            className="px-3 py-1 bg-emerald-600 text-white text-xs font-semibold rounded-md hover:bg-emerald-700"
                          >
                            Record Payment
                          </button>
                        </>
                      )}
                    </td>
                  </tr>
                );
              })}
              {invoices.length === 0 && (
                <tr><td colSpan={7} className="px-4 py-6 text-center text-xs text-slate-400">No invoices found.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      {subTab === "payments" && (
        <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-xs uppercase text-slate-500">
              <tr>
                <th className="text-left px-4 py-3">Receipt #</th>
                <th className="text-left px-4 py-3">Resident</th>
                <th className="text-left px-4 py-3">Amount</th>
                <th className="text-left px-4 py-3">Mode</th>
                <th className="text-left px-4 py-3">Status</th>
                <th className="text-right px-4 py-3">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {payments.map((p) => (
                <tr key={p._id} className={p.status === "reversed" ? "opacity-60" : ""}>
                  <td className="px-4 py-3 font-mono text-xs font-semibold">{p.receiptNumber}</td>
                  <td className="px-4 py-3 text-xs">{p.residentId?.name || "—"}</td>
                  <td className="px-4 py-3 text-xs font-semibold">{formatINR(p.amountPaise)}</td>
                  <td className="px-4 py-3 text-xs uppercase">{p.mode}</td>
                  <td className="px-4 py-3">
                    <span className={`px-2 py-0.5 rounded-full text-xs font-semibold capitalize ${p.status === "captured" ? "bg-emerald-50 text-emerald-700" : "bg-slate-200 text-slate-700"}`}>
                      {p.status}
                    </span>
                    {p.reversedReason && <div className="text-[10px] text-rose-600 mt-0.5">{p.reversedReason}</div>}
                  </td>
                  <td className="px-4 py-3 text-right space-x-2">
                    <button onClick={() => setReceipt(p)} className="inline-flex items-center gap-1 px-2.5 py-1 text-xs border rounded-md hover:bg-slate-50">
                      <Printer className="w-3 h-3" /> Receipt
                    </button>
                    {canEdit && p.status === "captured" && (
                      <button onClick={() => handleReversePayment(p)} className="inline-flex items-center gap-1 px-2.5 py-1 text-xs text-rose-700 border border-rose-200 rounded-md hover:bg-rose-50">
                        <RotateCcw className="w-3 h-3" /> Reverse
                      </button>
                    )}
                  </td>
                </tr>
              ))}
              {payments.length === 0 && (
                <tr><td colSpan={6} className="px-4 py-6 text-center text-xs text-slate-400">No payments recorded yet.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      {subTab === "expenses" && (
        <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-xs uppercase text-slate-500">
              <tr>
                <th className="text-left px-4 py-3">Category</th>
                <th className="text-left px-4 py-3">Description</th>
                <th className="text-left px-4 py-3">Bill</th>
                <th className="text-left px-4 py-3">Date</th>
                <th className="text-left px-4 py-3">Amount</th>
                <th className="text-left px-4 py-3">Status</th>
                <th className="text-right px-4 py-3">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {expenses.map((ex) => (
                <tr key={ex._id} className={ex.status === "reversed" ? "opacity-60" : ""}>
                  <td className="px-4 py-3 text-xs font-semibold capitalize">{ex.category}</td>
                  <td className="px-4 py-3 text-xs">
                    <div>{ex.description}</div>
                    {ex.reversedReason && <div className="text-[10px] text-rose-600 mt-0.5">Reversed: {ex.reversedReason}</div>}
                  </td>
                  <td className="px-4 py-3 text-xs">
                    {ex.billFile ? (
                      <button
                        type="button"
                        onClick={() => handleViewBill(ex)}
                        disabled={billLoadingId === ex._id}
                        className="inline-flex items-center gap-1 text-indigo-600 hover:underline font-medium disabled:opacity-50"
                      >
                        <Paperclip className="w-3 h-3" />{" "}
                        {billLoadingId === ex._id ? "Loading..." : "View Bill"}
                      </button>
                    ) : (
                      <span className="text-slate-400">—</span>
                    )}
                  </td>
                  <td className="px-4 py-3 text-xs text-slate-500">{formatDate(ex.date)}</td>
                  <td className="px-4 py-3 text-xs font-semibold text-rose-600">{formatINR(ex.amountPaise)}</td>
                  <td className="px-4 py-3">
                    <span className={`px-2 py-0.5 rounded-full text-xs font-semibold capitalize ${
                      ex.status === "recorded" ? "bg-emerald-50 text-emerald-700" : "bg-slate-200 text-slate-700"
                    }`}>
                      {ex.status}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-right">
                    {canEdit && ex.status === "recorded" && (
                      <button
                        onClick={() => handleReverseExpense(ex)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-xs text-rose-700 border border-rose-200 rounded-md hover:bg-rose-50"
                      >
                        <RotateCcw className="w-3 h-3" /> Reverse
                      </button>
                    )}
                  </td>
                </tr>
              ))}
              {expenses.length === 0 && (
                <tr><td colSpan={7} className="px-4 py-6 text-center text-xs text-slate-400">No expenses recorded yet.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      {subTab === "deposits" && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm">
              <div className="text-xs font-semibold uppercase text-slate-500 flex items-center gap-1.5">
                <Landmark className="w-3.5 h-3.5 text-amber-600" /> Security Deposits Held (Liability)
              </div>
              <div className="text-2xl font-bold text-slate-900 mt-1">{formatINR(heldTotalPaise)}</div>
              <div className="text-xs text-slate-500 mt-0.5">Tracked as refundable liability — never counted as income.</div>
            </div>
            <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm">
              <div className="text-xs font-semibold uppercase text-slate-500">Total Refunded (Settled)</div>
              <div className="text-2xl font-bold text-emerald-700 mt-1">{formatINR(refundedTotalPaise)}</div>
              <div className="text-xs text-slate-500 mt-0.5">{deposits.filter((d) => d.status === "settled").length} completed settlement(s)</div>
            </div>
          </div>

          <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 text-xs uppercase text-slate-500">
                <tr>
                  <th className="text-left px-4 py-3">Resident</th>
                  <th className="text-left px-4 py-3">Hostel</th>
                  <th className="text-left px-4 py-3">Held</th>
                  <th className="text-left px-4 py-3">Deductions</th>
                  <th className="text-left px-4 py-3">Refunded</th>
                  <th className="text-left px-4 py-3">Status / Ref</th>
                  <th className="text-right px-4 py-3">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {deposits.map((dep) => {
                  const totalDeductions = (dep.deductions || []).reduce((s, x) => s + x.amountPaise, 0);
                  return (
                    <tr key={dep._id}>
                      <td className="px-4 py-3">
                        <div className="text-xs font-semibold text-slate-900">{dep.residentId?.name || "—"}</div>
                        <div className="text-[11px] text-slate-500 capitalize">{dep.residentId?.status?.replace("_", " ") || ""}</div>
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-600">{dep.hostelId?.name || "—"}</td>
                      <td className="px-4 py-3 text-xs font-semibold">{formatINR(dep.heldPaise)}</td>
                      <td className="px-4 py-3 text-xs text-rose-600">{totalDeductions > 0 ? formatINR(totalDeductions) : "—"}</td>
                      <td className="px-4 py-3 text-xs font-semibold text-emerald-700">{dep.status === "settled" ? formatINR(dep.refundedPaise) : "—"}</td>
                      <td className="px-4 py-3">
                        <span className={`px-2 py-0.5 rounded-full text-xs font-semibold capitalize ${
                          dep.status === "held" ? "bg-amber-50 text-amber-700" : "bg-emerald-50 text-emerald-700"
                        }`}>
                          {dep.status}
                        </span>
                        {dep.settlementRef && (
                          <div className="text-[10px] font-mono text-slate-500 mt-0.5">
                            {dep.settlementRef} {dep.settledAt ? `· ${formatDate(dep.settledAt)}` : ""}
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3 text-right">
                        {canEdit && dep.status === "held" && dep.residentId && dep.residentId.status !== "moved_out" && (
                          <button
                            onClick={() => openSettleModal(dep)}
                            className="px-3 py-1 bg-indigo-600 text-white text-xs font-semibold rounded-md hover:bg-indigo-700"
                          >
                            Settle Deposit
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
                {deposits.length === 0 && (
                  <tr><td colSpan={7} className="px-4 py-6 text-center text-xs text-slate-400">No deposits found.</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {subTab === "reminders" && (
        <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-xs uppercase text-slate-500">
              <tr>
                <th className="text-left px-4 py-3">Resident</th>
                <th className="text-left px-4 py-3">Invoice</th>
                <th className="text-left px-4 py-3">Type</th>
                <th className="text-left px-4 py-3">Channel</th>
                <th className="text-left px-4 py-3">Scheduled / Sent</th>
                <th className="text-left px-4 py-3">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {reminders.map((rem) => (
                <tr key={rem._id}>
                  <td className="px-4 py-3 text-xs font-medium">{rem.residentId?.name || "—"}</td>
                  <td className="px-4 py-3 text-xs font-mono">{rem.invoiceId?.invoiceNumber || "—"}</td>
                  <td className="px-4 py-3 text-xs capitalize">{(rem.reminderType || "").replace("_", " ")}</td>
                  <td className="px-4 py-3 text-xs uppercase">{rem.channel}</td>
                  <td className="px-4 py-3 text-xs text-slate-500">{formatDate(rem.sentAt || rem.scheduledFor || rem.createdAt || "")}</td>
                  <td className="px-4 py-3">
                    <span className={`px-2 py-0.5 rounded-full text-xs font-semibold ${
                      rem.status === "sent"
                        ? "bg-emerald-50 text-emerald-700"
                        : rem.status === "queued_mock"
                        ? "bg-sky-50 text-sky-700 border border-sky-200"
                        : rem.status === "failed"
                        ? "bg-rose-50 text-rose-700"
                        : "bg-amber-50 text-amber-700"
                    }`}>
                      {rem.status === "queued_mock" ? "Queued (Mock)" : rem.status.charAt(0).toUpperCase() + rem.status.slice(1)}
                    </span>
                  </td>
                </tr>
              ))}
              {reminders.length === 0 && (
                <tr><td colSpan={6} className="px-4 py-6 text-center text-xs text-slate-400">No payment reminders scheduled yet.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      {subTab === "reports" && (
        <div className="space-y-4">
          <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm flex flex-wrap items-end justify-between gap-3 no-print">
            <div className="flex flex-wrap items-end gap-3">
              <div>
                <label className="block text-[11px] font-semibold text-slate-500 uppercase mb-1">From Date</label>
                <input
                  type="date"
                  value={reportFrom}
                  onChange={(e) => setReportFrom(e.target.value)}
                  className="px-3 py-1.5 border border-slate-300 rounded-lg text-xs"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-500 uppercase mb-1">To Date</label>
                <input
                  type="date"
                  value={reportTo}
                  onChange={(e) => setReportTo(e.target.value)}
                  className="px-3 py-1.5 border border-slate-300 rounded-lg text-xs"
                />
              </div>
              {(reportFrom || reportTo) && (
                <button
                  onClick={() => { setReportFrom(""); setReportTo(""); }}
                  className="px-3 py-1.5 text-xs border rounded-lg text-slate-600 hover:bg-slate-50"
                >
                  Clear Dates
                </button>
              )}
            </div>

            <div className="flex flex-wrap gap-2">
              <button
                onClick={exportCollectionCsv}
                disabled={!report?.plan.canExport}
                title={report && !report.plan.canExport ? "Upgrade from Starter plan to export reports" : "Export Collection CSV"}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold border border-slate-300 rounded-lg hover:bg-slate-50 disabled:opacity-40"
              >
                <Download className="w-3.5 h-3.5" /> Collection CSV
              </button>
              <button
                onClick={exportDuesCsv}
                disabled={!report?.plan.canExport}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold border border-slate-300 rounded-lg hover:bg-slate-50 disabled:opacity-40"
              >
                <Download className="w-3.5 h-3.5" /> Dues CSV
              </button>
              <button
                onClick={exportExpensesCsv}
                disabled={!report?.plan.canExport}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold border border-slate-300 rounded-lg hover:bg-slate-50 disabled:opacity-40"
              >
                <Download className="w-3.5 h-3.5" /> Expenses CSV
              </button>
              <button
                onClick={() => window.print()}
                disabled={!report?.plan.canExport}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-indigo-600 text-white rounded-lg hover:bg-indigo-700 disabled:opacity-40"
              >
                <FileText className="w-3.5 h-3.5" /> Print / PDF
              </button>
            </div>
          </div>

          {report && !report.plan.canExport && (
            <div className="p-3 bg-amber-50 border border-amber-200 text-amber-800 text-xs rounded-lg">
              Your current plan (<strong>{report.plan.code}</strong>) does not include Excel/PDF exports. Upgrade to Growth or higher to enable exports.
            </div>
          )}

          {reportLoading && <div className="text-xs text-slate-500">Loading financial report...</div>}

          {report && !reportLoading && (
            <>
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm">
                  <div className="text-xs text-slate-500 font-medium">Total Billed</div>
                  <div className="text-xl font-bold text-slate-900 mt-1">{formatINR(report.summary.totalBilledPaise)}</div>
                </div>
                <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm">
                  <div className="text-xs text-slate-500 font-medium">Rent Collected</div>
                  <div className="text-xl font-bold text-emerald-700 mt-1">{formatINR(report.summary.totalCollectedPaise)}</div>
                  <div className="text-[11px] text-slate-500 mt-0.5">{report.summary.collectionRate}% collection rate</div>
                </div>
                <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm">
                  <div className="text-xs text-slate-500 font-medium">Pending Dues</div>
                  <div className="text-xl font-bold text-rose-600 mt-1">{formatINR(report.summary.totalDuesPaise)}</div>
                </div>
                <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm">
                  <div className="text-xs text-slate-500 font-medium">Net Operating</div>
                  <div className="text-xl font-bold text-indigo-700 mt-1">{formatINR(report.summary.netOperatingPaise)}</div>
                  <div className="text-[11px] text-slate-500 mt-0.5">Expenses: {formatINR(report.summary.totalExpensesPaise)}</div>
                </div>
              </div>

              <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm">
                <h4 className="text-sm font-bold text-slate-900 mb-3">Expenses by Category</h4>
                <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                  {Object.entries(report.expensesByCategory).map(([cat, amt]) => (
                    <div key={cat} className="p-3 rounded-lg bg-slate-50 border border-slate-100">
                      <div className="text-xs uppercase font-semibold text-slate-500">{cat}</div>
                      <div className="text-sm font-bold text-slate-900 mt-0.5">{formatINR(amt)}</div>
                    </div>
                  ))}
                  {Object.keys(report.expensesByCategory).length === 0 && (
                    <div className="text-xs text-slate-400">No expenses in selected period.</div>
                  )}
                </div>
              </div>
            </>
          )}
        </div>
      )}

      {/* Record Payment Modal */}
      {payTarget && (
        <div className="fixed inset-0 bg-slate-900/40 z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl max-w-sm w-full p-6 shadow-xl">
            <h3 className="font-bold text-slate-900 mb-3">Record Payment (FIFO)</h3>
            <p className="text-xs text-slate-500 mb-3">For <strong>{payTarget.residentId?.name}</strong> — part payments clear oldest due first.</p>
            <form onSubmit={handleRecordPayment} className="space-y-3">
              <div>
                <label className="text-xs font-medium text-slate-700">Amount (₹)</label>
                <input type="number" step="1" required className="w-full mt-1 px-3 py-2 border rounded-lg text-sm" value={payAmount} onChange={(e) => setPayAmount(e.target.value)} />
              </div>
              <div>
                <label className="text-xs font-medium text-slate-700">Mode</label>
                <select className="w-full mt-1 px-3 py-2 border rounded-lg text-sm" value={payMode} onChange={(e) => setPayMode(e.target.value)}>
                  <option value="upi">UPI</option>
                  <option value="cash">Cash</option>
                  <option value="bank_transfer">Bank Transfer</option>
                  <option value="card">Card</option>
                </select>
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setPayTarget(null)} className="px-4 py-2 text-xs border rounded-lg">Cancel</button>
                <button type="submit" className="px-4 py-2 text-xs bg-emerald-600 text-white rounded-lg font-semibold">Save & Issue Receipt</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Electricity Split Modal (BIL-2) */}
      {showSplit && (
        <div className="fixed inset-0 bg-slate-900/40 z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl max-w-lg w-full p-6 shadow-xl max-h-[85vh] overflow-y-auto">
            <h3 className="font-bold text-slate-900 mb-1">Split Electricity Bill (BIL-2)</h3>
            <p className="text-xs text-slate-500 mb-4">Split total bill proportionally based on days stayed.</p>
            <div className="grid grid-cols-2 gap-3 mb-4">
              <div>
                <label className="text-xs font-medium text-slate-700">Billing Period</label>
                <input type="month" className="w-full mt-1 px-3 py-2 border rounded-lg text-sm" value={splitPeriod} onChange={(e) => setSplitPeriod(e.target.value)} />
              </div>
              <div>
                <label className="text-xs font-medium text-slate-700">Total Bill (₹)</label>
                <input type="number" min="1" placeholder="e.g. 6000" className="w-full mt-1 px-3 py-2 border rounded-lg text-sm" value={splitTotal} onChange={(e) => setSplitTotal(e.target.value)} />
              </div>
            </div>
            <div className="space-y-2 mb-4">
              {splitResidents.map((r) => {
                const previewItem = splitPreview?.find((s) => s.residentId === r._id);
                return (
                  <div key={r._id} className="flex items-center justify-between gap-2 p-2 rounded-lg border border-slate-100 bg-slate-50">
                    <div className="text-xs font-medium text-slate-800">{r.name}</div>
                    <div className="flex items-center gap-2">
                      {previewItem && <span className="text-xs font-semibold text-indigo-700">{formatINR(previewItem.amountPaise)}</span>}
                      <input
                        type="number"
                        min="0"
                        className="w-20 px-2 py-1 border rounded text-xs"
                        value={splitShares[r._id] ?? "0"}
                        onChange={(e) => setSplitShares({ ...splitShares, [r._id]: e.target.value })}
                      />
                      <span className="text-[11px] text-slate-500">days</span>
                    </div>
                  </div>
                );
              })}
              {splitResidents.length === 0 && <div className="text-xs text-slate-400">No active residents found for this hostel.</div>}
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setShowSplit(false)} className="px-4 py-2 text-xs border rounded-lg">Cancel</button>
              <button type="button" onClick={() => handleElectricitySplit(false)} className="px-4 py-2 text-xs border border-indigo-300 text-indigo-700 rounded-lg font-semibold">Preview Split</button>
              <button type="button" onClick={() => handleElectricitySplit(true)} className="px-4 py-2 text-xs bg-indigo-600 text-white rounded-lg font-semibold">Apply to Invoices</button>
            </div>
          </div>
        </div>
      )}

      {/* Settle Deposit Modal (RES-5) */}
      {settleTarget && (
        <div className="fixed inset-0 bg-slate-900/40 z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl max-w-md w-full p-6 shadow-xl">
            <h3 className="font-bold text-slate-900 mb-1">Settle Security Deposit (RES-5)</h3>
            <p className="text-xs text-slate-500 mb-4">Resident: <strong>{settleTarget.residentId?.name}</strong></p>
            <form onSubmit={handleFinalizeSettlement} className="space-y-3">
              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label className="text-[11px] font-medium text-slate-700">Notice Days</label>
                  <input type="number" min="0" className="w-full mt-1 px-2.5 py-1.5 border rounded-lg text-xs" value={settleForm.noticeGivenDays} onChange={(e) => setSettleForm({ ...settleForm, noticeGivenDays: e.target.value })} />
                </div>
                <div>
                  <label className="text-[11px] font-medium text-slate-700">Electricity (₹)</label>
                  <input type="number" min="0" className="w-full mt-1 px-2.5 py-1.5 border rounded-lg text-xs" value={settleForm.electricityRupees} onChange={(e) => setSettleForm({ ...settleForm, electricityRupees: e.target.value })} />
                </div>
                <div>
                  <label className="text-[11px] font-medium text-slate-700">Damage (₹)</label>
                  <input type="number" min="0" className="w-full mt-1 px-2.5 py-1.5 border rounded-lg text-xs" value={settleForm.damageRupees} onChange={(e) => setSettleForm({ ...settleForm, damageRupees: e.target.value })} />
                </div>
              </div>
              <button
                type="button"
                onClick={() => settleTarget.residentId?._id && fetchSettlementPreview(settleTarget.residentId._id)}
                className="text-xs font-semibold text-indigo-600 hover:underline"
              >
                Recalculate Preview
              </button>
              {settlePreview && (
                <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 text-xs space-y-1">
                  <div className="flex justify-between"><span>Deposit Held</span><span className="font-semibold">{formatINR(settlePreview.calculation.depositHeldPaise)}</span></div>
                  <div className="flex justify-between text-rose-600"><span>Unpaid Invoices</span><span>-{formatINR(settlePreview.calculation.unpaidInvoicesPaise)}</span></div>
                  <div className="flex justify-between text-rose-600"><span>Notice Shortfall ({settlePreview.calculation.noticeShortfallDays}d)</span><span>-{formatINR(settlePreview.calculation.noticeShortfallPaise)}</span></div>
                  <div className="flex justify-between text-rose-600"><span>Electricity + Damage</span><span>-{formatINR(settlePreview.calculation.unpaidElectricityPaise + settlePreview.calculation.damagePaise)}</span></div>
                  <div className="border-t pt-1 mt-1 flex justify-between font-bold text-sm text-emerald-700">
                    <span>Refund Payable</span>
                    <span>{formatINR(settlePreview.calculation.refundPaise)}</span>
                  </div>
                </div>
              )}
              <input placeholder="Inspection note" className="w-full px-3 py-2 border rounded-lg text-xs" value={settleForm.inspectionNote} onChange={(e) => setSettleForm({ ...settleForm, inspectionNote: e.target.value })} />
              <input placeholder="Refund / Settlement Ref (optional)" className="w-full px-3 py-2 border rounded-lg text-xs" value={settleForm.settlementRef} onChange={(e) => setSettleForm({ ...settleForm, settlementRef: e.target.value })} />
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setSettleTarget(null)} className="px-4 py-2 text-xs border rounded-lg">Cancel</button>
                <button type="submit" className="px-4 py-2 text-xs bg-indigo-600 text-white rounded-lg font-semibold">Confirm Settlement</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Add Expense Modal */}
      {showExpense && (
        <div className="fixed inset-0 bg-slate-900/40 z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl max-w-sm w-full p-6 shadow-xl">
            <h3 className="font-bold text-slate-900 mb-3">Record Expense (BIL-7)</h3>
            <form onSubmit={handleAddExpense} className="space-y-3">
              <select className="w-full px-3 py-2 border rounded-lg text-sm" value={expForm.category} onChange={(e) => setExpForm({ ...expForm, category: e.target.value })}>
                <option value="electricity">Electricity</option>
                <option value="water">Water</option>
                <option value="food">Food / Groceries</option>
                <option value="salary">Staff Salary</option>
                <option value="maintenance">Maintenance</option>
                <option value="internet">Internet</option>
                <option value="rent">Rent / Lease</option>
                <option value="other">Other</option>
              </select>
              <input required placeholder="Description" className="w-full px-3 py-2 border rounded-lg text-sm" value={expForm.description} onChange={(e) => setExpForm({ ...expForm, description: e.target.value })} />
              <input type="number" required placeholder="Amount (₹)" className="w-full px-3 py-2 border rounded-lg text-sm" value={expForm.amountRupees} onChange={(e) => setExpForm({ ...expForm, amountRupees: e.target.value })} />
              <div className="space-y-1.5">
                <label className="block text-[11px] font-medium text-slate-600">
                  Bill Photo / Receipt (PNG, JPG, JPEG, PDF — max 2 MB, optional)
                </label>
                <input
                  type="file"
                  accept="image/png,image/jpeg,application/pdf"
                  onChange={(e) => handleExpenseFileSelect(e.target.files?.[0] || null)}
                  className="w-full text-xs text-slate-600"
                />
                {expForm.billFileName && (
                  <div className="text-[11px] text-emerald-700 font-medium">
                    Attached: {expForm.billFileName}
                  </div>
                )}
                <input
                  placeholder="Or paste bill URL"
                  className="w-full px-3 py-1.5 border rounded-lg text-xs"
                  value={expForm.billFile.startsWith("data:") ? "" : expForm.billFile}
                  onChange={(e) => setExpForm({ ...expForm, billFile: e.target.value, billFileName: "" })}
                />
              </div>
              <div className="flex justify-end gap-2">
                <button type="button" onClick={() => setShowExpense(false)} className="px-4 py-2 text-xs border rounded-lg">Cancel</button>
                <button type="submit" className="px-4 py-2 text-xs bg-indigo-600 text-white rounded-lg font-semibold">Record</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Printable Receipt Modal (BIL-6) */}
      {receipt && (
        <div className="fixed inset-0 bg-slate-900/50 z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl max-w-md w-full p-6 shadow-2xl">
            <div className="border-b pb-4 mb-4 flex justify-between items-start">
              <div>
                <div className="text-xs uppercase font-bold text-indigo-600">Payment Receipt</div>
                <div className="text-lg font-bold text-slate-900">{receipt.hostelId?.name || "Hostel"}</div>
                <div className="text-xs text-slate-500">{receipt.hostelId?.address} {receipt.hostelId?.city}</div>
              </div>
              <div className="text-right">
                <div className="font-mono text-sm font-bold">{receipt.receiptNumber}</div>
                <div className="text-xs text-slate-500">{formatDate(receipt.paidAt)}</div>
              </div>
            </div>
            <div className="space-y-2 text-sm">
              <div className="flex justify-between"><span className="text-slate-500">Received From</span><span className="font-semibold">{receipt.residentId?.name}</span></div>
              <div className="flex justify-between"><span className="text-slate-500">Payment Mode</span><span className="uppercase font-medium">{receipt.mode}</span></div>
              <div className="flex justify-between"><span className="text-slate-500">Reference</span><span className="font-mono text-xs">{receipt.reference || "—"}</span></div>
              <div className="border-t pt-2 mt-2 flex justify-between text-base font-bold">
                <span>Amount Paid</span>
                <span className="text-emerald-700">{formatINR(receipt.amountPaise)}</span>
              </div>
            </div>
            <div className="no-print flex justify-end gap-2 mt-6">
              <button onClick={() => setReceipt(null)} className="px-4 py-2 text-xs border rounded-lg">Close</button>
              <button onClick={() => window.print()} className="px-4 py-2 text-xs bg-indigo-600 text-white rounded-lg font-semibold inline-flex items-center gap-1">
                <Printer className="w-3.5 h-3.5" /> Print / Save PDF
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Bill Preview Modal (BIL-7) */}
      {billPreview && (
        <div className="fixed inset-0 bg-slate-900/60 z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl max-w-3xl w-full max-h-[90vh] flex flex-col shadow-xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <h3 className="font-bold text-slate-900 text-sm truncate">
                  Bill Attachment — {billPreview.expense.description}
                </h3>
                <p className="text-[11px] text-slate-500 capitalize">
                  {billPreview.expense.category} · {formatINR(billPreview.expense.amountPaise)} · {formatDate(billPreview.expense.date)}
                </p>
              </div>
              <button
                type="button"
                onClick={closeBillPreview}
                aria-label="Close bill preview"
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 overflow-auto bg-slate-100 p-4 flex items-center justify-center min-h-[300px]">
              {billPreview.mime === "application/pdf" ? (
                <iframe
                  src={billPreview.url}
                  title="Expense Bill PDF"
                  className="w-full h-[65vh] rounded border border-slate-200 bg-white"
                />
              ) : (
                <img
                  src={billPreview.url}
                  alt={`Bill for ${billPreview.expense.description}`}
                  className="max-w-full max-h-[65vh] rounded shadow-sm object-contain bg-white"
                />
              )}
            </div>

            <div className="px-5 py-3 border-t border-slate-200 flex flex-wrap justify-end gap-2 bg-white">
              <a
                href={billPreview.url}
                download={billPreview.filename}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold rounded-lg"
              >
                <Download className="w-3.5 h-3.5" /> Download
              </a>
              <button
                type="button"
                onClick={closeBillPreview}
                className="px-4 py-2 text-xs font-medium border border-slate-300 rounded-lg hover:bg-slate-50"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Waive Dues Modal */}
      {waiveTarget && (
        <div className="fixed inset-0 bg-slate-900/40 z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl max-w-sm w-full p-6 shadow-xl">
            <div className="flex justify-between items-center mb-3">
              <h3 className="font-bold text-slate-900">Waive Dues</h3>
              <button onClick={() => setWaiveTarget(null)}><X className="w-4 h-4" /></button>
            </div>
            <p className="text-xs text-slate-500 mb-3">
              Invoice <strong>{waiveTarget.invoiceNumber}</strong> ({waiveTarget.residentId?.name}). Amounts above the hostel waiver limit require the Owner role.
            </p>
            <form onSubmit={handleWaiveInvoice} className="space-y-3">
              <div>
                <label className="text-xs font-medium text-slate-700">Waiver Amount (₹) *</label>
                <input type="number" min="1" step="1" required className="w-full mt-1 px-3 py-2 border rounded-lg text-sm" value={waiveAmount} onChange={(e) => setWaiveAmount(e.target.value)} />
              </div>
              <div>
                <label className="text-xs font-medium text-slate-700">Reason *</label>
                <textarea rows={2} required minLength={3} placeholder="e.g. Goodwill discount" className="w-full mt-1 px-3 py-2 border rounded-lg text-sm" value={waiveReason} onChange={(e) => setWaiveReason(e.target.value)} />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setWaiveTarget(null)} className="px-4 py-2 text-xs border rounded-lg">Cancel</button>
                <button type="submit" className="px-4 py-2 text-xs bg-amber-600 text-white rounded-lg font-semibold">Apply Waiver</button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
