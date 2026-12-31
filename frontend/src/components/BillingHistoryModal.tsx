"use client";

import { useState, useEffect } from "react";
import { X, Loader, FileText, CreditCard, Wallet, AlertCircle } from "lucide-react";
import { apiFetch, formatINR, formatDate } from "@/lib/api";

interface Resident {
  name: string;
  phone: string;
  email?: string;
  status: string;
}

interface Invoice {
  _id: string;
  invoiceNumber: string;
  period: string;
  totalPaise: number;
  paidPaise: number;
  lateFeePaise: number;
  waivedPaise: number;
  status: string;
  dueAt: string;
  createdAt: string;
}

interface Payment {
  _id: string;
  receiptNumber: string;
  amountPaise: number;
  mode: string;
  reference?: string;
  status: string;
  paidAt: string;
  allocations: Array<{
    invoiceId: string;
    appliedPaise: number;
    invoice?: Invoice;
  }>;
}

interface Deposit {
  _id: string;
  heldPaise: number;
  refundedPaise: number;
  status: string;
  deductions: Array<{
    label: string;
    amountPaise: number;
    category: string;
  }>;
}

interface LateFeeWaiver {
  invoiceId: string;
  invoiceNumber: string;
  period: string;
  lateFees: number;
  waived: number;
  waivedReason?: string;
}

interface HistoryData {
  resident: Resident;
  invoices: Invoice[];
  payments: Payment[];
  deposits: Deposit | null;
  lateFeesAndWaivers: LateFeeWaiver[];
}

export default function BillingHistoryModal({
  residentId,
  onClose,
}: {
  residentId: string;
  onClose: () => void;
}) {
  const [data, setData] = useState<HistoryData | null>(null);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<"invoices" | "payments" | "deposits" | "late_fees">(
    "invoices"
  );

  useEffect(() => {
    const loadHistory = async () => {
      setLoading(true);
      try {
        const result = await apiFetch<HistoryData>(
          `/billing/resident/${residentId}/history`
        );
        setData(result);
      } catch (err) {
        console.error("Failed to load billing history", err);
      } finally {
        setLoading(false);
      }
    };
    loadHistory();
  }, [residentId]);

  if (loading) {
    return (
      <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50">
        <div className="bg-white rounded-lg p-8 max-w-2xl w-full mx-4 text-center">
          <Loader className="w-8 h-8 animate-spin mx-auto text-indigo-600 mb-4" />
          <p className="text-slate-600">Loading billing history...</p>
        </div>
      </div>
    );
  }

  if (!data) {
    return (
      <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50">
        <div className="bg-white rounded-lg p-8 max-w-2xl w-full mx-4 text-center">
          <AlertCircle className="w-8 h-8 mx-auto text-red-600 mb-4" />
          <p className="text-slate-900 font-medium">Failed to load billing history</p>
          <button
            onClick={onClose}
            className="mt-4 px-4 py-2 bg-indigo-600 text-white rounded-lg hover:bg-indigo-700 transition"
          >
            Close
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50">
      <div className="bg-white rounded-lg max-w-4xl w-full mx-4 max-h-[90vh] overflow-hidden flex flex-col shadow-2xl">
        {/* Header */}
        <div className="bg-gradient-to-r from-indigo-600 to-indigo-700 px-6 py-5 text-white flex items-center justify-between">
          <div>
            <h2 className="text-xl font-bold">{data.resident.name}</h2>
            <p className="text-indigo-100 text-sm mt-1">{data.resident.phone}</p>
          </div>
          <button
            onClick={onClose}
            className="p-2 hover:bg-indigo-500 rounded-lg transition"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Tabs */}
        <div className="border-b border-slate-200 flex gap-0">
          {[
            { id: "invoices" as const, label: "Invoices", icon: FileText },
            { id: "payments" as const, label: "Payments", icon: CreditCard },
            { id: "deposits" as const, label: "Deposits", icon: Wallet },
            { id: "late_fees" as const, label: "Late Fees & Waivers", icon: AlertCircle },
          ].map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              onClick={() => setActiveTab(id)}
              className={`flex-1 flex items-center justify-center gap-2 px-4 py-3 font-medium text-sm border-b-2 transition ${
                activeTab === id
                  ? "border-indigo-600 text-indigo-600 bg-indigo-50"
                  : "border-transparent text-slate-600 hover:text-slate-900"
              }`}
            >
              <Icon className="w-4 h-4" />
              {label}
            </button>
          ))}
        </div>

        {/* Content */}
        <div className="flex-1 overflow-y-auto p-6">
          {/* Invoices Tab */}
          {activeTab === "invoices" && (
            <div className="space-y-3">
              {data.invoices.length === 0 ? (
                <p className="text-slate-500 text-center py-8">No invoices found</p>
              ) : (
                data.invoices.map((inv) => {
                  const due = Math.max(
                    0,
                    inv.totalPaise + (inv.lateFeePaise || 0) - inv.paidPaise
                  );
                  return (
                    <div
                      key={inv._id}
                      className="bg-slate-50 rounded-lg p-4 border border-slate-200 hover:shadow-md transition"
                    >
                      <div className="flex items-start justify-between">
                        <div>
                          <p className="font-mono font-semibold text-indigo-600">
                            {inv.invoiceNumber}
                          </p>
                          <p className="text-sm text-slate-600 mt-1">
                            Period: <span className="font-medium">{inv.period}</span>
                          </p>
                          <p className="text-xs text-slate-500 mt-1">
                            Created: {formatDate(inv.createdAt)} | Due:{" "}
                            {formatDate(inv.dueAt)}
                          </p>
                        </div>
                        <div className="text-right">
                          <p className="text-sm font-medium text-slate-900">
                            {formatINR(inv.totalPaise + (inv.lateFeePaise || 0))}
                          </p>
                          <p className="text-xs text-emerald-600 mt-1">
                            Paid: {formatINR(inv.paidPaise)}
                          </p>
                          <p className={`text-xs font-semibold mt-1 ${
                            due > 0 ? "text-red-600" : "text-emerald-600"
                          }`}>
                            Due: {formatINR(due)}
                          </p>
                        </div>
                      </div>
                      <div className="mt-3 flex gap-2 flex-wrap">
                        <span
                          className={`px-2 py-1 rounded text-xs font-semibold ${
                            inv.status === "paid"
                              ? "bg-emerald-100 text-emerald-700"
                              : inv.status === "partial"
                                ? "bg-amber-100 text-amber-700"
                                : inv.status === "unpaid"
                                  ? "bg-red-100 text-red-700"
                                  : inv.status === "waived"
                                    ? "bg-slate-200 text-slate-700"
                                    : "bg-slate-200 text-slate-700"
                          }`}
                        >
                          {inv.status.toUpperCase()}
                        </span>
                        {inv.lateFeePaise > 0 && (
                          <span className="px-2 py-1 rounded text-xs font-semibold bg-orange-100 text-orange-700">
                            Late Fees: {formatINR(inv.lateFeePaise)}
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          )}

          {/* Payments Tab */}
          {activeTab === "payments" && (
            <div className="space-y-3">
              {data.payments.length === 0 ? (
                <p className="text-slate-500 text-center py-8">No payments found</p>
              ) : (
                data.payments.map((payment) => (
                  <div
                    key={payment._id}
                    className="bg-slate-50 rounded-lg p-4 border border-slate-200 hover:shadow-md transition"
                  >
                    <div className="flex items-start justify-between mb-3">
                      <div>
                        <p className="font-mono font-semibold text-indigo-600">
                          {payment.receiptNumber}
                        </p>
                        <p className="text-sm text-slate-600 mt-1">
                          Mode:{" "}
                          <span className="font-medium capitalize">
                            {payment.mode.replace(/_/g, " ")}
                          </span>
                        </p>
                        <p className="text-xs text-slate-500 mt-1">
                          {formatDate(payment.paidAt)}
                        </p>
                        {payment.reference && (
                          <p className="text-xs text-slate-500 mt-1">
                            Ref: {payment.reference}
                          </p>
                        )}
                      </div>
                      <div className="text-right">
                        <p className="text-lg font-bold text-emerald-600">
                          {formatINR(payment.amountPaise)}
                        </p>
                        <span className="inline-block px-2 py-1 rounded text-xs font-semibold bg-emerald-100 text-emerald-700 mt-1">
                          {payment.status.toUpperCase()}
                        </span>
                      </div>
                    </div>

                    {/* Allocations */}
                    {payment.allocations.length > 0 && (
                      <div className="mt-3 pl-3 border-l-2 border-indigo-300 space-y-2">
                        <p className="text-xs font-semibold text-slate-600 uppercase">
                          Applied to:
                        </p>
                        {payment.allocations.map((alloc, idx) => (
                          <div
                            key={idx}
                            className="text-xs text-slate-600"
                          >
                            <p>
                              <span className="font-mono text-indigo-600">
                                {alloc.invoice?.invoiceNumber || "Unknown"}
                              </span>{" "}
                              ({alloc.invoice?.period}) :{" "}
                              <span className="font-semibold">
                                {formatINR(alloc.appliedPaise)}
                              </span>
                            </p>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                ))
              )}
            </div>
          )}

          {/* Deposits Tab */}
          {activeTab === "deposits" && (
            <div>
              {data.deposits ? (
                <div className="bg-slate-50 rounded-lg p-4 border border-slate-200">
                  <div className="grid grid-cols-3 gap-4 mb-4">
                    <div>
                      <p className="text-xs text-slate-600 uppercase font-semibold">
                        Amount Held
                      </p>
                      <p className="text-lg font-bold text-indigo-600 mt-1">
                        {formatINR(data.deposits.heldPaise)}
                      </p>
                    </div>
                    <div>
                      <p className="text-xs text-slate-600 uppercase font-semibold">
                        Refunded
                      </p>
                      <p className="text-lg font-bold text-emerald-600 mt-1">
                        {formatINR(data.deposits.refundedPaise)}
                      </p>
                    </div>
                    <div>
                      <p className="text-xs text-slate-600 uppercase font-semibold">
                        Status
                      </p>
                      <span
                        className={`inline-block px-2 py-1 rounded text-xs font-semibold mt-1 ${
                          data.deposits.status === "settled"
                            ? "bg-emerald-100 text-emerald-700"
                            : "bg-amber-100 text-amber-700"
                        }`}
                      >
                        {data.deposits.status.toUpperCase()}
                      </span>
                    </div>
                  </div>

                  {data.deposits.deductions.length > 0 && (
                    <div className="mt-4 pt-4 border-t border-slate-300">
                      <p className="text-xs font-semibold text-slate-600 uppercase mb-3">
                        Deductions:
                      </p>
                      <div className="space-y-2">
                        {data.deposits.deductions.map((ded, idx) => (
                          <div
                            key={idx}
                            className="flex justify-between text-sm"
                          >
                            <span className="text-slate-600">
                              {ded.label} ({ded.category})
                            </span>
                            <span className="font-semibold text-slate-900">
                              {formatINR(ded.amountPaise)}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              ) : (
                <p className="text-slate-500 text-center py-8">
                  No deposit record found
                </p>
              )}
            </div>
          )}

          {/* Late Fees & Waivers Tab */}
          {activeTab === "late_fees" && (
            <div className="space-y-3">
              {data.lateFeesAndWaivers.length === 0 ? (
                <p className="text-slate-500 text-center py-8">
                  No late fees or waivers recorded
                </p>
              ) : (
                data.lateFeesAndWaivers.map((item) => (
                  <div
                    key={item.invoiceId}
                    className="bg-slate-50 rounded-lg p-4 border border-slate-200 hover:shadow-md transition"
                  >
                    <div className="flex items-start justify-between">
                      <div>
                        <p className="font-mono font-semibold text-indigo-600">
                          {item.invoiceNumber}
                        </p>
                        <p className="text-sm text-slate-600 mt-1">
                          Period: <span className="font-medium">{item.period}</span>
                        </p>
                      </div>
                      <div className="text-right space-y-2">
                        {item.lateFees > 0 && (
                          <div>
                            <p className="text-xs text-orange-600">Late Fees Applied</p>
                            <p className="font-bold text-orange-700">
                              {formatINR(item.lateFees)}
                            </p>
                          </div>
                        )}
                        {item.waived > 0 && (
                          <div>
                            <p className="text-xs text-slate-600">Waived</p>
                            <p className="font-bold text-slate-900">
                              {formatINR(item.waived)}
                            </p>
                            {item.waivedReason && (
                              <p className="text-xs text-slate-500 mt-1">
                                Reason: {item.waivedReason}
                              </p>
                            )}
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                ))
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="bg-slate-50 px-6 py-4 border-t border-slate-200 flex justify-end gap-2">
          <button
            onClick={onClose}
            className="px-4 py-2 bg-slate-200 text-slate-900 rounded-lg hover:bg-slate-300 transition font-medium"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
