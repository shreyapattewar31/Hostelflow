"use client";

import { useState, useEffect } from "react";
import { Search, Download, Eye, Filter, X, Loader } from "lucide-react";
import { apiFetch, formatINR, formatDate, loadSession } from "@/lib/api";
import BillingHistoryModal from "./BillingHistoryModal";

interface Invoice {
  _id: string;
  invoiceNumber: string;
  period: string;
  totalPaise: number;
  paidPaise: number;
  lateFeePaise: number;
  status: "unpaid" | "partial" | "paid" | "waived" | "reversed";
  dueAt: string;
  createdAt: string;
  residentId: { name: string; phone: string };
  hostelId: { name: string; code: string };
}

interface BillingSummary {
  totalBilled: number;
  totalPaid: number;
  lateFeesTotal: number;
  outstandingBalance: number;
}

interface BillingCounts {
  total: number;
  paid: number;
  unpaid: number;
  partial: number;
  overdue: number;
}

export default function ResidentBillingView() {
  const { org } = loadSession();
  const [hostels, setHostels] = useState<Array<{ _id: string; name: string; code: string }>>([]);
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [summary, setSummary] = useState<BillingSummary>({
    totalBilled: 0,
    totalPaid: 0,
    lateFeesTotal: 0,
    outstandingBalance: 0,
  });
  const [counts, setCounts] = useState<BillingCounts>({
    total: 0,
    paid: 0,
    unpaid: 0,
    partial: 0,
    overdue: 0,
  });

  // Filters
  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [hostelFilter, setHostelFilter] = useState("");
  const [monthYearFilter, setMonthYearFilter] = useState("");
  const [dateFromFilter, setDateFromFilter] = useState("");
  const [dateToFilter, setDateToFilter] = useState("");

  // UI state
  const [loading, setLoading] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [selectedResident, setSelectedResident] = useState<string | null>(null);
  const [showHistoryModal, setShowHistoryModal] = useState(false);

  // Load hostels on mount
  useEffect(() => {
    const loadHostels = async () => {
      try {
        const data = await apiFetch<{ hostels: Array<{ _id: string; name: string; code: string }> }>(
          "/admin/hostels"
        );
        setHostels(data.hostels || []);
      } catch (err) {
        console.error("Failed to load hostels", err);
      }
    };
    loadHostels();
  }, []);

  // Fetch invoices with filters
  const fetchInvoices = async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (searchQuery) params.append("search", searchQuery);
      if (statusFilter && statusFilter !== "all") params.append("status", statusFilter);
      if (hostelFilter) params.append("hostelId", hostelFilter);
      if (monthYearFilter) params.append("monthYear", monthYearFilter);
      if (dateFromFilter) params.append("dateFrom", dateFromFilter);
      if (dateToFilter) params.append("dateTo", dateToFilter);

      const data = await apiFetch<{
        invoices: Invoice[];
        summary: BillingSummary;
        counts: BillingCounts;
      }>(`/billing/invoices/search?${params.toString()}`);

      setInvoices(data.invoices || []);
      setSummary(data.summary);
      setCounts(data.counts);
    } catch (err) {
      console.error("Failed to fetch invoices", err);
      setInvoices([]);
      setSummary({ totalBilled: 0, totalPaid: 0, lateFeesTotal: 0, outstandingBalance: 0 });
      setCounts({ total: 0, paid: 0, unpaid: 0, partial: 0, overdue: 0 });
    } finally {
      setLoading(false);
    }
  };

  // Auto-fetch when filters change
  useEffect(() => {
    const timer = setTimeout(fetchInvoices, 300);
    return () => clearTimeout(timer);
  }, [searchQuery, statusFilter, hostelFilter, monthYearFilter, dateFromFilter, dateToFilter]);

  const handleClearFilters = () => {
    setSearchQuery("");
    setStatusFilter("all");
    setHostelFilter("");
    setMonthYearFilter("");
    setDateFromFilter("");
    setDateToFilter("");
  };

  const handleExportCSV = async () => {
    setExporting(true);
    try {
      const payload: Record<string, string> = {};
      if (hostelFilter) payload.hostelId = hostelFilter;
      if (statusFilter && statusFilter !== "all") payload.status = statusFilter;
      if (monthYearFilter) payload.monthYear = monthYearFilter;

      const token = localStorage.getItem("hms_token");
      const response = await fetch("/api/billing/export-csv", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify(payload),
      });

      if (!response.ok) {
        const error = await response.json();
        throw new Error(error.error || "Export failed");
      }

      const csvText = await response.text();
      const blob = new Blob([csvText], { type: "text/csv;charset=utf-8;" });
      const element = document.createElement("a");
      element.href = URL.createObjectURL(blob);
      element.download = `billing-export-${Date.now()}.csv`;
      document.body.appendChild(element);
      element.click();
      document.body.removeChild(element);
    } catch (err) {
      console.error("Failed to export CSV", err);
      alert("Failed to export CSV. Please try again.");
    } finally {
      setExporting(false);
    }
  };

  const handleExportPDF = async () => {
    setExporting(true);
    try {
      const payload: Record<string, string> = {};
      if (hostelFilter) payload.hostelId = hostelFilter;
      if (monthYearFilter) payload.monthYear = monthYearFilter;

      const token = localStorage.getItem("hms_token");
      const response = await fetch("/api/billing/export-pdf", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify(payload),
      });

      if (!response.ok) throw new Error("Export failed");

      const blob = await response.blob();
      const element = document.createElement("a");
      element.href = URL.createObjectURL(blob);
      element.download = `billing-report-${Date.now()}.html`;
      document.body.appendChild(element);
      element.click();
      document.body.removeChild(element);
    } catch (err) {
      console.error("Failed to export PDF", err);
      alert("Failed to export PDF. Please try again.");
    } finally {
      setExporting(false);
    }
  };

  const getStatusColor = (status: string) => {
    switch (status) {
      case "paid":
        return "bg-emerald-50 text-emerald-700 border-emerald-200";
      case "partial":
        return "bg-amber-50 text-amber-700 border-amber-200";
      case "unpaid":
        return "bg-red-50 text-red-700 border-red-200";
      case "overdue":
        return "bg-red-50 text-red-700 border-red-200";
      case "waived":
        return "bg-slate-50 text-slate-700 border-slate-200";
      default:
        return "bg-slate-50 text-slate-700 border-slate-200";
    }
  };

  const hasActiveFilters =
    searchQuery ||
    statusFilter !== "all" ||
    hostelFilter ||
    monthYearFilter ||
    dateFromFilter ||
    dateToFilter;

  return (
    <div className="bg-white rounded-lg border border-slate-200 shadow-sm overflow-hidden">
      {/* Header */}
      <div className="bg-gradient-to-r from-indigo-600 to-indigo-700 px-6 py-5 text-white">
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-xl font-bold">Resident Billing</h1>
            <p className="text-indigo-100 text-sm mt-1">
              Search, filter, and manage resident invoices and payments
            </p>
          </div>
          <div className="flex gap-2">
            <button
              onClick={handleExportCSV}
              disabled={loading || exporting || invoices.length === 0}
              className="flex items-center gap-2 px-4 py-2 bg-white text-indigo-600 rounded-lg hover:bg-indigo-50 disabled:opacity-50 disabled:cursor-not-allowed transition text-sm font-medium"
            >
              {exporting ? (
                <Loader className="w-4 h-4 animate-spin" />
              ) : (
                <Download className="w-4 h-4" />
              )}
              CSV
            </button>
            <button
              onClick={handleExportPDF}
              disabled={loading || exporting || invoices.length === 0}
              className="flex items-center gap-2 px-4 py-2 bg-white text-indigo-600 rounded-lg hover:bg-indigo-50 disabled:opacity-50 disabled:cursor-not-allowed transition text-sm font-medium"
            >
              {exporting ? (
                <Loader className="w-4 h-4 animate-spin" />
              ) : (
                <Download className="w-4 h-4" />
              )}
              PDF
            </button>
          </div>
        </div>
      </div>

      {/* Filters */}
      <div className="bg-slate-50 px-6 py-4 border-b border-slate-200 space-y-4">
        {/* Search */}
        <div className="flex gap-2">
          <div className="flex-1 relative">
            <Search className="absolute left-3 top-3 w-4 h-4 text-slate-400" />
            <input
              type="text"
              placeholder="Search by resident name, phone, or invoice number..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full pl-10 pr-3 py-2 border border-slate-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
            />
          </div>
        </div>

        {/* Filter Row */}
        <div className="grid grid-cols-1 md:grid-cols-5 gap-3">
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="px-3 py-2 border border-slate-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
          >
            <option value="all">All Status</option>
            <option value="paid">Paid</option>
            <option value="partial">Partial</option>
            <option value="unpaid">Unpaid</option>
            <option value="overdue">Overdue</option>
          </select>

          <select
            value={hostelFilter}
            onChange={(e) => setHostelFilter(e.target.value)}
            className="px-3 py-2 border border-slate-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
          >
            <option value="">All Hostels</option>
            {hostels.map((h) => (
              <option key={h._id} value={h._id}>
                {h.name}
              </option>
            ))}
          </select>

          <input
            type="month"
            value={monthYearFilter}
            onChange={(e) => setMonthYearFilter(e.target.value)}
            className="px-3 py-2 border border-slate-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
          />

          <input
            type="date"
            value={dateFromFilter}
            onChange={(e) => setDateFromFilter(e.target.value)}
            placeholder="From"
            className="px-3 py-2 border border-slate-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
          />

          <input
            type="date"
            value={dateToFilter}
            onChange={(e) => setDateToFilter(e.target.value)}
            placeholder="To"
            className="px-3 py-2 border border-slate-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
          />
        </div>

        {/* Clear Filters Button */}
        {hasActiveFilters && (
          <div className="flex justify-end">
            <button
              onClick={handleClearFilters}
              className="flex items-center gap-1 px-3 py-1.5 text-sm text-slate-600 hover:text-indigo-600 transition"
            >
              <X className="w-4 h-4" />
              Clear Filters
            </button>
          </div>
        )}
      </div>

      {/* Summary Cards */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4 p-6 bg-slate-50 border-b border-slate-200">
        <div className="bg-white rounded-lg p-4 border border-slate-200">
          <p className="text-xs text-slate-600 font-medium uppercase tracking-wider">Total Billed</p>
          <p className="text-2xl font-bold text-indigo-600 mt-1">
            {formatINR(summary.totalBilled)}
          </p>
        </div>
        <div className="bg-white rounded-lg p-4 border border-slate-200">
          <p className="text-xs text-slate-600 font-medium uppercase tracking-wider">Total Paid</p>
          <p className="text-2xl font-bold text-emerald-600 mt-1">
            {formatINR(summary.totalPaid)}
          </p>
        </div>
        <div className="bg-white rounded-lg p-4 border border-slate-200">
          <p className="text-xs text-slate-600 font-medium uppercase tracking-wider">Late Fees</p>
          <p className="text-2xl font-bold text-orange-600 mt-1">
            {formatINR(summary.lateFeesTotal)}
          </p>
        </div>
        <div className="bg-white rounded-lg p-4 border border-slate-200">
          <p className="text-xs text-slate-600 font-medium uppercase tracking-wider">Outstanding</p>
          <p className="text-2xl font-bold text-red-600 mt-1">
            {formatINR(summary.outstandingBalance)}
          </p>
        </div>
      </div>

      {/* Count Badges */}
      <div className="flex flex-wrap gap-2 p-6 bg-white border-b border-slate-200">
        <span className="px-3 py-1.5 bg-slate-100 text-slate-700 rounded-full text-xs font-medium">
          Total: {counts.total}
        </span>
        <span className="px-3 py-1.5 bg-emerald-50 text-emerald-700 rounded-full text-xs font-medium border border-emerald-200">
          Paid: {counts.paid}
        </span>
        <span className="px-3 py-1.5 bg-red-50 text-red-700 rounded-full text-xs font-medium border border-red-200">
          Unpaid: {counts.unpaid}
        </span>
        <span className="px-3 py-1.5 bg-amber-50 text-amber-700 rounded-full text-xs font-medium border border-amber-200">
          Partial: {counts.partial}
        </span>
        <span className="px-3 py-1.5 bg-red-50 text-red-700 rounded-full text-xs font-medium border border-red-200">
          Overdue: {counts.overdue}
        </span>
      </div>

      {/* Loading State */}
      {loading && (
        <div className="p-12 text-center">
          <Loader className="w-8 h-8 animate-spin mx-auto text-indigo-600 mb-4" />
          <p className="text-slate-600">Loading invoices...</p>
        </div>
      )}

      {/* Empty State */}
      {!loading && invoices.length === 0 && (
        <div className="p-12 text-center">
          <Filter className="w-12 h-12 mx-auto text-slate-300 mb-4" />
          <p className="text-slate-600 font-medium">No invoices found</p>
          <p className="text-slate-500 text-sm mt-2">
            {hasActiveFilters
              ? "Try adjusting your filters"
              : "Start by searching or applying filters"}
          </p>
        </div>
      )}

      {/* Table */}
      {!loading && invoices.length > 0 && (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 border-b border-slate-200 text-left font-medium text-slate-700">
              <tr>
                <th className="px-6 py-3">Invoice #</th>
                <th className="px-6 py-3">Resident</th>
                <th className="px-6 py-3">Period</th>
                <th className="px-6 py-3 text-right">Amount</th>
                <th className="px-6 py-3 text-right">Paid</th>
                <th className="px-6 py-3 text-right">Due</th>
                <th className="px-6 py-3">Status</th>
                <th className="px-6 py-3">Date</th>
                <th className="px-6 py-3 text-center">Actions</th>
              </tr>
            </thead>
            <tbody>
              {invoices.map((inv) => {
                const due = Math.max(
                  0,
                  inv.totalPaise + (inv.lateFeePaise || 0) - inv.paidPaise
                );
                const isOverdue =
                  (inv.status === "unpaid" || inv.status === "partial") &&
                  new Date(inv.dueAt) < new Date();

                return (
                  <tr key={inv._id} className="border-b border-slate-200 hover:bg-slate-50 transition">
                    <td className="px-6 py-3 font-mono text-indigo-600">{inv.invoiceNumber}</td>
                    <td className="px-6 py-3">
                      <div>
                        <p className="font-medium text-slate-900">
                          {(inv.residentId as unknown as { name: string })?.name}
                        </p>
                        <p className="text-xs text-slate-500">
                          {(inv.residentId as unknown as { phone: string })?.phone}
                        </p>
                      </div>
                    </td>
                    <td className="px-6 py-3">{inv.period}</td>
                    <td className="px-6 py-3 text-right font-medium">
                      {formatINR(inv.totalPaise + (inv.lateFeePaise || 0))}
                    </td>
                    <td className="px-6 py-3 text-right text-emerald-600 font-medium">
                      {formatINR(inv.paidPaise)}
                    </td>
                    <td className="px-6 py-3 text-right font-medium">
                      <span
                        className={
                          due > 0
                            ? "text-red-600"
                            : "text-emerald-600"
                        }
                      >
                        {formatINR(due)}
                      </span>
                    </td>
                    <td className="px-6 py-3">
                      <span
                        className={`px-2.5 py-1.5 rounded-full text-xs font-semibold border ${getStatusColor(
                          isOverdue ? "overdue" : inv.status
                        )}`}
                      >
                        {isOverdue ? "Overdue" : inv.status.charAt(0).toUpperCase() + inv.status.slice(1)}
                      </span>
                    </td>
                    <td className="px-6 py-3 text-xs text-slate-500">
                      {formatDate(inv.createdAt)}
                    </td>
                    <td className="px-6 py-3 text-center">
                      <button
                        onClick={() => {
                          setSelectedResident(
                            (inv.residentId as unknown as { _id?: string })?._id || ""
                          );
                          setShowHistoryModal(true);
                        }}
                        className="p-1.5 hover:bg-indigo-100 rounded-lg transition text-indigo-600 hover:text-indigo-700"
                        title="View history"
                      >
                        <Eye className="w-4 h-4" />
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* Billing History Modal */}
      {showHistoryModal && selectedResident && (
        <BillingHistoryModal
          residentId={selectedResident}
          onClose={() => {
            setShowHistoryModal(false);
            setSelectedResident(null);
          }}
        />
      )}
    </div>
  );
}
