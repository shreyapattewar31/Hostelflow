"use client";

import { useEffect, useState } from "react";
import { Ban, Building2, Download, Edit2, Eye, PauseCircle, PlayCircle, Plus, RefreshCw, Search, Shield, Trash2, X } from "lucide-react";
import { API_BASE, apiFetch, formatDate, formatINR, loadSession, logApiError } from "@/lib/api";

interface OrgRow {
  _id: string;
  name: string;
  city?: string;
  contactPhone: string;
  subscriptionStatus: string;
  renewsAt: string;
  customBedLimit?: number;
  effectiveBedLimit?: number;
  bedPercentUsed?: number;
  bedLimitWarning?: boolean;
  bedLimitReached?: boolean;
  isExpired?: boolean;
  daysToExpiry?: number;
  planId?: {
    _id?: string;
    code?: string;
    name: string;
    bedLimit: number;
    hostelLimit?: number;
    priceMonthlyPaise: number;
    isCustomPricing?: boolean;
    customPricingLabel?: string;
  };
  usage: { hostelsCount: number; bedsCount: number; residentsCount: number; usersCount: number };
  monthlyRevenueInvoiced?: number;
  monthlySubscriptionPaise?: number;
}

interface PlanRow {
  _id: string;
  name: string;
  code: string;
  priceMonthlyPaise: number;
  isCustomPricing?: boolean;
  customPricingLabel?: string;
  bedLimit: number;
  hostelLimit: number;
  features: string[];
}

interface OverviewData {
  platform: {
    organisations: {
      total: number;
      active: number;
      trial: number;
      pastDue?: number;
      readOnly?: number;
      suspended: number;
      cancelled?: number;
      expired: number;
    };
    infrastructure: { hostels: number; beds: number; residents: number };
    billing: {
      monthlySubscriptionMrrPaise?: number;
      customQuoteActiveOrgs?: number;
      monthlyCollectedRevenuePaise?: number;
      monthlyRevenueInvoiced: number;
      currency: string;
    };
  };
}

interface OrgInspectData {
  organisation: OrgRow;
  usage: { hostelsCount: number; bedsCount: number; residentsCount: number; usersCount: number };
  effectiveBedLimit: number;
  bedPercentUsed: number;
  enforcementViolations: string[];
  lifecycleNote: string;
  dataPreserved: boolean;
  isExpired: boolean;
  daysToExpiry: number;
}

interface AuditLogRow {
  _id: string;
  action: string;
  entity: string;
  userName?: string;
  at: string;
  after?: Record<string, unknown>;
}

export function SuperAdminView() {
  const [orgs, setOrgs] = useState<OrgRow[]>([]);
  const [plans, setPlans] = useState<PlanRow[]>([]);
  const [overview, setOverview] = useState<OverviewData["platform"] | null>(null);
  const [logs, setLogs] = useState<AuditLogRow[]>([]);
  const [retention, setRetention] = useState<{ eligibleResidentsForKycPurge: number; eligibleVisitorRecordsForPurge: number } | null>(null);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [msg, setMsg] = useState("");
  const [showPlanModal, setShowPlanModal] = useState(false);
  const [editingPlanId, setEditingPlanId] = useState<string | null>(null);
  const [planForm, setPlanForm] = useState({
    code: "",
    name: "",
    priceRupees: "0",
    isCustomPricing: false,
    bedLimit: "50",
    hostelLimit: "1",
    features: "",
  });
  const [deleteTarget, setDeleteTarget] = useState<PlanRow | null>(null);
  const [deactivateTarget, setDeactivateTarget] = useState<PlanRow | null>(null);
  const [cancelTarget, setCancelTarget] = useState<OrgRow | null>(null);
  const [cancelReason, setCancelReason] = useState("");
  const [inspectData, setInspectData] = useState<OrgInspectData | null>(null);

  const load = () => {
    const params = new URLSearchParams();
    if (search.trim()) params.set("search", search.trim());
    if (statusFilter) params.set("status", statusFilter);
    const qs = params.toString() ? `?${params.toString()}` : "";

    Promise.all([
      apiFetch<{ organisations: OrgRow[] }>(`/admin/organisations${qs}`),
      apiFetch<{ plans: PlanRow[] }>("/admin/plans"),
      apiFetch<OverviewData>("/admin/overview"),
      apiFetch<{ eligibleResidentsForKycPurge: number; eligibleVisitorRecordsForPurge: number }>("/admin/retention/preview").catch(() => null),
      apiFetch<{ logs: AuditLogRow[] }>("/audit-logs").catch(() => ({ logs: [] })),
    ])
      .then(([o, p, ov, ret, al]) => {
        setOrgs(o.organisations || []);
        setPlans(p.plans || []);
        setOverview(ov?.platform || null);
        if (ret) setRetention(ret);
        setLogs(al.logs || []);
      })
      .catch(logApiError);
  };

  useEffect(() => {
    load();
  }, [statusFilter]);

  const toggleStatus = async (org: OrgRow) => {
    const canReactivate = ["suspended", "read_only", "cancelled"].includes(org.subscriptionStatus);
    const next = canReactivate ? "active" : "suspended";
    try {
      await apiFetch(`/admin/organisations/${org._id}/status`, {
        method: "PATCH",
        body: JSON.stringify({
          subscriptionStatus: next,
          reason: next === "suspended" ? "Admin suspension — data preserved in read-only mode" : "Reactivated",
        }),
      });
      setMsg(`${org.name} is now ${next.toUpperCase()}. All organisation data is preserved.`);
      load();
    } catch (err) {
      setMsg(err instanceof Error ? err.message : "Update failed");
    }
  };

  const inspectOrg = async (org: OrgRow) => {
    try {
      const data = await apiFetch<OrgInspectData>(`/admin/organisations/${org._id}`);
      setInspectData(data);
      load();
    } catch (err) {
      setMsg(err instanceof Error ? err.message : "Could not inspect organisation");
    }
  };

  const changePlan = async (org: OrgRow, newPlanCode: string) => {
    try {
      await apiFetch(`/admin/organisations/${org._id}/plan`, {
        method: "PATCH",
        body: JSON.stringify({ newPlanCode }),
      });
      setMsg(`Plan updated for ${org.name}.`);
      load();
    } catch (err) {
      setMsg(err instanceof Error ? err.message : "Plan change failed");
    }
  };

  const renewOrg = async (org: OrgRow) => {
    try {
      await apiFetch(`/admin/organisations/${org._id}/renew`, { method: "POST" });
      setMsg(`Renewed ${org.name} for 30 days.`);
      load();
    } catch (err) {
      setMsg(err instanceof Error ? err.message : "Renewal failed");
    }
  };

  const confirmCancel = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cancelTarget) return;
    try {
      await apiFetch(`/admin/organisations/${cancelTarget._id}/cancel`, {
        method: "POST",
        body: JSON.stringify({ reason: cancelReason.trim() || "Cancelled by Super Admin" }),
      });
      setMsg(`Subscription cancelled for ${cancelTarget.name}. All data is preserved in read-only mode.`);
      setCancelTarget(null);
      setCancelReason("");
      load();
    } catch (err) {
      setMsg(err instanceof Error ? err.message : "Cancellation failed");
    }
  };

  const resetPlanForm = () => {
    setPlanForm({
      code: "",
      name: "",
      priceRupees: "0",
      isCustomPricing: false,
      bedLimit: "50",
      hostelLimit: "1",
      features: "",
    });
    setEditingPlanId(null);
  };

  const openCreatePlanModal = () => {
    resetPlanForm();
    setShowPlanModal(true);
  };

  const openEditPlanModal = (plan: PlanRow) => {
    setEditingPlanId(plan._id);
    setPlanForm({
      code: plan.code,
      name: plan.name,
      priceRupees: String(Math.floor(plan.priceMonthlyPaise / 100)),
      isCustomPricing: plan.isCustomPricing || false,
      bedLimit: String(plan.bedLimit),
      hostelLimit: String(plan.hostelLimit),
      features: plan.features.join(", "),
    });
    setShowPlanModal(true);
  };

  const savePlan = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      // Comprehensive validation (9 checks)
      
      // 1. Plan Code: min 2 chars, lowercase only, no spaces
      const code = planForm.code.trim().toLowerCase();
      if (code.length < 2) {
        throw new Error("Plan Code must be at least 2 characters");
      }
      if (!/^[a-z0-9_-]+$/.test(code)) {
        throw new Error("Plan Code must be lowercase alphanumeric, underscore, or hyphen (no spaces)");
      }

      // 2. Display Name: min 2 chars
      const name = planForm.name.trim();
      if (name.length < 2) {
        throw new Error("Display Name must be at least 2 characters");
      }

      // 3. Price: cannot be negative (non-custom only)
      const price = Number(planForm.priceRupees || 0);
      if (!planForm.isCustomPricing && price < 0) {
        throw new Error("Monthly Price cannot be negative");
      }

      // 4. Custom pricing: price must be 0, beds must be -1
      if (planForm.isCustomPricing && price !== 0) {
        throw new Error("Custom pricing must have price set to 0 (quote separately)");
      }

      // 5. Beds: positive or -1, not 0
      const beds = Number(planForm.bedLimit);
      if (beds === 0) {
        throw new Error("Maximum Beds must be a positive number or -1 for unlimited");
      }

      // 6. Hostels: positive or -1, not 0
      const hostels = Number(planForm.hostelLimit);
      if (hostels === 0) {
        throw new Error("Maximum Hostels must be a positive number or -1 for unlimited");
      }

      // 7. Custom pricing with positive beds: error
      if (planForm.isCustomPricing && beds > 0) {
        throw new Error("Custom pricing plans must have Maximum Beds set to -1 (unlimited, >750)");
      }

      // 8. Features: at least one required
      const features = planForm.features.split(",").map((s) => s.trim()).filter(Boolean);
      if (features.length === 0) {
        throw new Error("At least one feature must be included");
      }

      // 9. Field regex: Plan Code matches ^[a-z0-9_-]+$
      if (!/^[a-z0-9_-]+$/.test(code)) {
        throw new Error("Plan Code contains invalid characters");
      }

      // All validations passed, send to backend
      const endpoint = editingPlanId ? `/admin/plans/${editingPlanId}` : "/admin/plans";
      const method = editingPlanId ? "PUT" : "POST";

      await apiFetch(endpoint, {
        method,
        body: JSON.stringify({
          code,
          name,
          isCustomPricing: planForm.isCustomPricing,
          customPricingLabel: planForm.isCustomPricing ? "Custom Quote" : undefined,
          priceMonthlyPaise: planForm.isCustomPricing ? 0 : Math.round(price * 100),
          bedLimit: beds,
          hostelLimit: hostels,
          features,
        }),
      });
      setShowPlanModal(false);
      resetPlanForm();
      setMsg(editingPlanId ? "Plan updated successfully." : "Plan created successfully.");
      load();
    } catch (err) {
      setMsg(err instanceof Error ? err.message : "Failed to save plan");
    }
  };

  const isPlanInUse = (planId: string): boolean => {
    return orgs.some((o) => o.planId?._id === planId);
  };

  const isSystemPlan = (plan: PlanRow): boolean => {
    // Essential system plans that shouldn't be deleted
    return ["starter", "growth", "business", "enterprise"].includes(plan.code.toLowerCase());
  };

  const confirmDeletePlan = async () => {
    if (!deleteTarget) return;
    try {
      if (isSystemPlan(deleteTarget)) {
        throw new Error("Cannot delete essential system plans");
      }
      if (isPlanInUse(deleteTarget._id)) {
        throw new Error("Cannot delete plans assigned to organisations. Deactivate instead.");
      }
      await apiFetch(`/admin/plans/${deleteTarget._id}`, { method: "DELETE" });
      setMsg("Plan deleted successfully.");
      setDeleteTarget(null);
      load();
    } catch (err) {
      setMsg(err instanceof Error ? err.message : "Failed to delete plan");
    }
  };

  const confirmDeactivatePlan = async () => {
    if (!deactivateTarget) return;
    try {
      await apiFetch(`/admin/plans/${deactivateTarget._id}`, {
        method: "PATCH",
        body: JSON.stringify({ isActive: false }),
      });
      setMsg("Plan deactivated successfully. Existing subscriptions preserved.");
      setDeactivateTarget(null);
      load();
    } catch (err) {
      setMsg(err instanceof Error ? err.message : "Failed to deactivate plan");
    }
  };

  const runRetention = async () => {
    try {
      const res = await apiFetch<{ kycPurgedResidents: number; visitorsPurged: number }>("/admin/retention/run", {
        method: "POST",
      });
      setMsg(`DPDP cleanup complete: ${res.kycPurgedResidents} resident KYC set(s) cleared, ${res.visitorsPurged} old visitor log(s) deleted.`);
      load();
    } catch (err) {
      setMsg(err instanceof Error ? err.message : "Cleanup failed");
    }
  };

  const exportAuditCsv = async () => {
    try {
      const session = loadSession();
      const res = await fetch(`${API_BASE}/audit-logs/export`, {
        headers: session.token ? { Authorization: `Bearer ${session.token}` } : {},
      });
      if (!res.ok) throw new Error("Export failed");
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "hostelflow-audit-logs.csv";
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      setMsg(err instanceof Error ? err.message : "Audit export failed");
    }
  };

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        {[
          { label: "Total Organisations", value: overview?.organisations.total ?? 0, sub: undefined },
          {
            label: "Active / Trial",
            value: (overview?.organisations.active ?? 0) + (overview?.organisations.trial ?? 0),
            sub: `${overview?.organisations.active ?? 0} active · ${overview?.organisations.trial ?? 0} trial`,
          },
          { label: "Total Hostels", value: overview?.infrastructure.hostels ?? 0, sub: `${overview?.infrastructure.beds ?? 0} total beds` },
          {
            label: "Monthly Sub. MRR",
            value: formatINR(overview?.billing.monthlySubscriptionMrrPaise ?? 0),
            sub: `Collected rent: ${formatINR(overview?.billing.monthlyCollectedRevenuePaise ?? overview?.billing.monthlyRevenueInvoiced ?? 0)}${
              (overview?.billing.customQuoteActiveOrgs ?? 0) > 0
                ? ` · +${overview?.billing.customQuoteActiveOrgs} custom quote`
                : ""
            }`,
          },
        ].map((k) => (
          <div key={k.label} className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm">
            <div className="text-xs font-semibold text-slate-500 uppercase">{k.label}</div>
            <div className="text-2xl font-bold text-slate-900 mt-1">{k.value}</div>
            {k.sub && <div className="text-[11px] text-slate-500 mt-1">{k.sub}</div>}
          </div>
        ))}
      </div>

      {msg && (
        <div className="p-3 bg-indigo-50 text-indigo-800 border border-indigo-200 rounded-lg text-sm flex justify-between items-center">
          <span>{msg}</span>
          <button onClick={() => setMsg("")}><X className="w-4 h-4" /></button>
        </div>
      )}

      {/* Organisations Table + Filters */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-100 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 font-semibold text-slate-900">
            <Building2 className="w-4 h-4 text-indigo-600" /> Organisations & Subscriptions (ORG-4)
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2" />
              <input
                placeholder="Search name, phone..."
                className="pl-8 pr-3 py-1.5 border rounded-lg text-xs"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                onKeyDown={(e) => { if (e.key === "Enter") load(); }}
              />
            </div>
            <select className="px-2.5 py-1.5 border rounded-lg text-xs" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
              <option value="">All Statuses</option>
              <option value="trial">Trial</option>
              <option value="active">Active</option>
              <option value="past_due">Past Due</option>
              <option value="read_only">Read-only</option>
              <option value="suspended">Suspended</option>
              <option value="cancelled">Cancelled</option>
            </select>
            <button onClick={load} className="px-2.5 py-1.5 border rounded-lg text-xs hover:bg-slate-50">Apply</button>
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-xs uppercase text-slate-500">
              <tr>
                <th className="text-left px-4 py-3">Organisation</th>
                <th className="text-left px-4 py-3">Plan</th>
                <th className="text-left px-4 py-3">Beds Used</th>
                <th className="text-left px-4 py-3">Status</th>
                <th className="text-left px-4 py-3">Renews</th>
                <th className="text-right px-4 py-3">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {orgs.map((o) => {
                const limit = o.effectiveBedLimit ?? o.planId?.bedLimit ?? 50;
                const isCustomBeds = limit === -1;
                const pct = isCustomBeds ? 0 : Math.min(100, o.bedPercentUsed ?? Math.round((o.usage.bedsCount / limit) * 100));
                const canReactivate = ["suspended", "read_only", "cancelled"].includes(o.subscriptionStatus);
                return (
                  <tr key={o._id}>
                    <td className="px-4 py-3">
                      <div className="font-semibold text-slate-900">{o.name}</div>
                      <div className="text-xs text-slate-500">{o.city} · {o.contactPhone}</div>
                    </td>
                    <td className="px-4 py-3">
                      <select
                        className="px-2 py-1 border rounded text-xs"
                        value={o.planId?.code || ""}
                        onChange={(e) => changePlan(o, e.target.value)}
                      >
                        {plans.map((p) => (
                          <option key={p._id} value={p.code}>{p.name}</option>
                        ))}
                      </select>
                    </td>
                    <td className="px-4 py-3">
                      <div className="text-xs font-medium">
                        {isCustomBeds
                          ? `${o.usage.bedsCount} / Custom (>750)`
                          : `${o.usage.bedsCount} / ${limit} (${pct}%)`}
                      </div>
                      {!isCustomBeds && (
                        <>
                          <div className="w-24 bg-slate-100 h-1.5 rounded-full mt-1">
                            <div
                              className={`h-full rounded-full ${pct >= 100 ? "bg-rose-600" : pct >= 90 ? "bg-amber-500" : "bg-indigo-500"}`}
                              style={{ width: `${pct}%` }}
                            />
                          </div>
                          {pct >= 100 ? (
                            <div className="text-[10px] font-semibold text-rose-600 mt-0.5">Limit reached (blocked)</div>
                          ) : pct >= 90 ? (
                            <div className="text-[10px] font-semibold text-amber-600 mt-0.5">90%+ warning</div>
                          ) : null}
                        </>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      <span
                        className={`px-2 py-0.5 rounded-full text-xs font-semibold capitalize ${
                          o.subscriptionStatus === "suspended" || o.subscriptionStatus === "cancelled" || o.subscriptionStatus === "read_only"
                            ? "bg-rose-100 text-rose-700"
                            : o.subscriptionStatus === "trial" || o.subscriptionStatus === "past_due"
                            ? "bg-amber-100 text-amber-700"
                            : "bg-emerald-100 text-emerald-700"
                        }`}
                      >
                        {o.subscriptionStatus.replace("_", " ")}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-500">
                      <div>{formatDate(o.renewsAt)}</div>
                      {o.subscriptionStatus === "trial" && typeof o.daysToExpiry === "number" && (
                        <div className={`text-[10px] ${o.daysToExpiry <= 0 ? "text-rose-600 font-semibold" : "text-slate-400"}`}>
                          {o.daysToExpiry <= 0 ? "Trial expired" : `${o.daysToExpiry}d left`}
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-3 text-right space-x-1.5 whitespace-nowrap">
                      <button
                        onClick={() => inspectOrg(o)}
                        className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg text-xs border border-slate-200 text-slate-600 hover:bg-slate-100"
                        title="Audited read-only support view"
                      >
                        <Eye className="w-3 h-3" />
                      </button>
                      <button
                        onClick={() => renewOrg(o)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-semibold bg-indigo-50 text-indigo-700 border border-indigo-200 hover:bg-indigo-100"
                      >
                        <RefreshCw className="w-3 h-3" /> +30d
                      </button>
                      <button
                        onClick={() => toggleStatus(o)}
                        className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-semibold ${
                          canReactivate
                            ? "bg-emerald-600 text-white hover:bg-emerald-700"
                            : "bg-rose-50 text-rose-700 border border-rose-200 hover:bg-rose-100"
                        }`}
                      >
                        {canReactivate ? <PlayCircle className="w-3 h-3" /> : <PauseCircle className="w-3 h-3" />}
                        {canReactivate ? "Reactivate" : "Suspend"}
                      </button>
                      {o.subscriptionStatus !== "cancelled" && (
                        <button
                          onClick={() => setCancelTarget(o)}
                          className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg text-xs border border-slate-200 text-slate-600 hover:bg-slate-100"
                          title="Cancel subscription (preserves all data — never deletes)"
                        >
                          <Ban className="w-3 h-3" />
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* SaaS Plans */}
      <div>
        <div className="flex items-center justify-between mb-3">
          <h3 className="text-sm font-bold text-slate-800 flex items-center gap-2">
            <Shield className="w-4 h-4 text-indigo-600" /> SaaS Plans
          </h3>
          <button
            onClick={openCreatePlanModal}
            className="inline-flex items-center gap-1 px-3 py-1.5 bg-indigo-600 text-white text-xs font-semibold rounded-lg hover:bg-indigo-700 transition"
          >
            <Plus className="w-3.5 h-3.5" /> Create Plan
          </button>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {plans.map((p) => {
            const inUse = isPlanInUse(p._id);
            const isSystem = isSystemPlan(p);
            return (
              <div key={p._id} className="bg-slate-800 rounded-xl border border-slate-700 p-5 shadow-lg flex flex-col hover:border-slate-600 transition">
                {/* Header with title and action buttons */}
                <div className="flex items-start justify-between mb-3">
                  <div className="flex-1">
                    <div className="font-bold text-white text-lg">{p.name}</div>
                  </div>
                  <div className="flex items-center gap-2 ml-3">
                    <button
                      onClick={() => openEditPlanModal(p)}
                      className="p-1.5 text-slate-400 hover:text-indigo-400 hover:bg-slate-700 rounded-lg transition"
                      title="Edit Plan"
                    >
                      <Edit2 className="w-4 h-4" />
                    </button>
                    <button
                      onClick={() => isSystem ? setMsg("Cannot delete essential system plans") : setDeleteTarget(p)}
                      disabled={isSystem || inUse}
                      className={`p-1.5 rounded-lg transition ${
                        isSystem || inUse
                          ? "text-slate-500 cursor-not-allowed"
                          : "text-slate-400 hover:text-rose-400 hover:bg-slate-700"
                      }`}
                      title={isSystem ? "System plan - cannot delete" : inUse ? "Plan in use - deactivate instead" : "Delete Plan"}
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                {/* Price */}
                <div className="text-2xl font-extrabold text-indigo-400 mb-1">
                  {p.isCustomPricing
                    ? p.customPricingLabel || "Custom Quote"
                    : p.priceMonthlyPaise === 0
                    ? "Free"
                    : formatINR(p.priceMonthlyPaise)}
                  {!p.isCustomPricing && p.priceMonthlyPaise > 0 && (
                    <span className="text-sm font-normal text-slate-400">/month</span>
                  )}
                </div>

                {/* Capacity info */}
                <div className="text-sm text-slate-300 mb-3">
                  {p.bedLimit === -1 ? ">750 beds" : `${p.bedLimit} beds`} · {p.hostelLimit === -1 ? "Unlimited" : `${p.hostelLimit}`} hostel(s)
                </div>

                {/* Divider */}
                <div className="border-t border-slate-700 my-3"></div>

                {/* Features */}
                <ul className="space-y-1 text-xs text-slate-400 mb-4 flex-1">
                  {p.features.slice(0, 3).map((f) => (
                    <li key={f} className="flex items-start gap-2">
                      <span className="text-indigo-400 mt-0.5">✓</span>
                      <span>{f}</span>
                    </li>
                  ))}
                  {p.features.length > 3 && (
                    <li className="text-slate-500 italic">+{p.features.length - 3} more</li>
                  )}
                </ul>

                {/* Bottom actions */}
                <div className="flex gap-2">
                  <button
                    onClick={() => openEditPlanModal(p)}
                    className="flex-1 flex items-center justify-center gap-1 px-2 py-2 text-xs font-semibold text-indigo-400 border border-indigo-400/30 rounded-lg hover:bg-indigo-400/10 transition"
                  >
                    <Edit2 className="w-3 h-3" /> Edit Plan
                  </button>
                  {inUse ? (
                    <button
                      onClick={() => setDeactivateTarget(p)}
                      className="flex-1 flex items-center justify-center gap-1 px-2 py-2 text-xs font-semibold text-slate-400 border border-slate-600 rounded-lg hover:bg-slate-700 transition"
                    >
                      <PauseCircle className="w-3 h-3" /> Deactivate
                    </button>
                  ) : (
                    <button
                      onClick={() => setDeleteTarget(p)}
                      disabled={isSystem}
                      className={`flex-1 flex items-center justify-center gap-1 px-2 py-2 text-xs font-semibold rounded-lg transition ${
                        isSystem
                          ? "text-slate-500 border border-slate-700 cursor-not-allowed"
                          : "text-rose-400 border border-rose-400/30 hover:bg-rose-400/10"
                      }`}
                    >
                      <Trash2 className="w-3 h-3" /> Delete
                    </button>
                  )}
                </div>

                {/* Status badges */}
                {isSystem && (
                  <div className="mt-2 px-2 py-1 bg-slate-700 text-slate-300 text-xs rounded font-medium text-center">
                    System Plan
                  </div>
                )}
                {inUse && (
                  <div className="mt-2 px-2 py-1 bg-indigo-900/30 text-indigo-300 text-xs rounded font-medium text-center">
                    In Use ({orgs.filter((o) => o.planId?._id === p._id).length} org{orgs.filter((o) => o.planId?._id === p._id).length !== 1 ? "s" : ""})
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* DPDP Retention Cleanup & Audit Log Viewer */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <div className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm space-y-3">
          <h3 className="text-sm font-bold text-slate-900">DPDP Data Retention Cleanup</h3>
          <p className="text-xs text-slate-500">
            Purges ID proofs 90 days after deposit settlement and deletes visitor logs older than 12 months.
          </p>
          {retention && (
            <div className="text-xs space-y-1 bg-slate-50 p-3 rounded-lg border">
              <div>Residents eligible for KYC purge: <strong>{retention.eligibleResidentsForKycPurge}</strong></div>
              <div>Visitor logs older than 12 mo: <strong>{retention.eligibleVisitorRecordsForPurge}</strong></div>
            </div>
          )}
          <button
            onClick={runRetention}
            className="w-full py-2 bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold rounded-lg"
          >
            Run Retention Cleanup
          </button>
        </div>

        <div className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm lg:col-span-2 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-slate-900">Recent Platform Audit Logs</h3>
            <button onClick={exportAuditCsv} className="inline-flex items-center gap-1 px-2.5 py-1 border rounded-lg text-xs font-semibold hover:bg-slate-50">
              <Download className="w-3.5 h-3.5" /> Export CSV
            </button>
          </div>
          <div className="max-h-56 overflow-y-auto divide-y divide-slate-100 text-xs">
            {logs.slice(0, 25).map((l) => (
              <div key={l._id} className="py-2 flex justify-between gap-2">
                <div>
                  <span className="font-mono font-semibold text-slate-800">{l.action}</span>
                  <span className="text-slate-500 ml-2">{l.entity} · {l.userName || "System"}</span>
                </div>
                <span className="text-slate-400 shrink-0">{formatDate(l.at)}</span>
              </div>
            ))}
            {logs.length === 0 && <div className="text-slate-400 py-4 text-center">No audit logs recorded yet.</div>}
          </div>
        </div>
      </div>

      {/* Create / Edit Plan Modal */}
      {showPlanModal && (
        <div className="fixed inset-0 bg-slate-900/40 z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl max-w-2xl w-full max-h-[90vh] overflow-y-auto shadow-xl">
            <div className="sticky top-0 flex justify-between items-center p-6 bg-white border-b border-slate-200">
              <h3 className="font-bold text-slate-900 text-lg">{editingPlanId ? "Edit SaaS Plan" : "Create SaaS Plan"}</h3>
              <button onClick={() => { setShowPlanModal(false); resetPlanForm(); }} className="p-1 hover:bg-slate-100 rounded-lg"><X className="w-5 h-5 text-slate-500" /></button>
            </div>

            <form onSubmit={savePlan} className="p-6 space-y-6">
              {/* Plan Code and Display Name */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                {/* Plan Code */}
                <div className="space-y-2">
                  <label className="block text-sm font-semibold text-slate-900">
                    Plan Code <span className="text-rose-500">*</span>
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="e.g. starter, growth, business"
                    className="w-full px-4 py-2.5 border border-slate-300 rounded-lg text-sm focus:ring-2 focus:ring-indigo-500 focus:border-transparent transition"
                    value={planForm.code}
                    onChange={(e) => setPlanForm({ ...planForm, code: e.target.value.toLowerCase().trim() })}
                    maxLength={30}
                  />
                  <p className="text-xs text-slate-500">Unique identifier (lowercase, no spaces)</p>
                </div>

                {/* Display Name */}
                <div className="space-y-2">
                  <label className="block text-sm font-semibold text-slate-900">
                    Display Name <span className="text-rose-500">*</span>
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="e.g. Starter, Growth, Premium"
                    className="w-full px-4 py-2.5 border border-slate-300 rounded-lg text-sm focus:ring-2 focus:ring-indigo-500 focus:border-transparent transition"
                    value={planForm.name}
                    onChange={(e) => setPlanForm({ ...planForm, name: e.target.value })}
                    maxLength={50}
                  />
                  <p className="text-xs text-slate-500">Shown to users in UI</p>
                </div>
              </div>

              {/* Custom Quote Pricing Checkbox */}
              <div className="bg-slate-50 border border-slate-200 rounded-lg p-4">
                <label className="flex items-center gap-3 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={planForm.isCustomPricing}
                    onChange={(e) =>
                      setPlanForm({
                        ...planForm,
                        isCustomPricing: e.target.checked,
                        priceRupees: e.target.checked ? "0" : "999",
                        bedLimit: e.target.checked ? "-1" : "50",
                      })
                    }
                    className="w-4 h-4 text-indigo-600 rounded focus:ring-2 focus:ring-indigo-500"
                  />
                  <span className="text-sm font-semibold text-slate-900">Custom Quote Pricing</span>
                </label>
                <p className="text-xs text-slate-600 mt-2 ml-7">Enable for enterprise plans with configurable limits (&gt;750 beds)</p>
              </div>

              {/* Pricing Section */}
              <div className="space-y-2">
                <label className="block text-sm font-semibold text-slate-900">
                  Monthly Price (₹, before GST) {!planForm.isCustomPricing && <span className="text-rose-500">*</span>}
                </label>
                <div className="relative">
                  <span className="absolute left-4 top-2.5 text-slate-500 font-semibold">₹</span>
                  <input
                    type="number"
                    min="0"
                    step="100"
                    disabled={planForm.isCustomPricing}
                    required={!planForm.isCustomPricing}
                    placeholder="e.g. 499, 1499, 3999"
                    className="w-full pl-8 pr-4 py-2.5 border border-slate-300 rounded-lg text-sm focus:ring-2 focus:ring-indigo-500 focus:border-transparent disabled:bg-slate-100 disabled:text-slate-400 transition"
                    value={planForm.priceRupees}
                    onChange={(e) => setPlanForm({ ...planForm, priceRupees: e.target.value })}
                  />
                </div>
                {planForm.isCustomPricing && (
                  <p className="text-xs text-slate-500">Disabled for custom pricing — price quoted separately per org</p>
                )}
                {!planForm.isCustomPricing && (
                  <p className="text-xs text-slate-500">Per month, before GST. Leave 0 for free tier (trial)</p>
                )}
              </div>

              {/* Capacity Limits */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                {/* Maximum Beds */}
                <div className="space-y-2">
                  <label className="block text-sm font-semibold text-slate-900">
                    Maximum Beds <span className="text-rose-500">*</span>
                  </label>
                  <input
                    type="number"
                    min="-1"
                    required
                    placeholder="e.g. 50, 200, 750"
                    className="w-full px-4 py-2.5 border border-slate-300 rounded-lg text-sm focus:ring-2 focus:ring-indigo-500 focus:border-transparent transition"
                    value={planForm.bedLimit}
                    onChange={(e) => setPlanForm({ ...planForm, bedLimit: e.target.value })}
                  />
                  <p className="text-xs text-slate-500">Use -1 for unlimited (custom pricing only)</p>
                </div>

                {/* Maximum Hostels */}
                <div className="space-y-2">
                  <label className="block text-sm font-semibold text-slate-900">
                    Maximum Hostels <span className="text-rose-500">*</span>
                  </label>
                  <input
                    type="number"
                    min="-1"
                    required
                    placeholder="e.g. 1, 3, 5"
                    className="w-full px-4 py-2.5 border border-slate-300 rounded-lg text-sm focus:ring-2 focus:ring-indigo-500 focus:border-transparent transition"
                    value={planForm.hostelLimit}
                    onChange={(e) => setPlanForm({ ...planForm, hostelLimit: e.target.value })}
                  />
                  <p className="text-xs text-slate-500">Use -1 for unlimited</p>
                </div>
              </div>

              {/* Included Features */}
              <div className="space-y-2">
                <label className="block text-sm font-semibold text-slate-900">
                  Included Features <span className="text-rose-500">*</span>
                </label>
                <textarea
                  required
                  placeholder="e.g. Bed Management, Billing, Gate Management, Mess Management, Reports"
                  className="w-full px-4 py-2.5 border border-slate-300 rounded-lg text-sm focus:ring-2 focus:ring-indigo-500 focus:border-transparent transition"
                  rows={3}
                  value={planForm.features}
                  onChange={(e) => setPlanForm({ ...planForm, features: e.target.value })}
                />
                <p className="text-xs text-slate-500">Comma-separated list of feature names (e.g. "Leave Management, Visitor Tracking, Reports")</p>
              </div>

              {/* Form Actions */}
              <div className="border-t border-slate-200 pt-6 flex justify-end gap-3">
                <button
                  type="button"
                  onClick={() => setShowPlanModal(false)}
                  className="px-5 py-2.5 text-sm font-semibold border border-slate-300 text-slate-700 rounded-lg hover:bg-slate-50 transition"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-5 py-2.5 text-sm font-semibold bg-indigo-600 text-white rounded-lg hover:bg-indigo-700 focus:ring-2 focus:ring-indigo-500 focus:ring-offset-2 transition"
                >
                  Save Plan
                </button>
              </div>

              {/* Info Box */}
              <div className="bg-blue-50 border border-blue-200 rounded-lg p-4 space-y-2">
                <p className="text-xs font-semibold text-blue-900">ℹ️ Validation Rules</p>
                <ul className="text-xs text-blue-800 space-y-1 ml-4 list-disc">
                  <li>Plan Code must be unique and lowercase (no spaces)</li>
                  <li>Display Name is shown to users in plan selector</li>
                  <li>Custom pricing: price set to 0, beds must be -1</li>
                  <li>Regular pricing: provide price in rupees before GST</li>
                  <li>Use -1 for unlimited limits on custom plans only</li>
                  <li>Features are displayed in hostel owner dashboard</li>
                </ul>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Delete Plan Confirmation Modal */}
      {deleteTarget && (
        <div className="fixed inset-0 bg-slate-900/40 z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl max-w-sm w-full p-6 shadow-xl">
            <h3 className="font-bold text-slate-900 text-lg mb-2">Delete {deleteTarget.name}?</h3>
            <p className="text-sm text-slate-600 mb-4">
              This action cannot be undone. The plan will be permanently deleted from the system.
            </p>
            <div className="bg-rose-50 border border-rose-200 rounded-lg p-3 mb-4">
              <p className="text-xs text-rose-800">
                <strong>Warning:</strong> Make sure no organisations are using this plan. Deactivate instead if needed.
              </p>
            </div>
            <div className="flex justify-end gap-2">
              <button
                onClick={() => setDeleteTarget(null)}
                className="px-4 py-2 text-sm border border-slate-300 text-slate-700 rounded-lg hover:bg-slate-50 transition"
              >
                Cancel
              </button>
              <button
                onClick={confirmDeletePlan}
                className="px-4 py-2 text-sm bg-rose-600 text-white rounded-lg hover:bg-rose-700 font-semibold transition"
              >
                Delete Plan
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Deactivate Plan Confirmation Modal */}
      {deactivateTarget && (
        <div className="fixed inset-0 bg-slate-900/40 z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl max-w-sm w-full p-6 shadow-xl">
            <h3 className="font-bold text-slate-900 text-lg mb-2">Deactivate {deactivateTarget.name}?</h3>
            <p className="text-sm text-slate-600 mb-4">
              This plan will be hidden from new purchases, but all existing subscriptions and payment history will be preserved.
            </p>
            <div className="bg-blue-50 border border-blue-200 rounded-lg p-3 mb-4">
              <p className="text-xs text-blue-800">
                <strong>ℹ️ Impact:</strong> Organisations with active subscriptions can continue using this plan until renewal.
              </p>
            </div>
            <div className="flex justify-end gap-2">
              <button
                onClick={() => setDeactivateTarget(null)}
                className="px-4 py-2 text-sm border border-slate-300 text-slate-700 rounded-lg hover:bg-slate-50 transition"
              >
                Keep Active
              </button>
              <button
                onClick={confirmDeactivatePlan}
                className="px-4 py-2 text-sm bg-amber-600 text-white rounded-lg hover:bg-amber-700 font-semibold transition"
              >
                Deactivate Plan
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Cancel Subscription Modal */}
      {cancelTarget && (
        <div className="fixed inset-0 bg-slate-900/40 z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl max-w-sm w-full p-6 shadow-xl">
            <h3 className="font-bold text-slate-900">Cancel {cancelTarget.name}?</h3>
            <p className="text-xs text-slate-500 mt-1">
              All organisation data (hostels, beds, residents, billing, and audit logs) is preserved and never permanently deleted. Access switches to read-only.
            </p>
            <form onSubmit={confirmCancel} className="space-y-3 mt-3">
              <textarea required rows={2} placeholder="Cancellation reason..." className="w-full px-3 py-2 border rounded-lg text-sm" value={cancelReason} onChange={(e) => setCancelReason(e.target.value)} />
              <div className="flex justify-end gap-2">
                <button type="button" onClick={() => setCancelTarget(null)} className="px-4 py-2 text-xs border rounded-lg">Back</button>
                <button type="submit" className="px-4 py-2 text-xs bg-rose-600 text-white rounded-lg font-semibold">Cancel Subscription</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Audited Super Admin Support Inspection Modal */}
      {inspectData && (
        <div className="fixed inset-0 bg-slate-900/40 z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl max-w-md w-full p-6 shadow-xl space-y-4">
            <div className="flex justify-between items-start gap-2">
              <div>
                <h3 className="font-bold text-slate-900">{inspectData.organisation.name}</h3>
                <p className="text-xs text-slate-500">Audited read-only support view (logged to Audit Logs)</p>
              </div>
              <button onClick={() => setInspectData(null)}><X className="w-4 h-4" /></button>
            </div>
            <div className="bg-slate-50 border rounded-lg p-3 text-xs space-y-1">
              <div><strong>Status:</strong> <span className="capitalize">{inspectData.organisation.subscriptionStatus.replace("_", " ")}</span></div>
              <div><strong>Plan:</strong> {inspectData.organisation.planId?.name || "—"}</div>
              <div><strong>Lifecycle:</strong> {inspectData.lifecycleNote}</div>
              <div><strong>Data Preservation:</strong> {inspectData.dataPreserved ? "Confirmed (never deleted on suspend/cancel)" : "—"}</div>
            </div>
            <div className="grid grid-cols-2 gap-2 text-xs">
              <div className="border rounded-lg p-2.5">
                <div className="text-slate-500">Hostels</div>
                <div className="font-bold text-slate-900 text-sm">{inspectData.usage.hostelsCount}</div>
              </div>
              <div className="border rounded-lg p-2.5">
                <div className="text-slate-500">Beds Used</div>
                <div className="font-bold text-slate-900 text-sm">
                  {inspectData.effectiveBedLimit === -1
                    ? `${inspectData.usage.bedsCount} (Custom >750)`
                    : `${inspectData.usage.bedsCount} / ${inspectData.effectiveBedLimit} (${inspectData.bedPercentUsed}%)`}
                </div>
              </div>
              <div className="border rounded-lg p-2.5">
                <div className="text-slate-500">Active Residents</div>
                <div className="font-bold text-slate-900 text-sm">{inspectData.usage.residentsCount}</div>
              </div>
              <div className="border rounded-lg p-2.5">
                <div className="text-slate-500">Users</div>
                <div className="font-bold text-slate-900 text-sm">{inspectData.usage.usersCount}</div>
              </div>
            </div>
            {inspectData.enforcementViolations.length > 0 && (
              <div className="bg-amber-50 border border-amber-200 rounded-lg p-3 text-xs text-amber-900 space-y-1">
                <div className="font-semibold">Plan Enforcement Alerts</div>
                {inspectData.enforcementViolations.map((v) => (
                  <div key={v}>• {v}</div>
                ))}
              </div>
            )}
            <div className="flex justify-end">
              <button onClick={() => setInspectData(null)} className="px-4 py-2 text-xs border rounded-lg font-semibold hover:bg-slate-50">
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
