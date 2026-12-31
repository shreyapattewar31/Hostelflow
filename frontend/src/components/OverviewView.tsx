"use client";

import { useEffect, useState } from "react";
import {
  AlertTriangle,
  ArrowDownRight,
  ArrowUpRight,
  BedDouble,
  Clock,
  IndianRupee,
  ShieldCheck,
  Wallet,
} from "lucide-react";
import { apiFetch, formatDateTime, formatINR, logApiError } from "@/lib/api";

interface DashboardData {
  occupancy: {
    totalBeds: number;
    occupiedBeds: number;
    vacantBeds: number;
    onNoticeBeds: number;
    reservedBeds: number;
    occupancyRate: number;
  };
  finance: {
    totalBilledPaise: number;
    totalCollectedPaise: number;
    totalDuesPaise: number;
    totalExpensesPaise: number;
    totalDepositsHeldPaise: number;
    netOperatingPaise: number;
    collectionRate: number;
  };
  operations: {
    openComplaints: number;
    overdueComplaints: number;
    pendingLeaves: number;
  };
  expensesByCategory: Record<string, number>;
  recentPayments: Array<{
    _id: string;
    receiptNumber: string;
    amountPaise: number;
    mode: string;
    paidAt: string;
    residentId?: { name: string };
  }>;
  recentLogs: Array<{
    _id: string;
    direction: string;
    at: string;
    isLateReturn: boolean;
    residentId?: { name: string };
  }>;
}

export function OverviewView({ hostelId, onNavigate }: { hostelId: string; onNavigate: (tab: string) => void }) {
  const [data, setData] = useState<DashboardData | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    setLoading(true);
    const q = hostelId ? `?hostelId=${hostelId}` : "";
    apiFetch<DashboardData>(`/dashboard${q}`)
      .then(setData)
      .catch(logApiError)
      .finally(() => setLoading(false));
  }, [hostelId]);

  if (loading || !data) {
    return (
      <div className="grid grid-cols-1 md:grid-cols-4 gap-4 animate-pulse">
        {[1, 2, 3, 4].map((i) => (
          <div key={i} className="h-28 bg-white rounded-xl border border-slate-200" />
        ))}
      </div>
    );
  }

  const maxExpense = Math.max(1, ...Object.values(data.expensesByCategory));

  return (
    <div className="space-y-6">
      {/* KPI Cards (REP-1) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <button
          onClick={() => onNavigate("beds")}
          className="text-left bg-white p-5 rounded-xl border border-slate-200 hover:border-indigo-300 transition shadow-sm"
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold uppercase tracking-wide text-slate-500">Occupancy</span>
            <span className="p-2 rounded-lg bg-indigo-50 text-indigo-600">
              <BedDouble className="w-4 h-4" />
            </span>
          </div>
          <div className="mt-2 text-2xl font-bold text-slate-900">{data.occupancy.occupancyRate}%</div>
          <p className="text-xs text-slate-500 mt-1">
            {data.occupancy.occupiedBeds}/{data.occupancy.totalBeds} beds filled ·{" "}
            <span className="text-emerald-600 font-medium">{data.occupancy.vacantBeds} vacant</span> ·{" "}
            <span className="text-purple-600 font-medium">{data.occupancy.onNoticeBeds} on notice</span>
          </p>
        </button>

        <button
          onClick={() => onNavigate("billing")}
          className="text-left bg-white p-5 rounded-xl border border-slate-200 hover:border-emerald-300 transition shadow-sm"
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold uppercase tracking-wide text-slate-500">Rent Collected</span>
            <span className="p-2 rounded-lg bg-emerald-50 text-emerald-600">
              <IndianRupee className="w-4 h-4" />
            </span>
          </div>
          <div className="mt-2 text-2xl font-bold text-slate-900">{formatINR(data.finance.totalCollectedPaise)}</div>
          <p className="text-xs text-slate-500 mt-1">
            {data.finance.collectionRate}% of {formatINR(data.finance.totalBilledPaise)} billed
          </p>
        </button>

        <button
          onClick={() => onNavigate("billing")}
          className="text-left bg-white p-5 rounded-xl border border-slate-200 hover:border-amber-300 transition shadow-sm"
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold uppercase tracking-wide text-slate-500">Pending Dues</span>
            <span className="p-2 rounded-lg bg-amber-50 text-amber-600">
              <Wallet className="w-4 h-4" />
            </span>
          </div>
          <div className="mt-2 text-2xl font-bold text-slate-900">{formatINR(data.finance.totalDuesPaise)}</div>
          <p className="text-xs text-slate-500 mt-1">
            Deposits held (liability): <span className="font-medium text-slate-700">{formatINR(data.finance.totalDepositsHeldPaise)}</span>
          </p>
        </button>

        <button
          onClick={() => onNavigate("operations")}
          className="text-left bg-white p-5 rounded-xl border border-slate-200 hover:border-rose-300 transition shadow-sm"
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold uppercase tracking-wide text-slate-500">Open Complaints</span>
            <span className="p-2 rounded-lg bg-rose-50 text-rose-600">
              <AlertTriangle className="w-4 h-4" />
            </span>
          </div>
          <div className="mt-2 text-2xl font-bold text-slate-900">{data.operations.openComplaints}</div>
          <p className="text-xs text-slate-500 mt-1">
            {data.operations.overdueComplaints > 0 ? (
              <span className="text-rose-600 font-semibold">{data.operations.overdueComplaints} overdue (escalated)</span>
            ) : (
              "All within SLA"
            )}{" "}
            · {data.operations.pendingLeaves} pending leave(s)
          </p>
        </button>
      </div>

      {/* Finance Snapshot + Expense Breakdown */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm">
          <h3 className="text-sm font-semibold text-slate-900 mb-4 flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-indigo-600" /> Financial Summary (Liability Separate)
          </h3>
          <div className="space-y-3 text-sm">
            <div className="flex justify-between">
              <span className="text-slate-500">Total Collected (Income)</span>
              <span className="font-semibold text-emerald-700">{formatINR(data.finance.totalCollectedPaise)}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-500">Total Expenses</span>
              <span className="font-semibold text-rose-600">- {formatINR(data.finance.totalExpensesPaise)}</span>
            </div>
            <div className="border-t pt-2 flex justify-between font-bold text-slate-900">
              <span>Net Operating Cashflow</span>
              <span>{formatINR(data.finance.netOperatingPaise)}</span>
            </div>
            <div className="mt-4 p-3 rounded-lg bg-slate-50 border border-slate-200 text-xs text-slate-600">
              <div className="flex justify-between font-semibold text-slate-800">
                <span>Security Deposits Held</span>
                <span>{formatINR(data.finance.totalDepositsHeldPaise)}</span>
              </div>
              <p className="mt-1">Tracked strictly as a refundable liability, never counted as income.</p>
            </div>
          </div>
        </div>

        <div className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm lg:col-span-2">
          <h3 className="text-sm font-semibold text-slate-900 mb-4">Expense Breakdown by Category</h3>
          {Object.keys(data.expensesByCategory).length === 0 ? (
            <p className="text-sm text-slate-500">No expenses recorded yet.</p>
          ) : (
            <div className="space-y-3">
              {Object.entries(data.expensesByCategory)
                .sort((a, b) => b[1] - a[1])
                .map(([cat, amt]) => (
                  <div key={cat}>
                    <div className="flex justify-between text-xs font-medium text-slate-700 mb-1">
                      <span className="capitalize">{cat}</span>
                      <span>{formatINR(amt)}</span>
                    </div>
                    <div className="w-full bg-slate-100 h-2.5 rounded-full overflow-hidden">
                      <div
                        className="bg-indigo-500 h-full rounded-full"
                        style={{ width: `${Math.max(5, Math.round((amt / maxExpense) * 100))}%` }}
                      />
                    </div>
                  </div>
                ))}
            </div>
          )}
        </div>
      </div>

      {/* Recent Payments & Gate Activity */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm">
          <h3 className="text-sm font-semibold text-slate-900 mb-3">Recent Payments</h3>
          <div className="divide-y divide-slate-100">
            {data.recentPayments.length === 0 && (
              <p className="text-sm text-slate-500 py-2">No payments recorded yet.</p>
            )}
            {data.recentPayments.map((p) => (
              <div key={p._id} className="py-2.5 flex items-center justify-between text-sm">
                <div>
                  <div className="font-medium text-slate-900">{p.residentId?.name || "Resident"}</div>
                  <div className="text-xs text-slate-500">
                    {p.receiptNumber} · {p.mode.toUpperCase()} · {formatDateTime(p.paidAt)}
                  </div>
                </div>
                <span className="font-semibold text-emerald-700">{formatINR(p.amountPaise)}</span>
              </div>
            ))}
          </div>
        </div>

        <div className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm">
          <h3 className="text-sm font-semibold text-slate-900 mb-3 flex items-center gap-2">
            <Clock className="w-4 h-4 text-slate-500" /> Recent Gate Activity
          </h3>
          <div className="divide-y divide-slate-100">
            {data.recentLogs.length === 0 && (
              <p className="text-sm text-slate-500 py-2">No gate logs recorded yet.</p>
            )}
            {data.recentLogs.map((l) => (
              <div key={l._id} className="py-2.5 flex items-center justify-between text-sm">
                <div className="flex items-center gap-2.5">
                  <span
                    className={`p-1.5 rounded-full ${
                      l.direction === "entry" ? "bg-emerald-50 text-emerald-600" : "bg-amber-50 text-amber-600"
                    }`}
                  >
                    {l.direction === "entry" ? <ArrowDownRight className="w-3.5 h-3.5" /> : <ArrowUpRight className="w-3.5 h-3.5" />}
                  </span>
                  <div>
                    <div className="font-medium text-slate-900">{l.residentId?.name || "Resident"}</div>
                    <div className="text-xs text-slate-500 capitalize">
                      {l.direction} {l.isLateReturn && <span className="text-rose-600 font-semibold">· LATE</span>}
                    </div>
                  </div>
                </div>
                <span className="text-xs text-slate-500">{formatDateTime(l.at)}</span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
