"use client";

import { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import { Building2, CheckCircle2, CreditCard, ShieldCheck } from "lucide-react";
import { API_BASE, formatDate, formatINR } from "@/lib/api";

interface PublicInvoicePayload {
  invoice: {
    _id: string;
    invoiceNumber: string;
    period: string;
    status: string;
    lines: Array<{ label: string; category: string; amountPaise: number }>;
    totalPaise: number;
    lateFeePaise: number;
    paidPaise: number;
    duePaise: number;
    dueAt: string;
  };
  hostel: { name: string; city?: string; address?: string };
  resident: { name: string; phoneMasked: string };
  razorpayConfigured: boolean;
  expiresAt: string;
}

declare global {
  interface Window {
    Razorpay?: any;
  }
}

export default function PublicPaymentPage() {
  const params = useParams<{ token: string }>();
  const token = params?.token ? String(params.token) : "";
  const [data, setData] = useState<PublicInvoicePayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [paying, setPaying] = useState(false);
  const [receiptNumber, setReceiptNumber] = useState("");

  useEffect(() => {
    if (!token) return;
    setLoading(true);
    fetch(`${API_BASE}/public/pay/${encodeURIComponent(token)}`)
      .then(async (res) => {
        const json = await res.json();
        if (!res.ok) throw new Error(json.error || "Invalid or expired payment link.");
        setData(json);
      })
      .catch((err) => setError(err instanceof Error ? err.message : "Could not load invoice."))
      .finally(() => setLoading(false));
  }, [token]);

  const loadRazorpayScript = () =>
    new Promise<boolean>((resolve) => {
      if (window.Razorpay) return resolve(true);
      const script = document.createElement("script");
      script.src = "https://checkout.razorpay.com/v1/checkout.js";
      script.onload = () => resolve(true);
      script.onerror = () => resolve(false);
      document.body.appendChild(script);
    });

  const handlePayNow = async () => {
    if (!data || !token) return;
    setError("");
    setPaying(true);
    try {
      const ok = await loadRazorpayScript();
      if (!ok || !window.Razorpay) {
        throw new Error("Could not load Razorpay Checkout. Please check your internet connection.");
      }
      const orderRes = await fetch(`${API_BASE}/public/pay/${encodeURIComponent(token)}/create-order`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
      });
      const order = await orderRes.json();
      if (!orderRes.ok) throw new Error(order.error || "Could not create payment order.");

      const rz = new window.Razorpay({
        key: order.keyId,
        amount: order.amountPaise,
        currency: order.currency || "INR",
        name: data.hostel.name,
        description: order.description,
        order_id: order.razorpayOrderId,
        prefill: order.prefill,
        theme: { color: "#4f46e5" },
        handler: async (response: {
          razorpay_order_id: string;
          razorpay_payment_id: string;
          razorpay_signature: string;
        }) => {
          try {
            const verifyRes = await fetch(`${API_BASE}/public/pay/${encodeURIComponent(token)}/verify`, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify(response),
            });
            const verified = await verifyRes.json();
            if (!verifyRes.ok) throw new Error(verified.error || "Payment verification failed.");
            setReceiptNumber(verified.receiptNumber || "CONFIRMED");
          } catch (vErr) {
            setError(vErr instanceof Error ? vErr.message : "Verification failed.");
          } finally {
            setPaying(false);
          }
        },
        modal: {
          ondismiss: () => setPaying(false),
        },
      });
      rz.open();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Payment failed.");
      setPaying(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 flex items-center justify-center p-4">
      <div className="max-w-md w-full bg-white rounded-2xl border border-slate-200 shadow-lg overflow-hidden">
        <div className="bg-indigo-600 text-white p-6">
          <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-indigo-100 mb-2">
            <Building2 className="w-4 h-4" /> HostelFlow Secure Payment
          </div>
          <h1 className="text-xl font-bold">{data?.hostel.name || "Rent Payment"}</h1>
          {data?.hostel.address && (
            <p className="text-xs text-indigo-100 mt-0.5">
              {data.hostel.address}
              {data.hostel.city ? `, ${data.hostel.city}` : ""}
            </p>
          )}
        </div>

        <div className="p-6 space-y-4">
          {loading ? (
            <div className="text-sm text-slate-500 text-center py-6">Loading invoice details...</div>
          ) : receiptNumber ? (
            <div className="text-center py-4 space-y-2">
              <CheckCircle2 className="w-12 h-12 text-emerald-500 mx-auto" />
              <h2 className="text-lg font-bold text-slate-900">Payment Received</h2>
              <p className="text-sm text-slate-600">
                Receipt <span className="font-mono font-semibold">{receiptNumber}</span> has been issued.
              </p>
              <p className="text-xs text-slate-500">You can safely close this page.</p>
            </div>
          ) : error ? (
            <div className="p-4 bg-rose-50 border border-rose-200 text-rose-700 rounded-xl text-sm">
              {error}
            </div>
          ) : data ? (
            <>
              <div className="flex justify-between text-xs text-slate-500 border-b pb-3">
                <div>
                  <div className="font-semibold text-slate-800">{data.resident.name}</div>
                  <div>{data.resident.phoneMasked}</div>
                </div>
                <div className="text-right">
                  <div className="font-mono font-semibold text-slate-800">{data.invoice.invoiceNumber}</div>
                  <div>Due {formatDate(data.invoice.dueAt)}</div>
                </div>
              </div>

              <div className="space-y-2 text-sm">
                {data.invoice.lines.map((line, idx) => (
                  <div key={idx} className="flex justify-between text-slate-700">
                    <span>{line.label}</span>
                    <span className="font-medium">{formatINR(line.amountPaise)}</span>
                  </div>
                ))}
                {data.invoice.lateFeePaise > 0 && (
                  <div className="flex justify-between text-rose-600">
                    <span>Late fee</span>
                    <span className="font-medium">{formatINR(data.invoice.lateFeePaise)}</span>
                  </div>
                )}
                {data.invoice.paidPaise > 0 && (
                  <div className="flex justify-between text-emerald-700">
                    <span>Already paid</span>
                    <span className="font-medium">- {formatINR(data.invoice.paidPaise)}</span>
                  </div>
                )}
                <div className="flex justify-between border-t pt-2.5 font-bold text-base text-slate-900">
                  <span>Balance Due</span>
                  <span>{formatINR(data.invoice.duePaise)}</span>
                </div>
              </div>

              {data.invoice.duePaise <= 0 || data.invoice.status === "paid" ? (
                <div className="p-3 bg-emerald-50 border border-emerald-200 text-emerald-800 rounded-xl text-sm text-center font-medium">
                  This invoice is already paid in full.
                </div>
              ) : (
                <button
                  disabled={paying || !data.razorpayConfigured}
                  onClick={handlePayNow}
                  className="w-full py-3 bg-indigo-600 hover:bg-indigo-700 disabled:bg-slate-300 text-white rounded-xl font-semibold text-sm inline-flex items-center justify-center gap-2 transition"
                >
                  <CreditCard className="w-4 h-4" />
                  {paying ? "Opening Checkout..." : `Pay ${formatINR(data.invoice.duePaise)} (Test Mode)`}
                </button>
              )}

              {!data.razorpayConfigured && data.invoice.duePaise > 0 && (
                <p className="text-xs text-amber-700 text-center">
                  Online payment keys are not configured yet. Please contact the hostel office.
                </p>
              )}

              <div className="flex items-center justify-center gap-1.5 text-[11px] text-slate-400 pt-1">
                <ShieldCheck className="w-3.5 h-3.5" />
                Verified link · Expires {formatDate(data.expiresAt)}
              </div>
            </>
          ) : null}
        </div>
      </div>
    </div>
  );
}
