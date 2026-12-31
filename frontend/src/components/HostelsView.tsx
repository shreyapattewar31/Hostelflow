"use client";

import { useEffect, useState } from "react";
import { Building2, Edit3, Plus, Trash2, X, AlertTriangle, CheckCircle2 } from "lucide-react";
import { apiFetch, formatINR, formatTime12Hour } from "@/lib/api";
import { TimePicker12Hour } from "./TimePicker12Hour";

interface BedStats {
  totalBeds: number;
  occupied: number;
  onNotice: number;
  reserved: number;
  vacant: number;
  maintenance: number;
}

interface HostelBillingSettings {
  invoiceDay: number;
  dueDay: number;
  lateFeePerDayPaise: number;
  lateFeeCapPaise: number;
  securityDepositMonths: number;
  noticePeriodDays: number;
  gstEnabled: boolean;
  gstRatePercent: number;
  waiverLimitPaise: number;
}

interface HostelRow {
  _id: string;
  name: string;
  code: string;
  address: string;
  city: string;
  type: "boys" | "girls" | "coed";
  curfewTime: string;
  mealOptOutCutoffHour: number;
  billingSettings?: HostelBillingSettings;
  bedStats?: BedStats;
}

interface PlanUsage {
  currentBeds: number;
  limit: number;
  planName: string;
  percentUsed: number;
}

export function HostelsView({
  isOwner,
  isReadOnly,
  hostelLimit,
  onHostelsChanged,
  onUpgradeClick,
}: {
  isOwner: boolean;
  isReadOnly: boolean;
  hostelLimit?: number;
  onHostelsChanged?: () => void;
  onUpgradeClick?: () => void;
}) {
  const [hostels, setHostels] = useState<HostelRow[]>([]);
  const [planUsage, setPlanUsage] = useState<PlanUsage | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");

  const [showCreate, setShowCreate] = useState(false);
  const [createForm, setCreateForm] = useState({
    name: "",
    code: "",
    address: "",
    city: "",
    type: "coed" as "boys" | "girls" | "coed",
    curfewTime: "22:30",
    mealOptOutCutoffHour: "20",
  });

  const [editTarget, setEditTarget] = useState<HostelRow | null>(null);
  const [editForm, setEditForm] = useState({
    name: "",
    address: "",
    city: "",
    type: "coed" as "boys" | "girls" | "coed",
    curfewTime: "22:30",
    mealOptOutCutoffHour: "20",
    dueDay: "5",
    noticePeriodDays: "30",
    securityDepositMonths: "2",
    lateFeePerDayRupees: "50",
    lateFeeCapRupees: "500",
    gstEnabled: false,
  });

  const [deleteTarget, setDeleteTarget] = useState<HostelRow | null>(null);
  const [busy, setBusy] = useState(false);

  const canManage = isOwner && !isReadOnly;
  const atHostelLimit =
    typeof hostelLimit === "number" && hostelLimit !== -1 && hostels.length >= hostelLimit;

  const load = () => {
    setLoading(true);
    apiFetch<{ hostels: HostelRow[]; planUsage: PlanUsage | null }>("/hostels")
      .then((d) => {
        setHostels(d.hostels || []);
        setPlanUsage(d.planUsage || null);
      })
      .catch((err) => setError(err instanceof Error ? err.message : "Failed to load hostels"))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    load();
  }, []);

  const openEdit = (h: HostelRow) => {
    setError("");
    setSuccess("");
    setEditTarget(h);
    setEditForm({
      name: h.name,
      address: h.address,
      city: h.city,
      type: h.type,
      curfewTime: h.curfewTime || "22:30",
      mealOptOutCutoffHour: String(h.mealOptOutCutoffHour ?? 20),
      dueDay: String(h.billingSettings?.dueDay ?? 5),
      noticePeriodDays: String(h.billingSettings?.noticePeriodDays ?? 30),
      securityDepositMonths: String(h.billingSettings?.securityDepositMonths ?? 2),
      lateFeePerDayRupees: String((h.billingSettings?.lateFeePerDayPaise ?? 5000) / 100),
      lateFeeCapRupees: String((h.billingSettings?.lateFeeCapPaise ?? 50000) / 100),
      gstEnabled: Boolean(h.billingSettings?.gstEnabled),
    });
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    setSuccess("");
    setBusy(true);
    try {
      await apiFetch("/hostels", {
        method: "POST",
        body: JSON.stringify({
          name: createForm.name.trim(),
          code: createForm.code.trim().toUpperCase(),
          address: createForm.address.trim(),
          city: createForm.city.trim(),
          type: createForm.type,
          curfewTime: createForm.curfewTime,
          mealOptOutCutoffHour: Number(createForm.mealOptOutCutoffHour),
        }),
      });
      setShowCreate(false);
      setCreateForm({ name: "", code: "", address: "", city: "", type: "coed", curfewTime: "22:30", mealOptOutCutoffHour: "20" });
      setSuccess("Hostel created successfully.");
      load();
      onHostelsChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create hostel");
    } finally {
      setBusy(false);
    }
  };

  const handleEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editTarget) return;
    setError("");
    setSuccess("");
    setBusy(true);
    try {
      await apiFetch(`/hostels/${editTarget._id}`, {
        method: "PATCH",
        body: JSON.stringify({
          name: editForm.name.trim(),
          address: editForm.address.trim(),
          city: editForm.city.trim(),
          type: editForm.type,
          curfewTime: editForm.curfewTime,
          mealOptOutCutoffHour: Number(editForm.mealOptOutCutoffHour),
          billingSettings: {
            dueDay: Number(editForm.dueDay),
            noticePeriodDays: Number(editForm.noticePeriodDays),
            securityDepositMonths: Number(editForm.securityDepositMonths),
            lateFeePerDayPaise: Math.round(Number(editForm.lateFeePerDayRupees) * 100),
            lateFeeCapPaise: Math.round(Number(editForm.lateFeeCapRupees) * 100),
            gstEnabled: editForm.gstEnabled,
          },
        }),
      });
      setEditTarget(null);
      setSuccess("Hostel updated successfully.");
      load();
      onHostelsChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update hostel");
    } finally {
      setBusy(false);
    }
  };

  const handleDeactivate = async () => {
    if (!deleteTarget) return;
    setError("");
    setSuccess("");
    setBusy(true);
    try {
      await apiFetch(`/hostels/${deleteTarget._id}`, { method: "DELETE" });
      setDeleteTarget(null);
      setSuccess("Hostel deactivated successfully.");
      load();
      onHostelsChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to deactivate hostel");
      setDeleteTarget(null);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Header bar with plan limit indicator */}
      <div className="bg-white rounded-xl border border-slate-200 p-4 flex flex-wrap items-center justify-between gap-4 shadow-sm">
        <div>
          <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
            <Building2 className="w-4 h-4 text-indigo-600" /> Hostels & Subscription Limits
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            {hostels.length} active hostel(s)
            {typeof hostelLimit === "number"
              ? hostelLimit === -1
                ? " · Unlimited on your plan"
                : ` of ${hostelLimit} allowed`
              : ""}
            {planUsage ? ` · ${planUsage.currentBeds}/${planUsage.limit} beds used (${planUsage.planName})` : ""}
          </p>
        </div>

        {canManage && (
          <button
            disabled={atHostelLimit}
            onClick={() => {
              setError("");
              setSuccess("");
              setShowCreate(true);
            }}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-indigo-600 hover:bg-indigo-700 disabled:bg-slate-300 disabled:cursor-not-allowed text-white text-xs font-semibold rounded-lg transition"
          >
            <Plus className="w-4 h-4" /> Add Hostel
          </button>
        )}
      </div>

      {atHostelLimit && isOwner && (
        <div className="p-3 bg-amber-50 border border-amber-200 text-amber-900 rounded-lg text-xs flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
            <span>
              You have reached your plan limit of {hostelLimit} hostel(s). Upgrade your subscription to add more hostels.
            </span>
          </div>
          {onUpgradeClick && (
            <button
              type="button"
              onClick={onUpgradeClick}
              className="px-3 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold rounded-lg transition whitespace-nowrap"
            >
              Upgrade Plan
            </button>
          )}
        </div>
      )}

      {error && (
        <div className="p-3 bg-rose-50 border border-rose-200 text-rose-700 rounded-lg text-sm flex justify-between items-center">
          <span>{error}</span>
          <button onClick={() => setError("")}><X className="w-4 h-4" /></button>
        </div>
      )}

      {success && (
        <div className="p-3 bg-emerald-50 border border-emerald-200 text-emerald-800 rounded-lg text-sm flex justify-between items-center">
          <span className="inline-flex items-center gap-1.5"><CheckCircle2 className="w-4 h-4" /> {success}</span>
          <button onClick={() => setSuccess("")}><X className="w-4 h-4" /></button>
        </div>
      )}

      {loading ? (
        <div className="text-sm text-slate-500 py-8 text-center">Loading hostels...</div>
      ) : hostels.length === 0 ? (
        <div className="bg-white rounded-xl border border-slate-200 p-10 text-center text-slate-500 text-sm">
          No hostels found. {canManage ? 'Click "Add Hostel" to create your first property.' : ""}
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {hostels.map((h) => {
            const bs = h.bedStats || { totalBeds: 0, occupied: 0, onNotice: 0, reserved: 0, vacant: 0, maintenance: 0 };
            const activeBeds = bs.occupied + bs.onNotice + bs.reserved;
            return (
              <div key={h._id} className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm flex flex-col justify-between gap-4">
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-2">
                        <h3 className="font-bold text-slate-900">{h.name}</h3>
                        <span className="px-2 py-0.5 text-[10px] font-bold uppercase bg-indigo-50 text-indigo-700 rounded-full">
                          {h.code}
                        </span>
                      </div>
                      <p className="text-xs text-slate-500 mt-1">
                        {h.address}, {h.city} · <span className="capitalize">{h.type}</span> · Curfew {formatTime12Hour(h.curfewTime)}
                      </p>
                    </div>
                    {canManage && (
                      <div className="flex gap-1.5">
                        <button
                          onClick={() => openEdit(h)}
                          title="Edit hostel"
                          className="p-1.5 rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50 hover:text-indigo-600"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                        </button>
                        <button
                          onClick={() => setDeleteTarget(h)}
                          title="Deactivate hostel"
                          className="p-1.5 rounded-lg border border-rose-200 text-rose-600 hover:bg-rose-50"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    )}
                  </div>

                  <div className="grid grid-cols-5 gap-2 mt-4 text-center">
                    {[
                      { label: "Total", value: bs.totalBeds, cls: "bg-slate-50 text-slate-800" },
                      { label: "Occupied", value: bs.occupied, cls: "bg-indigo-50 text-indigo-700" },
                      { label: "Vacant", value: bs.vacant, cls: "bg-emerald-50 text-emerald-700" },
                      { label: "Notice", value: bs.onNotice, cls: "bg-purple-50 text-purple-700" },
                      { label: "Reserved", value: bs.reserved, cls: "bg-amber-50 text-amber-700" },
                    ].map((s) => (
                      <div key={s.label} className={`rounded-lg py-2 px-1 ${s.cls}`}>
                        <div className="text-sm font-bold">{s.value}</div>
                        <div className="text-[10px] font-medium">{s.label}</div>
                      </div>
                    ))}
                  </div>
                </div>

                {h.billingSettings && (
                  <div className="border-t pt-3 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-slate-500">
                    <span>Due: {h.billingSettings.dueDay}th</span>
                    <span>Notice: {h.billingSettings.noticePeriodDays}d</span>
                    <span>Deposit: {h.billingSettings.securityDepositMonths} mo</span>
                    <span>Late fee: {formatINR(h.billingSettings.lateFeePerDayPaise)}/d (cap {formatINR(h.billingSettings.lateFeeCapPaise)})</span>
                    <span>GST: {h.billingSettings.gstEnabled ? `${h.billingSettings.gstRatePercent}%` : "Off"}</span>
                    {activeBeds > 0 && <span className="text-amber-700 font-medium">({activeBeds} active bed(s))</span>}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Create Hostel Modal */}
      {showCreate && (
        <div className="fixed inset-0 bg-slate-900/40 z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl max-w-md w-full p-6 shadow-xl">
            <div className="flex justify-between items-center mb-4">
              <h3 className="font-bold text-slate-900">Create New Hostel</h3>
              <button onClick={() => setShowCreate(false)}><X className="w-4 h-4" /></button>
            </div>
            <form onSubmit={handleCreate} className="space-y-3">
              <div className="grid grid-cols-3 gap-2">
                <div className="col-span-2">
                  <label className="text-xs font-medium text-slate-700">Hostel Name *</label>
                  <input required minLength={2} className="w-full mt-1 px-3 py-2 border rounded-lg text-sm" value={createForm.name} onChange={(e) => setCreateForm({ ...createForm, name: e.target.value })} />
                </div>
                <div>
                  <label className="text-xs font-medium text-slate-700">Code *</label>
                  <input required minLength={2} maxLength={8} placeholder="e.g. SKB" className="w-full mt-1 px-3 py-2 border rounded-lg text-sm uppercase" value={createForm.code} onChange={(e) => setCreateForm({ ...createForm, code: e.target.value.toUpperCase() })} />
                </div>
              </div>
              <div>
                <label className="text-xs font-medium text-slate-700">Address *</label>
                <input required className="w-full mt-1 px-3 py-2 border rounded-lg text-sm" value={createForm.address} onChange={(e) => setCreateForm({ ...createForm, address: e.target.value })} />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="text-xs font-medium text-slate-700">City *</label>
                  <input required className="w-full mt-1 px-3 py-2 border rounded-lg text-sm" value={createForm.city} onChange={(e) => setCreateForm({ ...createForm, city: e.target.value })} />
                </div>
                <div>
                  <label className="text-xs font-medium text-slate-700">Type</label>
                  <select className="w-full mt-1 px-2 py-2 border rounded-lg text-sm" value={createForm.type} onChange={(e) => setCreateForm({ ...createForm, type: e.target.value as "boys" | "girls" | "coed" })}>
                    <option value="coed">Co-ed</option>
                    <option value="boys">Boys</option>
                    <option value="girls">Girls</option>
                  </select>
                </div>
              </div>
              <div>
                <label className="text-xs font-medium text-slate-700">Curfew Time (AM / PM)</label>
                <TimePicker12Hour
                  className="mt-1"
                  value={createForm.curfewTime}
                  onChange={(next) => setCreateForm({ ...createForm, curfewTime: next })}
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setShowCreate(false)} className="px-4 py-2 text-xs border rounded-lg">Cancel</button>
                <button disabled={busy} type="submit" className="px-4 py-2 text-xs bg-indigo-600 text-white rounded-lg font-semibold">
                  {busy ? "Creating..." : "Create Hostel"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Edit Hostel Modal */}
      {editTarget && (
        <div className="fixed inset-0 bg-slate-900/40 z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl max-w-lg w-full p-6 shadow-xl max-h-[90vh] overflow-y-auto">
            <div className="flex justify-between items-center mb-4">
              <h3 className="font-bold text-slate-900">Edit Hostel — {editTarget.code}</h3>
              <button onClick={() => setEditTarget(null)}><X className="w-4 h-4" /></button>
            </div>
            <form onSubmit={handleEdit} className="space-y-3">
              <div>
                <label className="text-xs font-medium text-slate-700">Name *</label>
                <input required className="w-full mt-1 px-3 py-2 border rounded-lg text-sm" value={editForm.name} onChange={(e) => setEditForm({ ...editForm, name: e.target.value })} />
              </div>
              <div>
                <label className="text-xs font-medium text-slate-700">Address *</label>
                <input required className="w-full mt-1 px-3 py-2 border rounded-lg text-sm" value={editForm.address} onChange={(e) => setEditForm({ ...editForm, address: e.target.value })} />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="text-xs font-medium text-slate-700">City *</label>
                  <input required className="w-full mt-1 px-3 py-2 border rounded-lg text-sm" value={editForm.city} onChange={(e) => setEditForm({ ...editForm, city: e.target.value })} />
                </div>
                <div>
                  <label className="text-xs font-medium text-slate-700">Type</label>
                  <select className="w-full mt-1 px-2 py-2 border rounded-lg text-sm" value={editForm.type} onChange={(e) => setEditForm({ ...editForm, type: e.target.value as "boys" | "girls" | "coed" })}>
                    <option value="coed">Co-ed</option>
                    <option value="boys">Boys</option>
                    <option value="girls">Girls</option>
                  </select>
                </div>
              </div>
              <div>
                <label className="text-xs font-medium text-slate-700">Curfew Time (AM / PM)</label>
                <TimePicker12Hour
                  className="mt-1"
                  value={editForm.curfewTime}
                  onChange={(next) => setEditForm({ ...editForm, curfewTime: next })}
                />
              </div>
              <div className="border-t pt-3 text-xs font-semibold text-slate-600 uppercase">Billing Rules</div>
              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label className="text-[11px] font-medium text-slate-700">Due Day (1-28)</label>
                  <input type="number" min={1} max={28} className="w-full mt-1 px-2 py-1.5 border rounded text-sm" value={editForm.dueDay} onChange={(e) => setEditForm({ ...editForm, dueDay: e.target.value })} />
                </div>
                <div>
                  <label className="text-[11px] font-medium text-slate-700">Notice Days</label>
                  <input type="number" min={0} max={180} className="w-full mt-1 px-2 py-1.5 border rounded text-sm" value={editForm.noticePeriodDays} onChange={(e) => setEditForm({ ...editForm, noticePeriodDays: e.target.value })} />
                </div>
                <div>
                  <label className="text-[11px] font-medium text-slate-700">Deposit Months</label>
                  <input type="number" min={0} max={12} className="w-full mt-1 px-2 py-1.5 border rounded text-sm" value={editForm.securityDepositMonths} onChange={(e) => setEditForm({ ...editForm, securityDepositMonths: e.target.value })} />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="text-[11px] font-medium text-slate-700">Late Fee / Day (₹)</label>
                  <input type="number" min={0} className="w-full mt-1 px-2 py-1.5 border rounded text-sm" value={editForm.lateFeePerDayRupees} onChange={(e) => setEditForm({ ...editForm, lateFeePerDayRupees: e.target.value })} />
                </div>
                <div>
                  <label className="text-[11px] font-medium text-slate-700">Late Fee Cap (₹)</label>
                  <input type="number" min={0} className="w-full mt-1 px-2 py-1.5 border rounded text-sm" value={editForm.lateFeeCapRupees} onChange={(e) => setEditForm({ ...editForm, lateFeeCapRupees: e.target.value })} />
                </div>
              </div>
              <label className="flex items-center gap-2 text-xs text-slate-700">
                <input type="checkbox" checked={editForm.gstEnabled} onChange={(e) => setEditForm({ ...editForm, gstEnabled: e.target.checked })} />
                Enable GST calculation on monthly invoices
              </label>
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setEditTarget(null)} className="px-4 py-2 text-xs border rounded-lg">Cancel</button>
                <button disabled={busy} type="submit" className="px-4 py-2 text-xs bg-indigo-600 text-white rounded-lg font-semibold">
                  {busy ? "Saving..." : "Save Changes"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Deactivate Confirmation Modal */}
      {deleteTarget && (
        <div className="fixed inset-0 bg-slate-900/40 z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl max-w-sm w-full p-6 shadow-xl">
            <h3 className="font-bold text-slate-900">Deactivate Hostel?</h3>
            <p className="text-sm text-slate-600 mt-2">
              This will soft-delete <strong>{deleteTarget.name}</strong> ({deleteTarget.code}). Hostels with occupied, on-notice, or reserved beds cannot be deactivated.
            </p>
            <div className="flex justify-end gap-2 mt-5">
              <button onClick={() => setDeleteTarget(null)} className="px-4 py-2 text-xs border rounded-lg">Cancel</button>
              <button disabled={busy} onClick={handleDeactivate} className="px-4 py-2 text-xs bg-rose-600 text-white rounded-lg font-semibold">
                {busy ? "Deactivating..." : "Deactivate"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
