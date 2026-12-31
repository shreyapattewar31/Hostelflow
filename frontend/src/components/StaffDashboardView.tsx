"use client";

import { useEffect, useState } from "react";
import {
  AlertTriangle,
  ArrowRight,
  BedDouble,
  Clock,
  IndianRupee,
  ReceiptText,
  Users,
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
    maintenanceBeds?: number;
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

export function StaffDashboardView({
  role,
  hostelId,
  onNavigate,
}: {
  role: "warden" | "accountant";
  hostelId: string;
  onNavigate: (tab: string) => void;
}) {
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

  const isAccountant = role === "accountant";
  const maxExpense = Math.max(1, ...Object.values(data.expensesByCategory));
  const expenseEntries = Object.entries(data.expensesByCategory).sort((a, b) => b[1] - a[1]);

  return (
    <div className="space-y-6">
      {isAccountant ? (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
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
                Deposits held (liability): {formatINR(data.finance.totalDepositsHeldPaise)}
              </p>
            </button>

            <button
              onClick={() => onNavigate("billing")}
              className="text-left bg-white p-5 rounded-xl border border-slate-200 hover:border-rose-300 transition shadow-sm"
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold uppercase tracking-wide text-slate-500">Expenses</span>
                <span className="p-2 rounded-lg bg-rose-50 text-rose-600">
                  <ReceiptText className="w-4 h-4" />
                </span>
              </div>
              <div className="mt-2 text-2xl font-bold text-slate-900">{formatINR(data.finance.totalExpensesPaise)}</div>
              <p className="text-xs text-slate-500 mt-1">Net operating: {formatINR(data.finance.netOperatingPaise)}</p>
            </button>

            <button
              onClick={() => onNavigate("billing")}
              className="text-left bg-white p-5 rounded-xl border border-slate-200 hover:border-indigo-300 transition shadow-sm"
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold uppercase tracking-wide text-slate-500">Total Billed</span>
                <span className="p-2 rounded-lg bg-indigo-50 text-indigo-600">
                  <Clock className="w-4 h-4" />
                </span>
              </div>
              <div className="mt-2 text-2xl font-bold text-slate-900">{formatINR(data.finance.totalBilledPaise)}</div>
              <p className="text-xs text-slate-500 mt-1">Includes late fees and reversed invoices excluded</p>
            </button>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <div className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm">
              <div className="flex items-center justify-between mb-3">
                <h3 className="font-bold text-slate-900 text-sm">Collection Summary</h3>
                <button onClick={() => onNavigate("billing")} className="inline-flex items-center gap-1 text-xs font-semibold text-indigo-600 hover:text-indigo-700">
                  Open Billing <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>
              <div className="text-3xl font-bold text-slate-900">{data.finance.collectionRate}%</div>
              <p className="text-xs text-slate-500 mt-1">collection rate on billed rent</p>
              <div className="mt-4 space-y-2 text-xs">
                <div className="flex justify-between"><span className="text-slate-500">Collected</span><span className="font-semibold text-emerald-700">{formatINR(data.finance.totalCollectedPaise)}</span></div>
                <div className="flex justify-between"><span className="text-slate-500">Billed</span><span className="font-semibold text-slate-800">{formatINR(data.finance.totalBilledPaise)}</span></div>
                <div className="flex justify-between"><span className="text-slate-500">Dues</span><span className="font-semibold text-amber-700">{formatINR(data.finance.totalDuesPaise)}</span></div>
                <div className="flex justify-between"><span className="text-slate-500">Expenses</span><span className="font-semibold text-rose-700">{formatINR(data.finance.totalExpensesPaise)}</span></div>
              </div>
            </div>

            <div className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm">
              <div className="flex items-center justify-between mb-3">
                <h3 className="font-bold text-slate-900 text-sm">Expenses by Category</h3>
                <span className="text-[10px] font-semibold uppercase text-slate-400">Lifetime</span>
              </div>
              {expenseEntries.length === 0 ? (
                <p className="text-xs text-slate-500">No recorded expenses yet.</p>
              ) : (
                <div className="space-y-2.5">
                  {expenseEntries.map(([category, amount]) => (
                    <div key={category}>
                      <div className="flex justify-between text-xs mb-1">
                        <span className="capitalize text-slate-600">{category}</span>
                        <span className="font-semibold text-slate-800">{formatINR(amount)}</span>
                      </div>
                      <div className="h-1.5 bg-slate-100 rounded-full overflow-hidden">
                        <div className="h-full bg-indigo-500 rounded-full" style={{ width: `${Math.max(4, (amount / maxExpense) * 100)}%` }} />
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-x-auto">
            <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between">
              <h3 className="font-bold text-slate-900 text-sm">Recent Receipts</h3>
              <button onClick={() => onNavigate("billing")} className="inline-flex items-center gap-1 text-xs font-semibold text-indigo-600 hover:text-indigo-700">
                View all <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
            <table className="w-full text-sm">
              <thead className="bg-slate-50 text-xs uppercase text-slate-500">
                <tr>
                  <th className="text-left px-5 py-3">Receipt</th>
                  <th className="text-left px-4 py-3">Resident</th>
                  <th className="text-left px-4 py-3">Mode</th>
                  <th className="text-right px-5 py-3">Amount</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {data.recentPayments.length === 0 && (
                  <tr>
                    <td colSpan={4} className="px-5 py-6 text-center text-xs text-slate-500">No payments recorded yet.</td>
                  </tr>
                )}
                {data.recentPayments.map((p) => (
                  <tr key={p._id}>
                    <td className="px-5 py-3 font-mono text-xs font-semibold">{p.receiptNumber}</td>
                    <td className="px-4 py-3 text-xs">{p.residentId?.name || "—"}</td>
                    <td className="px-4 py-3 text-xs uppercase text-slate-500">{p.mode}</td>
                    <td className="px-5 py-3 text-right text-xs font-semibold text-emerald-700">{formatINR(p.amountPaise)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      ) : (
        <>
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
                {data.occupancy.occupiedBeds + data.occupancy.onNoticeBeds}/{data.occupancy.totalBeds} filled · {data.occupancy.vacantBeds} vacant
              </p>
            </button>

            <button
              onClick={() => onNavigate("operations")}
              className="text-left bg-white p-5 rounded-xl border border-slate-200 hover:border-amber-300 transition shadow-sm"
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold uppercase tracking-wide text-slate-500">Open Complaints</span>
                <span className="p-2 rounded-lg bg-amber-50 text-amber-600">
                  <AlertTriangle className="w-4 h-4" />
                </span>
              </div>
              <div className="mt-2 text-2xl font-bold text-slate-900">{data.operations.openComplaints}</div>
              <p className="text-xs text-slate-500 mt-1">{data.operations.overdueComplaints} overdue / past SLA</p>
            </button>

            <button
              onClick={() => onNavigate("operations")}
              className="text-left bg-white p-5 rounded-xl border border-slate-200 hover:border-rose-300 transition shadow-sm"
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold uppercase tracking-wide text-slate-500">Pending Leaves</span>
                <span className="p-2 rounded-lg bg-rose-50 text-rose-600">
                  <Clock className="w-4 h-4" />
                </span>
              </div>
              <div className="mt-2 text-2xl font-bold text-slate-900">{data.operations.pendingLeaves}</div>
              <p className="text-xs text-slate-500 mt-1">Awaiting warden approval</p>
            </button>

            <button
              onClick={() => onNavigate("residents")}
              className="text-left bg-white p-5 rounded-xl border border-slate-200 hover:border-emerald-300 transition shadow-sm"
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold uppercase tracking-wide text-slate-500">Residents</span>
                <span className="p-2 rounded-lg bg-emerald-50 text-emerald-600">
                  <Users className="w-4 h-4" />
                </span>
              </div>
              <div className="mt-2 text-2xl font-bold text-slate-900">{data.occupancy.occupiedBeds + data.occupancy.onNoticeBeds}</div>
              <p className="text-xs text-slate-500 mt-1">{data.occupancy.occupiedBeds} active · {data.occupancy.onNoticeBeds} on notice</p>
            </button>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <div className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm">
              <h3 className="font-bold text-slate-900 text-sm mb-3">Occupancy Breakdown</h3>
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3 text-xs">
                <div className="rounded-lg bg-slate-50 p-3">
                  <div className="text-slate-500">Occupied</div>
                  <div className="mt-1 text-lg font-bold text-slate-900">{data.occupancy.occupiedBeds}</div>
                </div>
                <div className="rounded-lg bg-slate-50 p-3">
                  <div className="text-slate-500">On notice</div>
                  <div className="mt-1 text-lg font-bold text-purple-700">{data.occupancy.onNoticeBeds}</div>
                </div>
                <div className="rounded-lg bg-slate-50 p-3">
                  <div className="text-slate-500">Vacant</div>
                  <div className="mt-1 text-lg font-bold text-emerald-700">{data.occupancy.vacantBeds}</div>
                </div>
                <div className="rounded-lg bg-slate-50 p-3">
                  <div className="text-slate-500">Reserved</div>
                  <div className="mt-1 text-lg font-bold text-amber-700">{data.occupancy.reservedBeds}</div>
                </div>
                <div className="rounded-lg bg-slate-50 p-3">
                  <div className="text-slate-500">Maintenance</div>
                  <div className="mt-1 text-lg font-bold text-rose-700">{data.occupancy.maintenanceBeds ?? 0}</div>
                </div>
              </div>
            </div>

            <div className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm">
              <div className="flex items-center justify-between mb-3">
                <h3 className="font-bold text-slate-900 text-sm">Recent Gate Movement</h3>
                <button onClick={() => onNavigate("operations")} className="inline-flex items-center gap-1 text-xs font-semibold text-indigo-600 hover:text-indigo-700">
                  Open Ops & Gate <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>
              {data.recentLogs.length === 0 ? (
                <p className="text-xs text-slate-500">No gate movement logged yet.</p>
              ) : (
                <div className="divide-y divide-slate-100">
                  {data.recentLogs.slice(0, 6).map((log) => (
                    <div key={log._id} className="py-2.5 flex items-center justify-between text-sm">
                      <div className="min-w-0">
                        <div className="font-semibold text-slate-900 truncate">{log.residentId?.name || "Unknown resident"}</div>
                        <div className="text-[11px] text-slate-500">
                          {log.direction === "entry" ? "Entry" : "Exit"} · {formatDateTime(log.at)}
                        </div>
                      </div>
                      {log.isLateReturn && <span className="shrink-0 rounded-full bg-rose-50 px-2 py-0.5 text-[10px] font-bold text-rose-700">LATE</span>}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          <div className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm">
            <h3 className="font-bold text-slate-900 text-sm mb-3">Quick Actions</h3>
            <div className="flex flex-wrap gap-2">
              <button onClick={() => onNavigate("operations")} className="px-3 py-2 text-xs font-semibold bg-indigo-50 text-indigo-700 rounded-lg hover:bg-indigo-100">
                Ops & Gate
              </button>
              <button onClick={() => onNavigate("beds")} className="px-3 py-2 text-xs font-semibold bg-slate-100 text-slate-700 rounded-lg hover:bg-slate-200">
                Bed Map
              </button>
              <button onClick={() => onNavigate("residents")} className="px-3 py-2 text-xs font-semibold bg-slate-100 text-slate-700 rounded-lg hover:bg-slate-200">
                Residents & Leads
              </button>
            </div>
          </div>
        </>
      )}
    </div>
  );
}