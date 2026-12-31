"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import QRCode from "qrcode";
import {
  AlertCircle,
  Bell,
  Calendar,
  Check,
  CreditCard,
  FileText,
  Home,
  Image as ImageIcon,
  Printer,
  Utensils,
  X,
} from "lucide-react";
import { apiFetch, formatDate, formatINR, formatDateTime, formatHour12Hour, formatTime12Hour, AuthUser } from "@/lib/api";

declare global {
  interface Window {
    Razorpay?: any;
  }
}

interface ResidentProfile {
  _id: string;
  name: string;
  phone: string;
  qrCode?: string;
  status?: string;
  depositHeldPaise?: number;
  openDuesPaise?: number;
  hostelId?: { _id?: string; name?: string; code?: string; curfewTime?: string; mealOptOutCutoffHour?: number };
  currentRoomId?: { number?: string; floor?: number; baseRentPaise?: number; sharing?: number };
  currentBedId?: { label?: string; status?: string };
}

interface InvoiceRow {
  _id: string;
  invoiceNumber: string;
  period: string;
  type?: string;
  totalPaise: number;
  lateFeePaise?: number;
  paidPaise: number;
  dueAt?: string;
  status: string;
}

interface Receipt {
  _id: string;
  receiptNumber: string;
  amountPaise: number;
  mode: string;
  paidAt: string;
  reference?: string;
  razorpayPaymentId?: string;
  razorpayOrderId?: string;
  status: string;
  hostelId?: { name?: string; address?: string; city?: string };
  allocations: Array<{
    appliedPaise?: number;
    invoice?: { invoiceNumber: string; period: string; totalPaise: number; paidPaise: number; status: string } | null;
  }>;
}

interface ComplaintHistoryItem {
  status: string;
  note: string;
  byName: string;
  at: string;
}

interface ComplaintRow {
  _id: string;
  title: string;
  description?: string;
  category: string;
  priority?: string;
  status: string;
  dueAt?: string;
  photoUrl?: string;
  history?: ComplaintHistoryItem[];
}

interface LeaveRow {
  _id: string;
  from: string;
  to: string;
  reason: string;
  destination?: string;
  status: string;
  rejectionReason?: string;
  guardianNotified?: boolean;
}

interface NoticeRow {
  _id: string;
  title: string;
  body: string;
  audienceType?: string;
  audienceValue?: string;
  pinned?: boolean;
  isRead?: boolean;
  createdAt: string;
}

interface MenuDay {
  day: string;
  breakfast: string;
  lunch: string;
  dinner: string;
}

interface WeeklyMenuData {
  _id: string;
  weekStart: string;
  days: MenuDay[];
}

interface MealOptOutRow {
  _id: string;
  date: string;
  meal: "breakfast" | "lunch" | "dinner";
}

function getTomorrowLocal(): string {
  const now = new Date();
  const t = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, "0")}-${String(t.getDate()).padStart(2, "0")}`;
}

export function ResidentPortalView({ user }: { user: AuthUser }) {
  const [profile, setProfile] = useState<ResidentProfile | null>(null);
  const [qrDataUrl, setQrDataUrl] = useState<string>("");
  const [invoices, setInvoices] = useState<InvoiceRow[]>([]);
  const [receipts, setReceipts] = useState<Receipt[]>([]);
  const [activeReceipt, setActiveReceipt] = useState<Receipt | null>(null);
  const [complaints, setComplaints] = useState<ComplaintRow[]>([]);
  const [leaves, setLeaves] = useState<LeaveRow[]>([]);
  const [notices, setNotices] = useState<NoticeRow[]>([]);
  const [menu, setMenu] = useState<WeeklyMenuData | null>(null);
  const [optOuts, setOptOuts] = useState<MealOptOutRow[]>([]);
  const [cutoffHour, setCutoffHour] = useState<number>(20);
  const [optOutDate, setOptOutDate] = useState<string>(getTomorrowLocal());

  const [msg, setMsg] = useState("");
  const [msgType, setMsgType] = useState<"success" | "error">("success");

  const [compTitle, setCompTitle] = useState("");
  const [compDesc, setCompDesc] = useState("");
  const [compCat, setCompCat] = useState("wifi");
  const [compPriority, setCompPriority] = useState<"low" | "medium" | "high">("medium");
  const [compPhoto, setCompPhoto] = useState("");
  const [leaveForm, setLeaveForm] = useState({ from: "", to: "", reason: "", destination: "" });

  const [payingId, setPayingId] = useState<string | null>(null);
  const [paymentBusy, setPaymentBusy] = useState(false);
  const scriptPromise = useRef<Promise<void> | null>(null);

  const showMsg = (text: string, type: "success" | "error" = "success") => {
    setMsg(text);
    setMsgType(type);
  };

  const load = useCallback(() => {
    Promise.all([
      apiFetch<{ residents: ResidentProfile[] }>("/residents"),
      apiFetch<{ invoices: InvoiceRow[] }>("/invoices"),
      apiFetch<{ payments: Receipt[] }>("/payments"),
      apiFetch<{ complaints: ComplaintRow[] }>("/complaints"),
      apiFetch<{ leaves: LeaveRow[] }>("/leaves"),
      apiFetch<{ notices: NoticeRow[] }>("/notices"),
      apiFetch<{ menu: WeeklyMenuData | null; optOuts: MealOptOutRow[]; cutoffHour?: number }>("/menu").catch(() => ({
        menu: null,
        optOuts: [],
        cutoffHour: 20,
      })),
    ])
      .then(([r, i, p, c, l, n, m]) => {
        setProfile(r.residents?.[0] || null);
        setInvoices(i.invoices || []);
        setReceipts(p.payments || []);
        setComplaints(c.complaints || []);
        setLeaves(l.leaves || []);
        setNotices(n.notices || []);
        setMenu(m.menu || null);
        setOptOuts(m.optOuts || []);
        if (typeof m.cutoffHour === "number") setCutoffHour(m.cutoffHour);
      })
      .catch((err) => {
        showMsg(err instanceof Error ? err.message : "Failed to load resident data", "error");
      });
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  // Generate actual scannable QR code from the resident's unique gate-pass code
  useEffect(() => {
    const code = profile?.qrCode?.trim();
    if (!code) {
      setQrDataUrl("");
      return;
    }
    let active = true;
    QRCode.toDataURL(code, {
      width: 220,
      margin: 1,
      errorCorrectionLevel: "M",
      color: { dark: "#1e1b4b", light: "#ffffff" },
    })
      .then((url) => {
        if (active) setQrDataUrl(url);
      })
      .catch(() => {
        if (active) setQrDataUrl("");
      });
    return () => {
      active = false;
    };
  }, [profile?.qrCode]);

  const hostelId = profile?.hostelId?._id || user.hostelIds?.[0] || "";
  const totalOutstandingPaise = invoices.reduce(
    (sum, inv) => sum + Math.max(0, inv.totalPaise + (inv.lateFeePaise || 0) - inv.paidPaise),
    0
  );
  const monthlyRentPaise = profile?.currentRoomId?.baseRentPaise ?? 0;

  const loadRazorpayScript = () => {
    if (typeof window === "undefined") return Promise.reject(new Error("Razorpay Checkout requires a browser"));
    if (window.Razorpay) return Promise.resolve();
    if (!scriptPromise.current) {
      scriptPromise.current = new Promise((resolve, reject) => {
        const existing = document.querySelector<HTMLScriptElement>(
          'script[src="https://checkout.razorpay.com/v1/checkout.js"]'
        );
        if (existing) {
          existing.addEventListener("load", () => resolve(), { once: true });
          existing.addEventListener("error", () => reject(new Error("Could not load Razorpay Checkout")), { once: true });
          return;
        }
        const script = document.createElement("script");
        script.src = "https://checkout.razorpay.com/v1/checkout.js";
        script.async = true;
        script.onload = () => resolve();
        script.onerror = () => reject(new Error("Could not load Razorpay Checkout"));
        document.body.appendChild(script);
      });
    }
    return scriptPromise.current;
  };

  const payNow = async (inv: InvoiceRow) => {
    if (paymentBusy) return;
    setPayingId(inv._id);
    setPaymentBusy(true);
    showMsg("Opening Razorpay Checkout...", "success");
    try {
      await loadRazorpayScript();
      if (!window.Razorpay) throw new Error("Razorpay Checkout is unavailable");

      const order = await apiFetch<{
        orderId: string;
        amountPaise: number;
        currency: string;
        keyId: string;
        description: string;
        prefill: { name: string; contact: string; email?: string };
      }>("/payments/create-order", {
        method: "POST",
        body: JSON.stringify({ invoiceId: inv._id }),
      });

      const rzp = new window.Razorpay({
        key: order.keyId,
        order_id: order.orderId,
        amount: order.amountPaise,
        currency: order.currency,
        name: profile?.hostelId?.name || "Hostel Management",
        description: order.description,
        prefill: order.prefill,
        notes: { invoiceId: inv._id },
        theme: { color: "#4f46e5" },
        modal: {
          ondismiss: () => {
            showMsg("Payment cancelled or closed. No balance was updated.", "error");
            setPayingId(null);
            setPaymentBusy(false);
          },
        },
        handler: async (response: any) => {
          showMsg("Verifying payment signature with server...", "success");
          setPaymentBusy(true);
          try {
            const result = await apiFetch<{ receiptNumber: string }>("/payments/verify", {
              method: "POST",
              body: JSON.stringify({
                razorpay_order_id: response.razorpay_order_id,
                razorpay_payment_id: response.razorpay_payment_id,
                razorpay_signature: response.razorpay_signature,
              }),
            });
            showMsg(`Payment verified! Receipt ${result.receiptNumber} issued.`, "success");
            load();
          } catch (err) {
            showMsg(err instanceof Error ? err.message : "Payment verification failed", "error");
          } finally {
            setPayingId(null);
            setPaymentBusy(false);
          }
        },
      });

      rzp.on("payment.failed", () => {
        showMsg("Payment failed. No balance was updated.", "error");
        setPayingId(null);
        setPaymentBusy(false);
      });
      rzp.open();
    } catch (err) {
      showMsg(err instanceof Error ? err.message : "Could not start payment", "error");
      setPayingId(null);
      setPaymentBusy(false);
    }
  };

  const viewReceipt = async (receiptId: string) => {
    try {
      const data = await apiFetch<{ receipt: Receipt }>(`/payments/${receiptId}/receipt`);
      setActiveReceipt(data.receipt);
    } catch (err) {
      showMsg(err instanceof Error ? err.message : "Failed to load receipt", "error");
    }
  };

  const handlePhotoSelect = (file: File | null) => {
    if (!file) return;
    if (!["image/png", "image/jpeg", "image/webp"].includes(file.type)) {
      showMsg("Only PNG, JPEG, or WebP images are allowed for complaint photos.", "error");
      return;
    }
    if (file.size > 1_000_000) {
      showMsg("Complaint photo must be smaller than 1 MB.", "error");
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") setCompPhoto(reader.result);
    };
    reader.readAsDataURL(file);
  };

  const raiseComplaint = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch("/complaints", {
        method: "POST",
        body: JSON.stringify({
          hostelId,
          title: compTitle.trim(),
          description: (compDesc || compTitle).trim(),
          category: compCat,
          priority: compPriority,
          photoUrl: compPhoto || undefined,
        }),
      });
      setCompTitle("");
      setCompDesc("");
      setCompPhoto("");
      showMsg("Complaint submitted successfully!", "success");
      load();
    } catch (err) {
      showMsg(err instanceof Error ? err.message : "Failed to raise complaint", "error");
    }
  };

  const requestLeave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!leaveForm.from || !leaveForm.to) {
      showMsg("Please select both start and end dates.", "error");
      return;
    }
    if (leaveForm.to < leaveForm.from) {
      showMsg("End date must be on or after the start date.", "error");
      return;
    }
    try {
      await apiFetch("/leaves", {
        method: "POST",
        body: JSON.stringify({
          hostelId,
          from: leaveForm.from,
          to: leaveForm.to,
          reason: leaveForm.reason.trim(),
          destination: leaveForm.destination.trim() || undefined,
        }),
      });
      setLeaveForm({ from: "", to: "", reason: "", destination: "" });
      showMsg("Leave request submitted for warden approval.", "success");
      load();
    } catch (err) {
      showMsg(err instanceof Error ? err.message : "Failed to submit leave request", "error");
    }
  };

  const optOutMeal = async (meal: "breakfast" | "lunch" | "dinner") => {
    try {
      await apiFetch("/menu/opt-out", {
        method: "POST",
        body: JSON.stringify({ hostelId, date: optOutDate, meal }),
      });
      showMsg(`Opted out of ${meal} on ${formatDate(optOutDate)}.`, "success");
      load();
    } catch (err) {
      showMsg(err instanceof Error ? err.message : "Opt-out failed", "error");
    }
  };

  const cancelOptOut = async (id: string, meal: string, date: string) => {
    try {
      await apiFetch(`/menu/opt-out/${id}`, { method: "DELETE" });
      showMsg(`Cancelled opt-out for ${meal} on ${formatDate(date)}.`, "success");
      load();
    } catch (err) {
      showMsg(err instanceof Error ? err.message : "Failed to cancel opt-out", "error");
    }
  };

  const markNoticeRead = async (noticeId: string) => {
    try {
      await apiFetch(`/notices/${noticeId}/read`, { method: "POST" });
      showMsg("Notice acknowledged as read.", "success");
      load();
    } catch (err) {
      showMsg(err instanceof Error ? err.message : "Failed to acknowledge notice", "error");
    }
  };

  const formatCutoff = formatHour12Hour(cutoffHour);

  return (
    <div className="max-w-4xl mx-auto space-y-5">
      {msg && (
        <div
          role={msgType === "error" ? "alert" : "status"}
          className={`p-3 border rounded-xl text-sm flex justify-between items-center gap-2 no-print ${
            msgType === "error"
              ? "bg-rose-50 text-rose-800 border-rose-200"
              : "bg-emerald-50 text-emerald-800 border-emerald-200"
          }`}
        >
          <span>{msg}</span>
          <button onClick={() => setMsg("")} aria-label="Dismiss message">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Digital Scannable QR Gate Pass */}
      <div className="bg-gradient-to-r from-indigo-600 to-indigo-800 rounded-2xl p-6 text-white flex flex-col sm:flex-row items-center justify-between gap-4 shadow-md no-print">
        <div className="text-center sm:text-left">
          <div className="text-indigo-200 text-xs uppercase font-semibold tracking-wider">
            Resident Gate Pass · {profile?.hostelId?.name || "Hostel"}
          </div>
          <h2 className="text-2xl font-bold mt-1">{profile?.name || user.name}</h2>
          <p className="text-indigo-100 text-sm mt-1">
            Room {profile?.currentRoomId?.number || "—"} (Floor {profile?.currentRoomId?.floor ?? "—"}) · Bed{" "}
            {profile?.currentBedId?.label || "—"}
          </p>
          <p className="text-indigo-200 text-xs mt-1">
            Curfew: {formatTime12Hour(profile?.hostelId?.curfewTime || "22:30")} · Status:{" "}
            <span className="capitalize font-semibold">{(profile?.status || "active").replace("_", " ")}</span>
          </p>
        </div>
        <div className="bg-white text-slate-900 rounded-xl p-3 text-center shadow shrink-0">
          {qrDataUrl ? (
            <img
              src={qrDataUrl}
              alt={`Gate pass QR code for ${profile?.qrCode}`}
              className="w-28 h-28 mx-auto rounded"
            />
          ) : (
            <div className="w-28 h-28 flex items-center justify-center text-xs text-slate-400">
              Generating QR...
            </div>
          )}
          <div className="font-mono text-xs font-bold mt-1.5 tracking-wide">
            {profile?.qrCode || "—"}
          </div>
        </div>
      </div>

      {/* Stay & Financial Summary */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 no-print">
        <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm">
          <div className="text-[11px] font-semibold uppercase text-slate-500 flex items-center gap-1">
            <Home className="w-3.5 h-3.5 text-indigo-600" /> Monthly Rent
          </div>
          <div className="text-xl font-bold text-slate-900 mt-1">
            {monthlyRentPaise > 0 ? formatINR(monthlyRentPaise) : "—"}
          </div>
        </div>
        <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm">
          <div className="text-[11px] font-semibold uppercase text-slate-500">Outstanding Dues</div>
          <div className={`text-xl font-bold mt-1 ${totalOutstandingPaise > 0 ? "text-rose-600" : "text-emerald-700"}`}>
            {formatINR(totalOutstandingPaise)}
          </div>
        </div>
        <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm">
          <div className="text-[11px] font-semibold uppercase text-slate-500">Deposit Held</div>
          <div className="text-xl font-bold text-slate-900 mt-1">
            {formatINR(profile?.depositHeldPaise ?? 0)}
          </div>
        </div>
        <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm">
          <div className="text-[11px] font-semibold uppercase text-slate-500">Next Cutoff</div>
          <div className="text-xl font-bold text-slate-900 mt-1">{formatCutoff}</div>
          <div className="text-[10px] text-slate-400">Mess opt-out (evening before)</div>
        </div>
      </div>

      {/* Dues & Rent */}
      <div className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm no-print">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
          <h3 className="font-bold text-slate-900 text-sm flex items-center gap-2">
            <CreditCard className="w-4 h-4 text-indigo-600" /> My Rent Invoices
          </h3>
          <span className="text-[11px] text-slate-500">
            Online payments finalize only after verified gateway confirmation / webhook.
          </span>
        </div>
        <div className="divide-y divide-slate-100">
          {invoices.length === 0 && (
            <p className="text-xs text-slate-500 py-3">No invoices generated yet.</p>
          )}
          {invoices.map((inv) => {
            const lateFee = inv.lateFeePaise || 0;
            const isReversed = inv.status === "reversed";
            const due = isReversed ? 0 : Math.max(0, inv.totalPaise + lateFee - inv.paidPaise);
            return (
              <div key={inv._id} className={`py-3 flex flex-wrap items-center justify-between gap-3 ${isReversed ? "opacity-60" : ""}`}>
                <div>
                  <div className="text-sm font-semibold">
                    {inv.invoiceNumber} ({inv.period})
                    {inv.dueAt && (
                      <span className="ml-2 text-[11px] font-normal text-slate-500">
                        Due {formatDate(inv.dueAt)}
                      </span>
                    )}
                  </div>
                  <div className="text-xs text-slate-500">
                    Total {formatINR(inv.totalPaise)}
                    {!isReversed && lateFee > 0 && <span className="text-rose-600"> + {formatINR(lateFee)} late fee</span>}
                    {" · "}Paid {formatINR(inv.paidPaise)}
                    {!isReversed && due > 0 && <span className="text-rose-700 font-semibold"> · Balance {formatINR(due)}</span>}
                  </div>
                </div>
                {isReversed ? (
                  <span className="px-2.5 py-1 bg-slate-100 text-slate-600 border border-slate-200 text-xs font-semibold rounded-full">
                    Reversed
                  </span>
                ) : due > 0 ? (
                  <button
                    onClick={() => payNow(inv)}
                    disabled={payingId === inv._id || paymentBusy}
                    className="px-3.5 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold rounded-lg disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    {payingId === inv._id ? "Processing..." : `Pay ${formatINR(due)}`}
                  </button>
                ) : (
                  <span className="px-2.5 py-1 bg-emerald-50 text-emerald-700 text-xs font-semibold rounded-full">
                    Paid
                  </span>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* Payment Receipts */}
      <div className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm no-print">
        <h3 className="font-bold text-slate-900 text-sm mb-3 flex items-center gap-2">
          <FileText className="w-4 h-4 text-indigo-600" /> Payment Receipts
        </h3>
        {receipts.length === 0 ? (
          <p className="text-xs text-slate-500">No payments received yet.</p>
        ) : (
          <div className="divide-y divide-slate-100">
            {receipts.map((receipt) => (
              <div key={receipt._id} className="py-3 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="text-sm font-semibold font-mono">{receipt.receiptNumber}</div>
                  <div className="text-xs text-slate-500">
                    {formatDateTime(receipt.paidAt)} · {formatINR(receipt.amountPaise)} · {receipt.mode.toUpperCase()}
                  </div>
                  <div className="mt-0.5 text-xs text-slate-600">
                    {receipt.allocations
                      ?.map((allocation) => allocation.invoice?.invoiceNumber)
                      .filter(Boolean)
                      .join(", ")}
                    {receipt.razorpayPaymentId && (
                      <span className="ml-2 font-mono text-[11px] text-slate-500">{receipt.razorpayPaymentId}</span>
                    )}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <span className={`px-2.5 py-1 text-xs font-semibold rounded-full capitalize ${
                    receipt.status === "captured"
                      ? "bg-emerald-50 text-emerald-700"
                      : "bg-slate-200 text-slate-700"
                  }`}>
                    {receipt.status}
                  </span>
                  <button
                    onClick={() => viewReceipt(receipt._id)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold border border-slate-300 rounded-lg hover:bg-slate-50"
                  >
                    <Printer className="w-3.5 h-3.5" /> View / PDF
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Weekly Mess Menu & Meal Opt-out */}
      <div className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm space-y-4 no-print">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="font-bold text-slate-900 text-sm flex items-center gap-2">
            <Utensils className="w-4 h-4 text-indigo-600" /> Weekly Mess Menu &amp; Meal Opt-Out
          </h3>
          <span className="text-[11px] font-medium px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700">
            Cutoff: {formatCutoff} evening prior
          </span>
        </div>

        {menu ? (
          <div className="overflow-x-auto border border-slate-100 rounded-lg">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 text-slate-500 uppercase">
                <tr>
                  <th className="text-left px-3 py-2">Day</th>
                  <th className="text-left px-3 py-2">Breakfast</th>
                  <th className="text-left px-3 py-2">Lunch</th>
                  <th className="text-left px-3 py-2">Dinner</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {menu.days.map((d) => (
                  <tr key={d.day}>
                    <td className="px-3 py-2 font-semibold text-indigo-700">{d.day}</td>
                    <td className="px-3 py-2">{d.breakfast || "—"}</td>
                    <td className="px-3 py-2">{d.lunch || "—"}</td>
                    <td className="px-3 py-2">{d.dinner || "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="text-xs text-slate-500">No weekly mess menu published by the Warden yet.</p>
        )}

        <div className="border-t pt-3 space-y-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <label className="text-xs font-medium text-slate-700">Opt-out date:</label>
            <input
              type="date"
              min={getTomorrowLocal()}
              value={optOutDate}
              onChange={(e) => setOptOutDate(e.target.value)}
              className="px-2.5 py-1 border rounded-lg text-xs"
            />
          </div>
          <div className="flex flex-wrap gap-2">
            {(["breakfast", "lunch", "dinner"] as const).map((m) => {
              const existing = optOuts.find((o) => o.date === optOutDate && o.meal === m);
              return existing ? (
                <button
                  key={m}
                  onClick={() => cancelOptOut(existing._id, m, optOutDate)}
                  className="px-3 py-1.5 bg-amber-50 border border-amber-300 text-amber-800 rounded-lg text-xs font-semibold capitalize"
                >
                  ✓ Skipped {m} (Cancel)
                </button>
              ) : (
                <button
                  key={m}
                  onClick={() => optOutMeal(m)}
                  className="px-3 py-1.5 border border-slate-300 hover:border-indigo-500 rounded-lg text-xs font-medium capitalize"
                >
                  Skip {m}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Complaints & Leave Forms */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-5 no-print">
        <div className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm">
          <h3 className="font-bold text-slate-900 text-sm mb-3 flex items-center gap-2">
            <AlertCircle className="w-4 h-4 text-rose-500" /> Raise Complaint (OPS-1)
          </h3>
          <form onSubmit={raiseComplaint} className="space-y-2.5">
            <div className="grid grid-cols-2 gap-2">
              <select className="px-2.5 py-2 border rounded-lg text-xs" value={compCat} onChange={(e) => setCompCat(e.target.value)}>
                <option value="wifi">WiFi</option>
                <option value="plumbing">Plumbing</option>
                <option value="electrical">Electrical</option>
                <option value="cleaning">Cleaning</option>
                <option value="food">Food</option>
                <option value="security">Security</option>
                <option value="other">Other</option>
              </select>
              <select className="px-2.5 py-2 border rounded-lg text-xs" value={compPriority} onChange={(e) => setCompPriority(e.target.value as "low" | "medium" | "high")}>
                <option value="low">Low Priority</option>
                <option value="medium">Medium Priority</option>
                <option value="high">High Priority</option>
              </select>
            </div>
            <input required placeholder="Short title (e.g. Fan not working)" className="w-full px-3 py-2 border rounded-lg text-sm" value={compTitle} onChange={(e) => setCompTitle(e.target.value)} />
            <textarea rows={2} placeholder="Details (optional)" className="w-full px-3 py-2 border rounded-lg text-xs" value={compDesc} onChange={(e) => setCompDesc(e.target.value)} />
            <div className="space-y-1">
              <label className="text-[11px] font-medium text-slate-600 flex items-center gap-1">
                <ImageIcon className="w-3 h-3" /> Attach Photo (PNG/JPG/WebP, max 1 MB)
              </label>
              <input
                type="file"
                accept="image/png,image/jpeg,image/webp"
                onChange={(e) => handlePhotoSelect(e.target.files?.[0] || null)}
                className="w-full text-xs text-slate-600"
              />
              {compPhoto && (
                <div className="flex items-center gap-2 pt-1">
                  <img src={compPhoto} alt="Complaint preview" className="w-12 h-12 object-cover rounded border" />
                  <button type="button" onClick={() => setCompPhoto("")} className="text-xs text-rose-600 hover:underline">
                    Remove photo
                  </button>
                </div>
              )}
            </div>
            <button type="submit" className="w-full py-2 bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold rounded-lg">
              Submit Complaint
            </button>
          </form>

          <div className="mt-4 space-y-3">
            {complaints.length === 0 && (
              <p className="text-xs text-slate-500 border-t pt-2.5">No complaints raised yet.</p>
            )}
            {complaints.map((c) => (
              <div key={c._id} className="text-xs border-t pt-2.5 space-y-1.5">
                <div className="flex justify-between items-start gap-2">
                  <div>
                    <span className="font-semibold text-slate-900">{c.title}</span>
                    <span className="ml-1.5 text-[10px] uppercase text-slate-500">({c.category})</span>
                  </div>
                  <span className="font-semibold capitalize text-indigo-600 shrink-0">{c.status.replace("_", " ")}</span>
                </div>
                {c.dueAt && <div className="text-[10px] text-slate-400">SLA Due: {formatDateTime(c.dueAt)}</div>}
                {c.photoUrl && (
                  <a href={c.photoUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-[11px] text-indigo-600 hover:underline">
                    <ImageIcon className="w-3 h-3" /> View Photo
                  </a>
                )}
                {c.history && c.history.length > 0 && (
                  <div className="pl-2 border-l-2 border-slate-200 space-y-1 mt-1">
                    {c.history.map((h, idx) => (
                      <div key={idx} className="text-[10px] text-slate-500">
                        <span className="font-semibold capitalize text-slate-700">{h.status.replace("_", " ")}</span>
                        {" · "}{h.note} ({h.byName}, {formatDateTime(h.at)})
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>

        <div className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm">
          <h3 className="font-bold text-slate-900 text-sm mb-3 flex items-center gap-2">
            <Calendar className="w-4 h-4 text-indigo-600" /> Request Leave (OPS-3)
          </h3>
          <form onSubmit={requestLeave} className="space-y-2.5">
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="text-[10px] text-slate-500 font-medium">From</label>
                <input type="date" required className="w-full px-2 py-2 border rounded-lg text-xs" value={leaveForm.from} onChange={(e) => setLeaveForm({ ...leaveForm, from: e.target.value })} />
              </div>
              <div>
                <label className="text-[10px] text-slate-500 font-medium">To</label>
                <input type="date" required className="w-full px-2 py-2 border rounded-lg text-xs" value={leaveForm.to} onChange={(e) => setLeaveForm({ ...leaveForm, to: e.target.value })} />
              </div>
            </div>
            <input placeholder="Destination (optional)" className="w-full px-3 py-2 border rounded-lg text-xs" value={leaveForm.destination} onChange={(e) => setLeaveForm({ ...leaveForm, destination: e.target.value })} />
            <input required placeholder="Reason for leave" className="w-full px-3 py-2 border rounded-lg text-sm" value={leaveForm.reason} onChange={(e) => setLeaveForm({ ...leaveForm, reason: e.target.value })} />
            <button type="submit" className="w-full py-2 bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold rounded-lg">
              Send Request
            </button>
          </form>

          <div className="mt-4 space-y-2.5">
            {leaves.length === 0 && (
              <p className="text-xs text-slate-500 border-t pt-2">No leave requests submitted yet.</p>
            )}
            {leaves.map((l) => (
              <div key={l._id} className="text-xs border-t pt-2 space-y-1">
                <div className="flex justify-between gap-2">
                  <span className="font-medium">{formatDate(l.from)} → {formatDate(l.to)}</span>
                  <span className={`font-semibold capitalize ${
                    l.status === "approved" ? "text-emerald-700" : l.status === "rejected" ? "text-rose-700" : "text-indigo-600"
                  }`}>
                    {l.status}
                  </span>
                </div>
                <div className="text-[11px] text-slate-500">{l.reason}{l.destination ? ` (${l.destination})` : ""}</div>
                {l.rejectionReason && <div className="text-[11px] text-rose-600">Reason: {l.rejectionReason}</div>}
                <div className="text-[10px]">
                  Guardian alert:{" "}
                  {l.guardianNotified ? (
                    <span className="text-emerald-700 font-semibold">✓ Delivered</span>
                  ) : l.status === "pending" ? (
                    <span className="text-slate-500">Pending decision</span>
                  ) : (
                    <span className="px-1.5 py-0.5 rounded bg-amber-50 text-amber-700 font-semibold">Queued (Mock)</span>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Notices & Read Acknowledgements */}
      <div className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm no-print">
        <h3 className="font-bold text-slate-900 text-sm mb-3 flex items-center gap-2">
          <Bell className="w-4 h-4 text-amber-500" /> Hostel Notices
        </h3>
        <div className="space-y-3">
          {notices.length === 0 && (
            <p className="text-xs text-slate-500">No notices for your hostel, floor, or room.</p>
          )}
          {notices.map((n) => (
            <div key={n._id} className="p-3 bg-slate-50 rounded-lg border border-slate-100 space-y-1.5">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="font-semibold text-sm text-slate-900">
                  {n.pinned && <span className="mr-1.5 text-[10px] px-1.5 py-0.5 bg-amber-100 text-amber-800 rounded uppercase">Pinned</span>}
                  {n.title}
                </div>
                <span className="text-[10px] font-semibold uppercase px-2 py-0.5 bg-white border border-slate-200 rounded-full text-slate-600">
                  {n.audienceType || "hostel"}{n.audienceValue ? ` ${n.audienceValue}` : ""}
                </span>
              </div>
              <p className="text-xs text-slate-600">{n.body}</p>
              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <span className="text-[10px] text-slate-400">{formatDateTime(n.createdAt)}</span>
                {n.isRead ? (
                  <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700">
                    <Check className="w-3 h-3" /> Read
                  </span>
                ) : (
                  <button
                    onClick={() => markNoticeRead(n._id)}
                    className="px-2.5 py-1 text-[11px] font-semibold bg-indigo-600 text-white rounded-md hover:bg-indigo-700"
                  >
                    Mark as Read
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Printable Numbered PDF Receipt Modal */}
      {activeReceipt && (
        <div className="fixed inset-0 bg-slate-900/50 z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl max-w-md w-full p-6 shadow-2xl">
            <div className="border-b pb-4 mb-4 flex justify-between items-start gap-2">
              <div>
                <div className="text-xs uppercase font-bold text-indigo-600">Payment Receipt</div>
                <div className="text-lg font-bold text-slate-900">
                  {activeReceipt.hostelId?.name || profile?.hostelId?.name || "Hostel"}
                </div>
                <div className="text-xs text-slate-500">
                  {activeReceipt.hostelId?.address || ""} {activeReceipt.hostelId?.city || ""}
                </div>
              </div>
              <div className="text-right">
                <div className="font-mono text-sm font-bold">{activeReceipt.receiptNumber}</div>
                <div className="text-xs text-slate-500">{formatDateTime(activeReceipt.paidAt)}</div>
              </div>
            </div>
            <div className="space-y-2 text-sm">
              <div className="flex justify-between">
                <span className="text-slate-500">Resident</span>
                <span className="font-semibold">{profile?.name || user.name}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Payment Mode</span>
                <span className="uppercase font-medium">{activeReceipt.mode}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Reference</span>
                <span className="font-mono text-xs">{activeReceipt.razorpayPaymentId || activeReceipt.reference || "—"}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Invoices</span>
                <span className="font-mono text-xs">
                  {activeReceipt.allocations?.map((a) => a.invoice?.invoiceNumber).filter(Boolean).join(", ") || "—"}
                </span>
              </div>
              <div className="border-t pt-2 mt-2 flex justify-between text-base font-bold">
                <span>Amount Paid</span>
                <span className="text-emerald-700">{formatINR(activeReceipt.amountPaise)}</span>
              </div>
            </div>
            <div className="no-print flex justify-end gap-2 mt-6">
              <button onClick={() => setActiveReceipt(null)} className="px-4 py-2 text-xs border rounded-lg">
                Close
              </button>
              <button
                onClick={() => window.print()}
                className="px-4 py-2 text-xs bg-indigo-600 text-white rounded-lg font-semibold inline-flex items-center gap-1"
              >
                <Printer className="w-3.5 h-3.5" /> Print / Save PDF
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
