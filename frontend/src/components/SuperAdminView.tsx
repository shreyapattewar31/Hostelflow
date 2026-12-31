"use client";

import { useEffect, useState } from "react";
import { Ban, Building2, Download, Eye, PauseCircle, PlayCircle, Plus, RefreshCw, Search, Shield, X } from "lucide-react";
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
  const [planForm, setPlanForm] = useState({
    code: "",
    name: "",
    priceRupees: "0",
    isCustomPricing: false,
    bedLimit: "50",
    hostelLimit: "1",
    features: "",
  });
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

  const savePlan = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch("/admin/plans", {
        method: "POST",
        body: JSON.stringify({
          code: planForm.code.trim().toLowerCase(),
          name: planForm.name.trim(),
          isCustomPricing: planForm.isCustomPricing,
          customPricingLabel: planForm.isCustomPricing ? "Custom Quote" : undefined,
          priceMonthlyPaise: planForm.isCustomPricing ? 0 : Math.round(Number(planForm.priceRupees || 0) * 100),
          bedLimit: planForm.isCustomPricing && (!planForm.bedLimit || Number(planForm.bedLimit) <= 0) ? -1 : Number(planForm.bedLimit),
          hostelLimit: Number(planForm.hostelLimit),
          features: planForm.features.split(",").map((s) => s.trim()).filter(Boolean),
        }),
      });
      setShowPlanModal(false);
      setPlanForm({ code: "", name: "", priceRupees: "0", isCustomPricing: false, bedLimit: "50", hostelLimit: "1", features: "" });
      setMsg("Plan saved.");
      load();
    } catch (err) {
      setMsg(err instanceof Error ? err.message : "Failed to save plan");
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
            onClick={() => setShowPlanModal(true)}
            className="inline-flex items-center gap-1 px-3 py-1.5 bg-indigo-600 text-white text-xs font-semibold rounded-lg"
          >
            <Plus className="w-3.5 h-3.5" /> Create / Edit Plan
          </button>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
          {plans.map((p) => (
            <div key={p._id} className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm flex flex-col">
              <div className="font-bold text-slate-900">{p.name}</div>
              <div className="text-lg font-extrabold text-indigo-600 mt-1">
                {p.isCustomPricing
                  ? p.customPricingLabel || "Custom Quote"
                  : p.priceMonthlyPaise === 0
                  ? "Free"
                  : formatINR(p.priceMonthlyPaise)}
                {!p.isCustomPricing && p.priceMonthlyPaise > 0 && (
                  <span className="text-xs font-normal text-slate-500">/mo</span>
                )}
              </div>
              <div className="text-xs text-slate-500 mt-2">
                {p.bedLimit === -1 ? ">750 beds (configurable)" : `${p.bedLimit} beds`} ·{" "}
                {p.hostelLimit === -1 ? "Unlimited hostels" : `${p.hostelLimit} hostel(s)`}
              </div>
              <ul className="mt-3 space-y-1 text-xs text-slate-600">
                {p.features.map((f) => <li key={f}>• {f}</li>)}
              </ul>
            </div>
          ))}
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
          <div className="bg-white rounded-xl max-w-md w-full p-6 shadow-xl">
            <div className="flex justify-between items-center mb-4">
              <h3 className="font-bold text-slate-900">Create / Edit SaaS Plan</h3>
              <button onClick={() => setShowPlanModal(false)}><X className="w-4 h-4" /></button>
            </div>
            <form onSubmit={savePlan} className="space-y-3">
              <div className="grid grid-cols-2 gap-3">
                <input required placeholder="Code (e.g. growth)" className="px-3 py-2 border rounded-lg text-sm" value={planForm.code} onChange={(e) => setPlanForm({ ...planForm, code: e.target.value })} />
                <input required placeholder="Display Name" className="px-3 py-2 border rounded-lg text-sm" value={planForm.name} onChange={(e) => setPlanForm({ ...planForm, name: e.target.value })} />
              </div>
              <label className="flex items-center gap-2 text-xs text-slate-700">
                <input
                  type="checkbox"
                  checked={planForm.isCustomPricing}
                  onChange={(e) =>
                    setPlanForm({
                      ...planForm,
                      isCustomPricing: e.target.checked,
                      priceRupees: e.target.checked ? "0" : planForm.priceRupees,
                      bedLimit: e.target.checked ? "-1" : "50",
                    })
                  }
                />
                Custom Quote pricing (configurable &gt;750 beds)
              </label>
              <div className="grid grid-cols-3 gap-2">
                <input
                  type="number"
                  min="0"
                  disabled={planForm.isCustomPricing}
                  required={!planForm.isCustomPricing}
                  placeholder="₹/mo"
                  className="px-3 py-2 border rounded-lg text-sm disabled:bg-slate-100"
                  value={planForm.priceRupees}
                  onChange={(e) => setPlanForm({ ...planForm, priceRupees: e.target.value })}
                />
                <input
                  type="number"
                  min="-1"
                  required
                  placeholder="Beds (-1=custom)"
                  className="px-3 py-2 border rounded-lg text-sm"
                  value={planForm.bedLimit}
                  onChange={(e) => setPlanForm({ ...planForm, bedLimit: e.target.value })}
                />
                <input
                  type="number"
                  min="-1"
                  required
                  placeholder="Hostels (-1=∞)"
                  className="px-3 py-2 border rounded-lg text-sm"
                  value={planForm.hostelLimit}
                  onChange={(e) => setPlanForm({ ...planForm, hostelLimit: e.target.value })}
                />
              </div>
              <input placeholder="Features (comma-separated)" className="w-full px-3 py-2 border rounded-lg text-sm" value={planForm.features} onChange={(e) => setPlanForm({ ...planForm, features: e.target.value })} />
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setShowPlanModal(false)} className="px-4 py-2 text-xs border rounded-lg">Cancel</button>
                <button type="submit" className="px-4 py-2 text-xs bg-indigo-600 text-white rounded-lg font-semibold">Save Plan</button>
              </div>
            </form>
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
