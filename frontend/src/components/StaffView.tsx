"use client";

import { useEffect, useState } from "react";
import {
  CheckCircle2,
  Edit3,
  Mail,
  RefreshCw,
  Trash2,
  UserCheck,
  UserPlus,
  UserX,
  Users,
  X,
} from "lucide-react";
import { apiFetch, formatDateTime } from "@/lib/api";

interface HostelRef {
  _id: string;
  name: string;
  code: string;
}

interface StaffRow {
  _id: string;
  name: string;
  phone: string;
  email?: string;
  role: "owner" | "warden" | "accountant" | "guard";
  active: boolean;
  hostelIds: HostelRef[];
}

interface InvitationRow {
  _id: string;
  name: string;
  email: string;
  phone: string;
  role: "warden" | "accountant" | "guard";
  hostelIds: HostelRef[];
  expiresAt: string;
  isExpired?: boolean;
  createdAt: string;
  deliveryChannels?: {
    email?: { sent: boolean; sentAt?: string; messageId?: string; error?: string };
    whatsapp?: { sent: boolean; sentAt?: string; messageId?: string; error?: string };
  };
}

function DeliveryChannel({
  label,
  channel,
}: {
  label: string;
  channel?: { sent: boolean; error?: string; sentAt?: string };
}) {
  if (!channel) {
    return <span className="text-slate-400">{label}: not used</span>;
  }
  if (channel.sent) {
    return <span className="text-emerald-600">{label}: sent</span>;
  }
  if (channel.error) {
    return (
      <span className="text-rose-600" title={channel.error}>
        {label}: failed — {channel.error.slice(0, 45)}
        {channel.error.length > 45 ? "..." : ""}
      </span>
    );
  }
  return <span className="text-slate-400">{label}: not used</span>;
}

export function StaffView({
  isOwner,
  isReadOnly,
}: {
  isOwner: boolean;
  isReadOnly: boolean;
}) {
  const [tab, setTab] = useState<"directory" | "invitations">("directory");
  const [staff, setStaff] = useState<StaffRow[]>([]);
  const [invitations, setInvitations] = useState<InvitationRow[]>([]);
  const [hostels, setHostels] = useState<HostelRef[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [busy, setBusy] = useState(false);

  const [showInvite, setShowInvite] = useState(false);
  const [inviteForm, setInviteForm] = useState({
    name: "",
    email: "",
    phone: "",
    role: "warden" as "warden" | "accountant" | "guard",
    hostelIds: [] as string[],
    deliveryChannels: {
      email: true,
      whatsapp: false,
    },
  });

  const [editTarget, setEditTarget] = useState<StaffRow | null>(null);
  const [editForm, setEditForm] = useState({
    name: "",
    email: "",
    role: "warden" as "warden" | "accountant" | "guard",
    hostelIds: [] as string[],
  });

  const canManage = isOwner && !isReadOnly;

  const load = () => {
    setLoading(true);
    const reqs: Array<Promise<unknown>> = [
      apiFetch<{ staff: StaffRow[] }>("/staff"),
      apiFetch<{ hostels: HostelRef[] }>("/hostels"),
    ];
    if (isOwner) {
      reqs.push(apiFetch<{ invitations: InvitationRow[] }>("/staff/invitations"));
    }

    Promise.all(reqs)
      .then((results) => {
        const s = results[0] as { staff: StaffRow[] };
        const h = results[1] as { hostels: HostelRef[] };
        setStaff(s.staff || []);
        setHostels(h.hostels || []);
        if (isOwner && results[2]) {
          const inv = results[2] as { invitations: InvitationRow[] };
          setInvitations(inv.invitations || []);
        }
      })
      .catch((err) => setError(err instanceof Error ? err.message : "Failed to load staff"))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    load();
  }, [isOwner]);

  const toggleSelection = (list: string[], id: string): string[] =>
    list.includes(id) ? list.filter((x) => x !== id) : [...list, id];

  const handleInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    if (inviteForm.hostelIds.length === 0) {
      setError("Please assign at least one hostel.");
      return;
    }
    if (!inviteForm.deliveryChannels.email && !inviteForm.deliveryChannels.whatsapp) {
      setError("Please select at least one delivery channel (Email or WhatsApp).");
      return;
    }
    setError("");
    setSuccess("");
    setBusy(true);
    try {
      const res = await apiFetch<{ message: string }>("/staff/invite", {
        method: "POST",
        body: JSON.stringify({
          name: inviteForm.name.trim(),
          email: inviteForm.email.trim(),
          phone: inviteForm.phone.trim(),
          role: inviteForm.role,
          hostelIds: inviteForm.hostelIds,
          deliveryChannels: inviteForm.deliveryChannels,
        }),
      });
      setShowInvite(false);
      setInviteForm({
        name: "",
        email: "",
        phone: "",
        role: "warden",
        hostelIds: [],
        deliveryChannels: { email: true, whatsapp: false },
      });
      setSuccess(res.message || "Invitation sent.");
      setTab("invitations");
      load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to send invitation");
    } finally {
      setBusy(false);
    }
  };

  const openEdit = (s: StaffRow) => {
    setError("");
    setSuccess("");
    setEditTarget(s);
    setEditForm({
      name: s.name,
      email: s.email || "",
      role: s.role === "owner" ? "warden" : s.role,
      hostelIds: (s.hostelIds || []).map((h) => h._id),
    });
  };

  const handleEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editTarget) return;
    if (editForm.hostelIds.length === 0) {
      setError("Staff must be assigned to at least one hostel.");
      return;
    }
    setError("");
    setSuccess("");
    setBusy(true);
    try {
      const payload: Record<string, unknown> = {
        name: editForm.name.trim(),
        hostelIds: editForm.hostelIds,
      };
      if (editForm.email.trim()) payload.email = editForm.email.trim();
      if (editTarget.role !== "owner") payload.role = editForm.role;

      await apiFetch(`/staff/${editTarget._id}`, {
        method: "PATCH",
        body: JSON.stringify(payload),
      });
      setEditTarget(null);
      setSuccess("Staff updated. Affected sessions have been revoked for security.");
      load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update staff");
    } finally {
      setBusy(false);
    }
  };

  const handleDeactivate = async (s: StaffRow) => {
    setError("");
    setSuccess("");
    setBusy(true);
    try {
      const res = await apiFetch<{ message: string }>(`/staff/${s._id}/deactivate`, { method: "POST" });
      setSuccess(res.message || "Staff deactivated.");
      load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to deactivate staff");
    } finally {
      setBusy(false);
    }
  };

  const handleReactivate = async (s: StaffRow) => {
    setError("");
    setSuccess("");
    setBusy(true);
    try {
      const res = await apiFetch<{ message: string }>(`/staff/${s._id}/reactivate`, { method: "POST" });
      setSuccess(res.message || "Staff reactivated.");
      load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to reactivate staff");
    } finally {
      setBusy(false);
    }
  };

  const handleResend = async (inv: InvitationRow) => {
    setError("");
    setSuccess("");
    setBusy(true);
    try {
      const res = await apiFetch<{ message: string }>(`/staff/invitations/${inv._id}/resend`, { method: "POST" });
      setSuccess(res.message || "Invitation re-sent.");
      load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to resend invitation");
    } finally {
      setBusy(false);
    }
  };

  const handleRevoke = async (inv: InvitationRow) => {
    setError("");
    setSuccess("");
    setBusy(true);
    try {
      await apiFetch(`/staff/invitations/${inv._id}`, { method: "DELETE" });
      setSuccess("Invitation revoked.");
      load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to revoke invitation");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex gap-1 bg-white p-1 rounded-lg border border-slate-200">
          <button
            onClick={() => setTab("directory")}
            className={`px-3.5 py-1.5 text-xs font-semibold rounded-md ${tab === "directory" ? "bg-indigo-600 text-white" : "text-slate-600 hover:bg-slate-50"}`}
          >
            Staff Directory ({staff.length})
          </button>
          {isOwner && (
            <button
              onClick={() => setTab("invitations")}
              className={`px-3.5 py-1.5 text-xs font-semibold rounded-md ${tab === "invitations" ? "bg-indigo-600 text-white" : "text-slate-600 hover:bg-slate-50"}`}
            >
              Pending Invitations ({invitations.length})
            </button>
          )}
        </div>

        {canManage && (
          <button
            onClick={() => {
              setError("");
              setSuccess("");
              setInviteForm({
                name: "",
                email: "",
                phone: "",
                role: "warden",
                hostelIds: hostels.length === 1 ? [hostels[0]._id] : [],
                deliveryChannels: { email: true, whatsapp: false },
              });
              setShowInvite(true);
            }}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold rounded-lg"
          >
            <UserPlus className="w-4 h-4" /> Invite Staff
          </button>
        )}
      </div>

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
        <div className="text-sm text-slate-500 py-8 text-center">Loading staff...</div>
      ) : tab === "directory" ? (
        <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-x-auto">
          <div className="px-5 py-4 border-b border-slate-100 flex items-center gap-2 font-bold text-sm">
            <Users className="w-4 h-4 text-indigo-600" /> Staff & Assigned Hostels
          </div>
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-xs uppercase text-slate-500">
              <tr>
                <th className="text-left px-4 py-3">Staff Member</th>
                <th className="text-left px-4 py-3">Role</th>
                <th className="text-left px-4 py-3">Assigned Hostels</th>
                <th className="text-left px-4 py-3">Status</th>
                {canManage && <th className="text-right px-4 py-3">Actions</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {staff.map((s) => (
                <tr key={s._id} className={!s.active ? "bg-slate-50/70 opacity-75" : ""}>
                  <td className="px-4 py-3">
                    <div className="font-semibold text-slate-900">{s.name}</div>
                    <div className="text-xs text-slate-500">
                      {s.phone} {s.email ? `· ${s.email}` : ""}
                    </div>
                  </td>
                  <td className="px-4 py-3">
                    <span className="px-2 py-0.5 text-[11px] font-semibold uppercase bg-indigo-50 text-indigo-700 rounded-full">
                      {s.role}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-xs text-slate-600">
                    {s.hostelIds?.length > 0
                      ? s.hostelIds.map((h) => `${h.name} (${h.code})`).join(", ")
                      : s.role === "owner"
                      ? "All Organisation Hostels"
                      : "None assigned (access blocked)"}
                  </td>
                  <td className="px-4 py-3">
                    <span
                      className={`px-2 py-0.5 text-xs font-semibold rounded-full ${
                        s.active ? "bg-emerald-50 text-emerald-700" : "bg-rose-100 text-rose-700"
                      }`}
                    >
                      {s.active ? "Active" : "Deactivated"}
                    </span>
                  </td>
                  {canManage && (
                    <td className="px-4 py-3 text-right space-x-2 whitespace-nowrap">
                      <button
                        onClick={() => openEdit(s)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-xs border border-slate-300 rounded-md hover:bg-slate-50"
                      >
                        <Edit3 className="w-3 h-3" /> Edit
                      </button>
                      {s.active ? (
                        <button
                          disabled={busy}
                          onClick={() => handleDeactivate(s)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-xs border border-rose-200 text-rose-700 rounded-md hover:bg-rose-50"
                        >
                          <UserX className="w-3 h-3" /> Deactivate
                        </button>
                      ) : (
                        <button
                          disabled={busy}
                          onClick={() => handleReactivate(s)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-xs bg-emerald-600 text-white rounded-md hover:bg-emerald-700"
                        >
                          <UserCheck className="w-3 h-3" /> Reactivate
                        </button>
                      )}
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-x-auto">
          <div className="px-5 py-4 border-b border-slate-100 flex items-center gap-2 font-bold text-sm">
            <Mail className="w-4 h-4 text-indigo-600" /> Pending Staff Invitations
          </div>
          {invitations.length === 0 ? (
            <div className="p-8 text-center text-sm text-slate-500">
              No pending invitations. Click &ldquo;Invite Staff&rdquo; to invite a warden, accountant, or guard.
            </div>
          ) : (
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-xs uppercase text-slate-500">
              <tr>
                <th className="text-left px-4 py-3">Invitee</th>
                <th className="text-left px-4 py-3">Role</th>
                <th className="text-left px-4 py-3">Hostels</th>
                <th className="text-left px-4 py-3">Delivery Channels</th>
                <th className="text-left px-4 py-3">Expires</th>
                {canManage && <th className="text-right px-4 py-3">Actions</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {invitations.map((inv) => (
                <tr key={inv._id}>
                  <td className="px-4 py-3">
                    <div className="font-semibold text-slate-900">{inv.name}</div>
                    <div className="text-xs text-slate-500">{inv.email} · {inv.phone}</div>
                  </td>
                  <td className="px-4 py-3">
                    <span className="px-2 py-0.5 text-[11px] font-semibold uppercase bg-indigo-50 text-indigo-700 rounded-full">
                      {inv.role}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-xs text-slate-600">
                    {inv.hostelIds?.map((h) => h.name).join(", ") || "—"}
                  </td>
                  <td className="px-4 py-3 text-xs text-slate-600">
                    <div className="flex flex-col gap-1">
                      <DeliveryChannel label="Email" channel={inv.deliveryChannels?.email} />
                      <DeliveryChannel label="WhatsApp" channel={inv.deliveryChannels?.whatsapp} />
                      {inv.deliveryChannels?.email?.sentAt && (
                        <div className="text-slate-400">
                          Last email: {formatDateTime(inv.deliveryChannels.email.sentAt)}
                        </div>
                      )}
                    </div>
                  </td>
                  <td className="px-4 py-3 text-xs">
                    <span className={inv.isExpired ? "text-rose-600 font-semibold" : "text-slate-500"}>
                      {inv.isExpired ? "Expired" : formatDateTime(inv.expiresAt)}
                    </span>
                  </td>
                  {canManage && (
                    <td className="px-4 py-3 text-right space-x-2 whitespace-nowrap">
                      <button
                        disabled={busy}
                        onClick={() => handleResend(inv)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-xs border border-indigo-200 text-indigo-700 rounded-md hover:bg-indigo-50"
                        title="Send a fresh invitation link. Previous links will stop working."
                      >
                        <RefreshCw className="w-3 h-3" /> Resend
                      </button>
                      <button
                        disabled={busy}
                        onClick={() => handleRevoke(inv)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-xs border border-rose-200 text-rose-700 rounded-md hover:bg-rose-50"
                      >
                        <Trash2 className="w-3 h-3" /> Revoke
                      </button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
          )}
        </div>
      )}

      {/* Invite Staff Modal */}
      {showInvite && (
        <div className="fixed inset-0 bg-slate-900/40 z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl max-w-md w-full p-6 shadow-xl">
            <div className="flex justify-between items-center mb-4">
              <h3 className="font-bold text-slate-900">Invite Staff Member</h3>
              <button onClick={() => setShowInvite(false)}><X className="w-4 h-4" /></button>
            </div>
            <form onSubmit={handleInvite} className="space-y-3">
              <div>
                <label className="text-xs font-medium text-slate-700">Full Name *</label>
                <input required className="w-full mt-1 px-3 py-2 border rounded-lg text-sm" value={inviteForm.name} onChange={(e) => setInviteForm({ ...inviteForm, name: e.target.value })} />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="text-xs font-medium text-slate-700">Email *</label>
                  <input type="email" required className="w-full mt-1 px-3 py-2 border rounded-lg text-sm" value={inviteForm.email} onChange={(e) => setInviteForm({ ...inviteForm, email: e.target.value })} />
                </div>
                <div>
                  <label className="text-xs font-medium text-slate-700">Mobile *</label>
                  <input required placeholder="10-digit number" className="w-full mt-1 px-3 py-2 border rounded-lg text-sm" value={inviteForm.phone} onChange={(e) => setInviteForm({ ...inviteForm, phone: e.target.value })} />
                </div>
              </div>
              <div>
                <label className="text-xs font-medium text-slate-700">Role *</label>
                <select className="w-full mt-1 px-3 py-2 border rounded-lg text-sm" value={inviteForm.role} onChange={(e) => setInviteForm({ ...inviteForm, role: e.target.value as "warden" | "accountant" | "guard" })}>
                  <option value="warden">Warden (Beds, Residents, Complaints, Leaves)</option>
                  <option value="accountant">Accountant (Invoices, Payments, Expenses)</option>
                  <option value="guard">Guard (Gate Log & Visitors)</option>
                </select>
              </div>
              <div>
                <label className="text-xs font-medium text-slate-700">Assign Hostels * (at least one)</label>
                <div className="mt-1.5 space-y-1.5 max-h-36 overflow-y-auto border rounded-lg p-2.5">
                  {hostels.map((h) => (
                    <label key={h._id} className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={inviteForm.hostelIds.includes(h._id)}
                        onChange={() =>
                          setInviteForm({ ...inviteForm, hostelIds: toggleSelection(inviteForm.hostelIds, h._id) })
                        }
                      />
                      <span>{h.name} ({h.code})</span>
                    </label>
                  ))}
                </div>
              </div>
              <div className="border-t pt-3">
                <label className="text-xs font-medium text-slate-700 block mb-2">Delivery Channels * (at least one)</label>
                <div className="space-y-2">
                  <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={inviteForm.deliveryChannels.email}
                      onChange={() =>
                        setInviteForm({
                          ...inviteForm,
                          deliveryChannels: { ...inviteForm.deliveryChannels, email: !inviteForm.deliveryChannels.email },
                        })
                      }
                    />
                    <span>Send via Email</span>
                  </label>
                  <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={inviteForm.deliveryChannels.whatsapp}
                      onChange={() =>
                        setInviteForm({
                          ...inviteForm,
                          deliveryChannels: { ...inviteForm.deliveryChannels, whatsapp: !inviteForm.deliveryChannels.whatsapp },
                        })
                      }
                    />
                    <span>Send via WhatsApp</span>
                  </label>
                </div>
              </div>
              <p className="text-[11px] text-slate-500">
                Email and WhatsApp delivery results are shown per invitation. WhatsApp requires Meta Cloud API credentials; until then, use email. The invited staff member activates via <code>/invite/accept</code>.
              </p>
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setShowInvite(false)} className="px-4 py-2 text-xs border rounded-lg">Cancel</button>
                <button disabled={busy} type="submit" className="px-4 py-2 text-xs bg-indigo-600 text-white rounded-lg font-semibold">
                  {busy ? "Sending..." : "Send Invitation"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Edit Staff Modal */}
      {editTarget && (
        <div className="fixed inset-0 bg-slate-900/40 z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl max-w-md w-full p-6 shadow-xl">
            <div className="flex justify-between items-center mb-4">
              <h3 className="font-bold text-slate-900">Edit Staff — {editTarget.name}</h3>
              <button onClick={() => setEditTarget(null)}><X className="w-4 h-4" /></button>
            </div>
            <form onSubmit={handleEdit} className="space-y-3">
              <div>
                <label className="text-xs font-medium text-slate-700">Name *</label>
                <input required className="w-full mt-1 px-3 py-2 border rounded-lg text-sm" value={editForm.name} onChange={(e) => setEditForm({ ...editForm, name: e.target.value })} />
              </div>
              <div>
                <label className="text-xs font-medium text-slate-700">Email</label>
                <input type="email" className="w-full mt-1 px-3 py-2 border rounded-lg text-sm" value={editForm.email} onChange={(e) => setEditForm({ ...editForm, email: e.target.value })} />
              </div>
              {editTarget.role !== "owner" && (
                <div>
                  <label className="text-xs font-medium text-slate-700">Role</label>
                  <select className="w-full mt-1 px-3 py-2 border rounded-lg text-sm" value={editForm.role} onChange={(e) => setEditForm({ ...editForm, role: e.target.value as "warden" | "accountant" | "guard" })}>
                    <option value="warden">Warden</option>
                    <option value="accountant">Accountant</option>
                    <option value="guard">Guard</option>
                  </select>
                </div>
              )}
              <div>
                <label className="text-xs font-medium text-slate-700">Assigned Hostels *</label>
                <div className="mt-1.5 space-y-1.5 max-h-36 overflow-y-auto border rounded-lg p-2.5">
                  {hostels.map((h) => (
                    <label key={h._id} className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={editForm.hostelIds.includes(h._id)}
                        onChange={() =>
                          setEditForm({ ...editForm, hostelIds: toggleSelection(editForm.hostelIds, h._id) })
                        }
                      />
                      <span>{h.name} ({h.code})</span>
                    </label>
                  ))}
                </div>
              </div>
              <p className="text-[11px] text-amber-700">
                Changing role or assigned hostels immediately revokes this staff member&rsquo;s active sessions.
              </p>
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
    </div>
  );
}
