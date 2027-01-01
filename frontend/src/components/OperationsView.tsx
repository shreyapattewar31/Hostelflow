"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, Check, Clock, Eye, Plus, QrCode, RefreshCw, Search, UserCheck, Users, Wifi, WifiOff, X } from "lucide-react";
import { apiFetch, formatDate, formatDateTime } from "@/lib/api";

interface ComplaintRow {
  _id: string;
  title: string;
  description?: string;
  category: string;
  priority?: string;
  roomNumber?: string;
  photoUrl?: string;
  status: string;
  isOverdue: boolean;
  dueAt: string;
  history?: Array<{ status: string; note: string; byName?: string; at: string }>;
  residentId?: { name: string };
}

interface LeaveRow {
  _id: string;
  from: string;
  to: string;
  reason: string;
  destination?: string;
  rejectionReason?: string;
  status: string;
  guardianNotified: boolean;
  guardianNotifiedAt?: string;
  residentId?: { name: string; guardian?: { phone: string } };
}

interface GateLogRow {
  _id: string;
  direction: string;
  at: string;
  method: string;
  isLateReturn: boolean;
  residentId?: { _id?: string; name: string; qrCode: string; phone?: string };
}

interface VisitorRow {
  _id: string;
  name: string;
  phone: string;
  purpose?: string;
  inAt: string;
  outAt?: string;
  residentId?: { name: string };
}

interface ResidentOption {
  _id: string;
  name: string;
  qrCode: string;
  status?: string;
}

interface OfflineEntry {
  hostelId: string;
  residentId: string;
  residentName: string;
  direction: "exit" | "entry";
  at: string;
  clientId: string;
}

const OFFLINE_QUEUE_KEY = "hms_offline_gate_queue";

function isSafePhotoUrl(url?: string): boolean {
  if (!url) return false;
  const trimmed = url.trim();
  return /^https?:\/\//i.test(trimmed) || /^data:image\/(png|jpeg|jpg|webp);base64,/i.test(trimmed);
}

export function OperationsView({ hostelId, role }: { hostelId: string; role: string }) {
  const [subTab, setSubTab] = useState<"gate" | "complaints" | "leaves" | "visitors">(role === "guard" ? "gate" : "complaints");
  const [complaints, setComplaints] = useState<ComplaintRow[]>([]);
  const [leaves, setLeaves] = useState<LeaveRow[]>([]);
  const [logs, setLogs] = useState<GateLogRow[]>([]);
  const [currentlyOut, setCurrentlyOut] = useState<GateLogRow[]>([]);
  const [residents, setResidents] = useState<ResidentOption[]>([]);
  const [visitors, setVisitors] = useState<VisitorRow[]>([]);
  const [qrInput, setQrInput] = useState("");
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedResId, setSelectedResId] = useState("");
  const [offlineQueue, setOfflineQueue] = useState<OfflineEntry[]>([]);
  const [isOnline, setIsOnline] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [msg, setMsg] = useState("");
  const [msgType, setMsgType] = useState<"success" | "error">("success");
  const [visForm, setVisForm] = useState({ name: "", phone: "", purpose: "", residentId: "" });
  const [detailComplaint, setDetailComplaint] = useState<ComplaintRow | null>(null);
  const [showCreateComplaint, setShowCreateComplaint] = useState(false);
  const [complaintForm, setComplaintForm] = useState({
    residentId: "",
    category: "maintenance",
    priority: "medium",
    title: "",
    description: "",
  });
  const [rejectTarget, setRejectTarget] = useState<LeaveRow | null>(null);
  const [rejectReason, setRejectReason] = useState("");
  const syncingRef = useRef(false);

  const showMsg = (text: string, type: "success" | "error" = "success") => {
    setMsg(text);
    setMsgType(type);
  };

  const load = useCallback(() => {
    const q = hostelId ? `?hostelId=${hostelId}` : "";
    apiFetch<{ residents: ResidentOption[] }>(`/residents${q}`)
      .then((d) => setResidents((d.residents || []).filter((r) => r.status !== "moved_out")))
      .catch(() => {});
    if (role !== "guard") {
      apiFetch<{ complaints: ComplaintRow[] }>(`/complaints${q}`).then((d) => setComplaints(d.complaints || [])).catch(() => {});
      apiFetch<{ leaves: LeaveRow[] }>(`/leaves${q}`).then((d) => setLeaves(d.leaves || [])).catch(() => {});
    }
    apiFetch<{ logs: GateLogRow[]; currentlyOut: GateLogRow[] }>(`/gate-logs${q}`)
      .then((d) => {
        setLogs(d.logs || []);
        setCurrentlyOut(d.currentlyOut || []);
      })
      .catch(() => {});
    apiFetch<{ visitors: VisitorRow[] }>(`/visitors${q}`).then((d) => setVisitors(d.visitors || [])).catch(() => {});
  }, [hostelId, role]);

  const syncOfflineQueue = useCallback(async () => {
    if (syncingRef.current) return;
    let queue: OfflineEntry[] = [];
    try {
      const saved = localStorage.getItem(OFFLINE_QUEUE_KEY);
      queue = saved ? JSON.parse(saved) : [];
    } catch {
      queue = [];
    }
    if (queue.length === 0) return;

    syncingRef.current = true;
    setSyncing(true);
    try {
      const res = await apiFetch<{ synced: number; deduplicated: number; rejected?: number }>("/gate-logs/sync", {
        method: "POST",
        body: JSON.stringify({ entries: queue }),
      });
      setOfflineQueue([]);
      localStorage.removeItem(OFFLINE_QUEUE_KEY);
      const rejectedNote = res.rejected ? `, ${res.rejected} rejected` : "";
      showMsg(`Offline sync complete: ${res.synced} synced, ${res.deduplicated} deduplicated${rejectedNote}.`, "success");
      load();
    } catch (err) {
      showMsg(err instanceof Error ? err.message : "Offline sync failed. Entries remain queued.", "error");
    } finally {
      syncingRef.current = false;
      setSyncing(false);
    }
  }, [load]);

  useEffect(() => {
    setMsg("");
    load();
    try {
      const saved = localStorage.getItem(OFFLINE_QUEUE_KEY);
      if (saved) setOfflineQueue(JSON.parse(saved));
    } catch {
      setOfflineQueue([]);
    }
  }, [hostelId, load]);

  useEffect(() => {
    setMsg("");
  }, [subTab]);

  useEffect(() => {
    setIsOnline(typeof navigator !== "undefined" ? navigator.onLine : true);
    const handleOnline = () => {
      setIsOnline(true);
      syncOfflineQueue();
    };
    const handleOffline = () => setIsOnline(false);
    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);
    return () => {
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
    };
  }, [syncOfflineQueue]);

  const filteredResidents = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return residents;
    return residents.filter(
      (r) => r.name.toLowerCase().includes(q) || (r.qrCode || "").toLowerCase().includes(q)
    );
  }, [residents, searchQuery]);

  const todayStr = new Date().toDateString();
  const lateReturnsToday = logs.filter((l) => l.isLateReturn && new Date(l.at).toDateString() === todayStr).length;
  const movementsToday = logs.filter((l) => new Date(l.at).toDateString() === todayStr).length;
  const visitorsInside = visitors.filter((v) => !v.outAt).length;
  const visitorsCheckedOut = visitors.length - visitorsInside;

  const updateComplaint = async (id: string, status: string) => {
    try {
      await apiFetch(`/complaints/${id}/status`, {
        method: "PATCH",
        body: JSON.stringify({ status, note: `Marked ${status} from console` }),
      });
      load();
    } catch (err) {
      setMsg(err instanceof Error ? err.message : "Failed");
    }
  };

  const handleCreateComplaint = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!hostelId) return showMsg("Please select a specific hostel first.", "error");
    try {
      await apiFetch("/complaints", {
        method: "POST",
        body: JSON.stringify({
          hostelId,
          residentId: complaintForm.residentId,
          category: complaintForm.category === "maintenance" ? "other" : complaintForm.category,
          priority: complaintForm.priority,
          title: complaintForm.title,
          description: complaintForm.description,
        }),
      });
      setShowCreateComplaint(false);
      setComplaintForm({ residentId: "", category: "plumbing", priority: "medium", title: "", description: "" });
      showMsg("Complaint logged.");
      load();
    } catch (err) {
      showMsg(err instanceof Error ? err.message : "Failed to create complaint", "error");
    }
  };

  const decideLeave = async (id: string, status: "approved" | "rejected", rejectionReason?: string) => {
    try {
      const res = await apiFetch<{ guardianAlert?: string }>(`/leaves/${id}/decision`, {
        method: "PATCH",
        body: JSON.stringify({ status, rejectionReason: rejectionReason || undefined }),
      });
      setRejectTarget(null);
      setRejectReason("");
      showMsg(`Leave ${status}.${res.guardianAlert ? ` ${res.guardianAlert}` : ""}`);
      load();
    } catch (err) {
      showMsg(err instanceof Error ? err.message : "Failed", "error");
    }
  };

  const markLeaveReturned = async (id: string) => {
    try {
      await apiFetch(`/leaves/${id}/returned`, { method: "POST" });
      showMsg("Resident marked returned from leave.");
      load();
    } catch (err) {
      showMsg(err instanceof Error ? err.message : "Failed to mark returned", "error");
    }
  };

  const cancelLeave = async (id: string) => {
    try {
      await apiFetch(`/leaves/${id}/cancel`, { method: "POST" });
      showMsg("Leave request cancelled.");
      load();
    } catch (err) {
      showMsg(err instanceof Error ? err.message : "Failed to cancel leave", "error");
    }
  };

  const queueOfflineEntry = (direction: "exit" | "entry", clientId: string, simulated: boolean) => {
    const trimmedQr = qrInput.trim().toUpperCase();
    const r = trimmedQr
      ? residents.find((x) => (x.qrCode || "").toUpperCase() === trimmedQr)
      : selectedResId
      ? residents.find((x) => x._id === selectedResId)
      : undefined;
    if (!r) {
      showMsg(
        trimmedQr
          ? "Invalid QR code or resident does not belong to this hostel."
          : "Please select a resident or enter a valid QR code first.",
        "error"
      );
      return;
    }
    const next: OfflineEntry[] = [
      ...offlineQueue,
      { hostelId, residentId: r._id, residentName: r.name, direction, at: new Date().toISOString(), clientId },
    ];
    setOfflineQueue(next);
    localStorage.setItem(OFFLINE_QUEUE_KEY, JSON.stringify(next));
    setQrInput("");
    setSelectedResId("");
    setSearchQuery("");
    showMsg(
      simulated
        ? `Simulated offline queue: ${r.name} (${direction.toUpperCase()}) saved locally. Click Sync when ready.`
        : `Browser is offline — ${r.name} (${direction.toUpperCase()}) queued locally and will auto-sync on reconnect.`,
      "success"
    );
  };

  const recordGate = async (direction: "exit" | "entry", simulateOffline = false) => {
    if (!hostelId) return showMsg("Please select a specific hostel first.", "error");
    const trimmedQr = qrInput.trim();
    if (!trimmedQr && !selectedResId) {
      return showMsg("Please select a resident or enter a valid QR code first.", "error");
    }
    const clientId = `gate-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

    if (simulateOffline || !navigator.onLine) {
      queueOfflineEntry(direction, clientId, simulateOffline);
      return;
    }

    try {
      const res = await apiFetch<{ isLateReturn?: boolean; guardianAlert?: string }>("/gate-logs", {
        method: "POST",
        body: JSON.stringify({
          hostelId,
          residentId: trimmedQr ? undefined : selectedResId || undefined,
          qrCode: trimmedQr || undefined,
          direction,
          clientId,
          method: trimmedQr ? "qr" : "search",
        }),
      });
      setQrInput("");
      setSelectedResId("");
      setSearchQuery("");
      showMsg(
        res.isLateReturn && res.guardianAlert
          ? `Gate ${direction.toUpperCase()} logged — ${res.guardianAlert}`
          : `Gate ${direction.toUpperCase()} logged successfully!`,
        "success"
      );
      load();
    } catch (err) {
      showMsg(err instanceof Error ? err.message : "Gate log failed", "error");
    }
  };

  const logVisitor = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!hostelId) return showMsg("Please select a specific hostel first.", "error");
    try {
      await apiFetch("/visitors", { method: "POST", body: JSON.stringify({ hostelId, ...visForm }) });
      setVisForm({ name: "", phone: "", purpose: "", residentId: "" });
      showMsg("Visitor checked in.", "success");
      load();
    } catch (err) {
      showMsg(err instanceof Error ? err.message : "Failed to check in visitor", "error");
    }
  };

  const checkoutVisitor = async (visitorId: string) => {
    try {
      await apiFetch(`/visitors/${visitorId}/checkout`, { method: "PATCH" });
      showMsg("Visitor marked out.", "success");
      load();
    } catch (err) {
      showMsg(err instanceof Error ? err.message : "Failed to check out visitor", "error");
    }
  };

  return (
    <div className="space-y-5">
      {role === "guard" && (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm">
            <div className="text-[11px] font-semibold uppercase text-slate-500 flex items-center gap-1.5">
              <Users className="w-3.5 h-3.5 text-amber-600" /> Currently Out
            </div>
            <div className="text-2xl font-bold text-slate-900 mt-1">{currentlyOut.length}</div>
          </div>
          <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm">
            <div className="text-[11px] font-semibold uppercase text-slate-500 flex items-center gap-1.5">
              <AlertTriangle className="w-3.5 h-3.5 text-rose-600" /> Late Returns Today
            </div>
            <div className="text-2xl font-bold text-rose-700 mt-1">{lateReturnsToday}</div>
          </div>
          <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm">
            <div className="text-[11px] font-semibold uppercase text-slate-500 flex items-center gap-1.5">
              <UserCheck className="w-3.5 h-3.5 text-indigo-600" /> Visitors Inside
            </div>
            <div className="text-2xl font-bold text-slate-900 mt-1">{visitorsInside}</div>
          </div>
          <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm">
            <div className="text-[11px] font-semibold uppercase text-slate-500 flex items-center gap-1.5">
              <Clock className="w-3.5 h-3.5 text-emerald-600" /> Movements Today
            </div>
            <div className="text-2xl font-bold text-slate-900 mt-1">{movementsToday}</div>
          </div>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-1 bg-white p-1 rounded-lg border border-slate-200">
          {role !== "guard" && (
            <>
              <button onClick={() => setSubTab("complaints")} className={`px-3.5 py-1.5 text-xs font-semibold rounded-md ${subTab === "complaints" ? "bg-indigo-600 text-white" : "text-slate-600"}`}>
                Complaints ({complaints.length})
              </button>
              <button onClick={() => setSubTab("leaves")} className={`px-3.5 py-1.5 text-xs font-semibold rounded-md ${subTab === "leaves" ? "bg-indigo-600 text-white" : "text-slate-600"}`}>
                Leaves ({leaves.length})
              </button>
            </>
          )}
          <button onClick={() => setSubTab("gate")} className={`px-3.5 py-1.5 text-xs font-semibold rounded-md ${subTab === "gate" ? "bg-indigo-600 text-white" : "text-slate-600"}`}>
            Gate Log & Late List
          </button>
          <button onClick={() => setSubTab("visitors")} className={`px-3.5 py-1.5 text-xs font-semibold rounded-md ${subTab === "visitors" ? "bg-indigo-600 text-white" : "text-slate-600"}`}>
            Visitors ({visitors.length})
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {subTab === "complaints" && role === "resident" && (
            <button
              onClick={() => {
                setComplaintForm({ residentId: residents[0]?._id || "", category: "plumbing", priority: "medium", title: "", description: "" });
                setShowCreateComplaint(true);
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold rounded-lg"
            >
              <Plus className="w-3.5 h-3.5" /> Raise Complaint
            </button>
          )}
          <span
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-semibold ${
              isOnline ? "bg-emerald-50 text-emerald-700" : "bg-rose-50 text-rose-700"
            }`}
          >
            {isOnline ? <Wifi className="w-3 h-3" /> : <WifiOff className="w-3 h-3" />}
            {isOnline ? "Online" : "Offline (Auto-queueing)"}
          </span>
          {offlineQueue.length > 0 && (
            <button
              onClick={syncOfflineQueue}
              disabled={syncing || !isOnline}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-amber-500 hover:bg-amber-600 disabled:opacity-50 text-white text-xs font-semibold rounded-lg"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${syncing ? "animate-spin" : ""}`} />
              Sync {offlineQueue.length} Queued Entry(s)
            </button>
          )}
        </div>
      </div>

      {msg && (
        <div
          role={msgType === "error" ? "alert" : "status"}
          className={`p-3 border text-sm rounded-lg flex justify-between items-center gap-2 ${
            msgType === "error"
              ? "bg-rose-50 border-rose-200 text-rose-800"
              : "bg-indigo-50 border-indigo-200 text-indigo-800"
          }`}
        >
          <span>{msg}</span>
          <button onClick={() => setMsg("")}><X className="w-4 h-4" /></button>
        </div>
      )}

      {subTab === "gate" && (
        <div className="space-y-4">
          {role === "warden" && (
            <div className="p-3 bg-slate-100 border border-slate-200 text-slate-700 text-xs rounded-lg">
              Operational monitoring view: Guards are primarily responsible for recording daily gate movements. You can monitor the late list and record exceptions when needed.
            </div>
          )}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
            <div className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm space-y-3">
              <h3 className="font-bold text-slate-900 text-sm flex items-center gap-2">
                <QrCode className="w-4 h-4 text-indigo-600" /> Record Exit / Entry (OPS-4)
              </h3>
              <input
                placeholder="Scan or enter QR code (e.g. SKB-XXXX)"
                className="w-full px-3 py-2 border rounded-lg text-sm font-mono"
                value={qrInput}
                onChange={(e) => {
                  setQrInput(e.target.value);
                  if (e.target.value) setSelectedResId("");
                }}
              />
              <div className="text-center text-xs text-slate-400">OR SEARCH BY NAME / QR</div>
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
                <input
                  placeholder="Type full name, partial name or QR..."
                  className="w-full pl-8 pr-3 py-2 border rounded-lg text-xs"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                />
              </div>
              {searchQuery.trim() && filteredResidents.length === 0 && (
                <p className="text-xs text-rose-600">No active resident matches &ldquo;{searchQuery.trim()}&rdquo;.</p>
              )}
              {searchQuery.trim() && filteredResidents.length > 0 && filteredResidents.length <= 4 && (
                <div className="flex flex-wrap gap-1.5">
                  {filteredResidents.map((r) => (
                    <button
                      type="button"
                      key={r._id}
                      onClick={() => {
                        setSelectedResId(r._id);
                        setQrInput("");
                      }}
                      className={`px-2 py-1 text-[11px] rounded-md border font-medium ${
                        selectedResId === r._id
                          ? "bg-indigo-600 text-white border-indigo-600"
                          : "bg-slate-50 text-slate-700 border-slate-200 hover:border-indigo-400"
                      }`}
                    >
                      {r.name} ({r.qrCode})
                    </button>
                  ))}
                </div>
              )}
              <select
                className="w-full px-3 py-2 border rounded-lg text-sm"
                value={selectedResId}
                onChange={(e) => {
                  setSelectedResId(e.target.value);
                  if (e.target.value) setQrInput("");
                }}
              >
                <option value="">-- Choose resident ({filteredResidents.length}) --</option>
                {filteredResidents.map((r) => (
                  <option key={r._id} value={r._id}>{r.name} ({r.qrCode})</option>
                ))}
              </select>
              <div className="grid grid-cols-2 gap-2 pt-1">
                <button onClick={() => recordGate("exit")} className="py-2.5 bg-amber-500 hover:bg-amber-600 text-white text-xs font-bold rounded-lg">
                  Log EXIT
                </button>
                <button onClick={() => recordGate("entry")} className="py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold rounded-lg">
                  Log ENTRY
                </button>
              </div>
              <div className="border-t pt-3 space-y-1.5">
                {process.env.NODE_ENV === "development" && (
                  <>
                    <button
                      onClick={() => recordGate("exit", true)}
                      className="w-full py-1.5 text-xs border border-slate-300 rounded-lg text-slate-600 inline-flex items-center justify-center gap-1.5 hover:bg-slate-50"
                    >
                      <WifiOff className="w-3.5 h-3.5" /> Queue Offline Exit (Simulation)
                    </button>
                    <p className="text-[10px] text-slate-400 text-center">
                      Real offline browser entries auto-queue in localStorage and auto-sync when online.
                    </p>
                  </>
                )}
                {process.env.NODE_ENV !== "development" && (
                  <p className="text-[10px] text-slate-400 text-center">
                    When offline, entries auto-queue in localStorage and auto-sync when online.
                  </p>
                )}
              </div>
              <div className="pt-2">
                <div className="text-xs font-bold text-rose-600 uppercase mb-2">Currently Out / Late List ({currentlyOut.length})</div>
                <div className="space-y-1.5 max-h-56 overflow-y-auto">
                  {currentlyOut.map((l) => (
                    <div key={l._id} className="text-xs p-2 rounded bg-rose-50 border border-rose-100 flex justify-between gap-2">
                      <span className="font-medium text-rose-900 truncate">{l.residentId?.name}</span>
                      <span className="text-rose-600 shrink-0">{formatDateTime(l.at)}</span>
                    </div>
                  ))}
                  {currentlyOut.length === 0 && (
                    <div className="text-xs text-slate-400">All residents are currently inside.</div>
                  )}
                </div>
              </div>
            </div>

            <div className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm lg:col-span-2">
              <h3 className="font-bold text-slate-900 text-sm mb-3">Recent Gate Movement</h3>
              <div className="divide-y divide-slate-100">
                {logs.map((l) => (
                  <div key={l._id} className="py-2.5 flex flex-wrap items-center justify-between gap-2 text-sm">
                    <div>
                      <span className="font-semibold text-slate-900">{l.residentId?.name}</span>
                      <span className={`ml-2 px-2 py-0.5 text-[10px] font-bold uppercase rounded-full ${l.direction === "entry" ? "bg-emerald-50 text-emerald-700" : "bg-amber-50 text-amber-700"}`}>
                        {l.direction}
                      </span>
                      {l.isLateReturn && (
                        <span className="ml-2 px-2 py-0.5 text-[10px] font-bold bg-rose-50 text-rose-700 rounded-full">
                          LATE RETURN
                        </span>
                      )}
                    </div>
                    <div className="text-xs text-slate-500">
                      {l.method.toUpperCase()} · {formatDateTime(l.at)}
                    </div>
                  </div>
                ))}
                {logs.length === 0 && (
                  <div className="py-6 text-center text-xs text-slate-400">No gate movements logged yet.</div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {subTab === "complaints" && (
        <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-xs uppercase text-slate-500">
              <tr>
                <th className="text-left px-4 py-3">Complaint</th>
                <th className="text-left px-4 py-3">Resident / Room</th>
                <th className="text-left px-4 py-3">SLA Due</th>
                <th className="text-left px-4 py-3">Status</th>
                <th className="text-right px-4 py-3">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {complaints.map((c) => (
                <tr key={c._id}>
                  <td className="px-4 py-3">
                    <div className="font-semibold text-slate-900 flex items-center gap-2">
                      {c.title}
                      {c.isOverdue && (
                        <span className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] font-bold bg-rose-100 text-rose-700 rounded">
                          <AlertTriangle className="w-2.5 h-2.5" /> ESCALATED
                        </span>
                      )}
                    </div>
                    <div className="text-xs text-slate-500 capitalize">{c.category}</div>
                  </td>
                  <td className="px-4 py-3 text-xs">{c.residentId?.name} {c.roomNumber ? `(Room ${c.roomNumber})` : ""}</td>
                  <td className="px-4 py-3 text-xs text-slate-500">{formatDateTime(c.dueAt)}</td>
                  <td className="px-4 py-3 text-xs font-semibold capitalize">{c.status.replace("_", " ")}</td>
                  <td className="px-4 py-3 text-right space-x-1.5 whitespace-nowrap">
                    <button
                      onClick={() => setDetailComplaint(c)}
                      className="inline-flex items-center gap-1 px-2 py-1 text-xs border border-slate-200 rounded-md hover:bg-slate-50"
                    >
                      <Eye className="w-3 h-3" /> Details
                    </button>
                    {c.status !== "resolved" && c.status !== "closed" && (
                      <>
                        {c.status === "open" && (
                          <button onClick={() => updateComplaint(c._id, "in_progress")} className="px-2.5 py-1 text-xs border rounded-md hover:bg-slate-50">
                            Start
                          </button>
                        )}
                        <button onClick={() => updateComplaint(c._id, "resolved")} className="px-2.5 py-1 text-xs bg-emerald-600 text-white rounded-md">
                          Resolve
                        </button>
                      </>
                    )}
                  </td>
                </tr>
              ))}
              {complaints.length === 0 && (
                <tr><td colSpan={5} className="px-4 py-6 text-center text-xs text-slate-400">No complaints raised yet.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      {subTab === "leaves" && (
        <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-xs uppercase text-slate-500">
              <tr>
                <th className="text-left px-4 py-3">Resident</th>
                <th className="text-left px-4 py-3">Dates</th>
                <th className="text-left px-4 py-3">Reason</th>
                <th className="text-left px-4 py-3">Status</th>
                <th className="text-right px-4 py-3">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {leaves.map((l) => (
                <tr key={l._id}>
                  <td className="px-4 py-3 font-semibold text-xs">{l.residentId?.name}</td>
                  <td className="px-4 py-3 text-xs">{formatDate(l.from)} → {formatDate(l.to)}</td>
                  <td className="px-4 py-3 text-xs text-slate-600">
                    <div>{l.reason} {l.destination ? `(${l.destination})` : ""}</div>
                    {l.rejectionReason && <div className="text-[11px] text-rose-600">Rejected: {l.rejectionReason}</div>}
                  </td>
                  <td className="px-4 py-3 text-xs">
                    <span className={`px-2 py-0.5 rounded-full font-semibold capitalize ${
                      l.status === "approved" ? "bg-emerald-50 text-emerald-700"
                        : l.status === "returned" ? "bg-indigo-50 text-indigo-700"
                        : l.status === "rejected" || l.status === "cancelled" ? "bg-slate-100 text-slate-600"
                        : "bg-amber-50 text-amber-700"
                    }`}>
                      {l.status}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-right space-x-1.5 whitespace-nowrap">
                    {l.status === "pending" && (
                      <>
                        <button onClick={() => decideLeave(l._id, "approved")} className="inline-flex items-center gap-1 px-2.5 py-1 text-xs bg-emerald-600 text-white rounded-md">
                          <Check className="w-3 h-3" /> Approve
                        </button>
                        <button onClick={() => { setRejectTarget(l); setRejectReason(""); }} className="px-2.5 py-1 text-xs border border-rose-200 text-rose-700 rounded-md hover:bg-rose-50">
                          Reject
                        </button>
                        <button onClick={() => cancelLeave(l._id)} className="px-2.5 py-1 text-xs border border-slate-200 text-slate-600 rounded-md hover:bg-slate-50">
                          Cancel
                        </button>
                      </>
                    )}
                    {l.status === "approved" && (
                      <>
                        <button onClick={() => markLeaveReturned(l._id)} className="px-2.5 py-1 text-xs bg-indigo-600 text-white rounded-md hover:bg-indigo-700">
                          Mark Returned
                        </button>
                        <button onClick={() => cancelLeave(l._id)} className="px-2.5 py-1 text-xs border border-slate-200 text-slate-600 rounded-md hover:bg-slate-50">
                          Cancel
                        </button>
                      </>
                    )}
                  </td>
                </tr>
              ))}
              {leaves.length === 0 && (
                <tr><td colSpan={5} className="px-4 py-6 text-center text-xs text-slate-400">No leave requests yet.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      {subTab === "visitors" && (
        <div className="space-y-4">
          {role === "warden" && (
            <div className="p-3 bg-slate-100 border border-slate-200 text-slate-700 text-xs rounded-lg">
              Operational monitoring view: Guards are primarily responsible for checking visitors in and out.
            </div>
          )}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
            <form onSubmit={logVisitor} className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm space-y-3 h-fit">
              <h3 className="font-bold text-sm text-slate-900 flex items-center gap-2"><UserCheck className="w-4 h-4 text-indigo-600" /> Log Visitor (OPS-6)</h3>
              <input required placeholder="Visitor Name" className="w-full px-3 py-2 border rounded-lg text-sm" value={visForm.name} onChange={(e) => setVisForm({ ...visForm, name: e.target.value })} />
              <input required placeholder="Phone Number" className="w-full px-3 py-2 border rounded-lg text-sm" value={visForm.phone} onChange={(e) => setVisForm({ ...visForm, phone: e.target.value })} />
              <select required className="w-full px-3 py-2 border rounded-lg text-sm" value={visForm.residentId} onChange={(e) => setVisForm({ ...visForm, residentId: e.target.value })}>
                <option value="">Resident visited...</option>
                {residents.map((r) => <option key={r._id} value={r._id}>{r.name}</option>)}
              </select>
              <input placeholder="Purpose" className="w-full px-3 py-2 border rounded-lg text-sm" value={visForm.purpose} onChange={(e) => setVisForm({ ...visForm, purpose: e.target.value })} />
              <button type="submit" className="w-full py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold rounded-lg">Check-in Visitor</button>
            </form>

            <div className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm lg:col-span-2 space-y-4">
              <div className="grid grid-cols-3 gap-3 pb-4 border-b border-slate-100">
                <div>
                  <div className="text-[11px] font-medium text-slate-500">Total visitors</div>
                  <div className="text-xl font-bold text-slate-900 mt-0.5">{visitors.length}</div>
                </div>
                <div>
                  <div className="text-[11px] font-medium text-slate-500">Currently inside</div>
                  <div className="text-xl font-bold text-emerald-600 mt-0.5">{visitorsInside}</div>
                </div>
                <div>
                  <div className="text-[11px] font-medium text-slate-500">Checked out</div>
                  <div className="text-xl font-bold text-slate-700 mt-0.5">{visitorsCheckedOut}</div>
                </div>
              </div>

              <div className="divide-y divide-slate-100">
                {visitors.map((v) => (
                  <div key={v._id} className="py-3 flex flex-wrap justify-between items-center gap-2 text-sm">
                    <div>
                      <div className="font-semibold text-slate-900">{v.name} <span className="text-xs font-normal text-slate-500">({v.phone})</span></div>
                      <div className="text-xs text-slate-500">Visiting {v.residentId?.name} · Purpose: {v.purpose || "General"}</div>
                      <div className="text-xs text-slate-400 mt-0.5">
                        In: {formatDateTime(v.inAt)}{v.outAt ? ` · Out: ${formatDateTime(v.outAt)}` : ""}
                      </div>
                    </div>
                    {v.outAt ? (
                      <span className="px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">
                        Checked out
                      </span>
                    ) : (
                      <button
                        onClick={() => checkoutVisitor(v._id)}
                        className="px-2.5 py-1 text-xs border border-slate-300 rounded-md hover:bg-slate-50 font-medium"
                      >
                        Mark Out
                      </button>
                    )}
                  </div>
                ))}
                {visitors.length === 0 && (
                  <div className="py-6 text-center text-xs text-slate-400">No visitors logged yet.</div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Raise Complaint Modal (OPS-1) */}
      {showCreateComplaint && (
        <div className="fixed inset-0 bg-slate-900/40 z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl max-w-md w-full p-6 shadow-xl">
            <div className="flex justify-between items-center mb-3">
              <h3 className="font-bold text-slate-900">Raise Complaint (OPS-1)</h3>
              <button onClick={() => setShowCreateComplaint(false)}><X className="w-4 h-4" /></button>
            </div>
            <form onSubmit={handleCreateComplaint} className="space-y-3">
              <div>
                <label className="text-xs font-medium text-slate-700">Resident *</label>
                <select required className="w-full mt-1 px-3 py-2 border rounded-lg text-sm" value={complaintForm.residentId} onChange={(e) => setComplaintForm({ ...complaintForm, residentId: e.target.value })}>
                  <option value="">Select resident...</option>
                  {residents.map((r) => <option key={r._id} value={r._id}>{r.name}</option>)}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-medium text-slate-700">Category</label>
                  <select className="w-full mt-1 px-3 py-2 border rounded-lg text-sm" value={complaintForm.category} onChange={(e) => setComplaintForm({ ...complaintForm, category: e.target.value })}>
                    <option value="plumbing">Plumbing</option>
                    <option value="electrical">Electrical</option>
                    <option value="wifi">Wi-Fi</option>
                    <option value="cleaning">Cleaning</option>
                    <option value="food">Food</option>
                    <option value="security">Security</option>
                    <option value="other">Other</option>
                  </select>
                </div>
                <div>
                  <label className="text-xs font-medium text-slate-700">Priority</label>
                  <select className="w-full mt-1 px-3 py-2 border rounded-lg text-sm" value={complaintForm.priority} onChange={(e) => setComplaintForm({ ...complaintForm, priority: e.target.value })}>
                    <option value="low">Low</option>
                    <option value="medium">Medium</option>
                    <option value="high">High</option>
                  </select>
                </div>
              </div>
              <div>
                <label className="text-xs font-medium text-slate-700">Title *</label>
                <input required className="w-full mt-1 px-3 py-2 border rounded-lg text-sm" value={complaintForm.title} onChange={(e) => setComplaintForm({ ...complaintForm, title: e.target.value })} />
              </div>
              <div>
                <label className="text-xs font-medium text-slate-700">Description *</label>
                <textarea required rows={3} className="w-full mt-1 px-3 py-2 border rounded-lg text-sm" value={complaintForm.description} onChange={(e) => setComplaintForm({ ...complaintForm, description: e.target.value })} />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setShowCreateComplaint(false)} className="px-4 py-2 text-xs border rounded-lg">Cancel</button>
                <button type="submit" className="px-4 py-2 text-xs bg-indigo-600 text-white rounded-lg font-semibold">Submit Complaint</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Complaint Details & Timeline Modal */}
      {detailComplaint && (
        <div className="fixed inset-0 bg-slate-900/40 z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl max-w-lg w-full p-6 shadow-xl max-h-[85vh] overflow-y-auto space-y-4">
            <div className="flex justify-between items-start gap-3">
              <div>
                <h3 className="font-bold text-slate-900">{detailComplaint.title}</h3>
                <div className="text-xs text-slate-500 capitalize">
                  {detailComplaint.category} · {detailComplaint.priority || "medium"} priority · {detailComplaint.residentId?.name}
                </div>
              </div>
              <button onClick={() => setDetailComplaint(null)}><X className="w-4 h-4" /></button>
            </div>
            {detailComplaint.description && (
              <p className="text-sm text-slate-700 bg-slate-50 p-3 rounded-lg border border-slate-100">{detailComplaint.description}</p>
            )}
            {isSafePhotoUrl(detailComplaint.photoUrl) && (
              <img src={detailComplaint.photoUrl} alt="Complaint attachment" className="w-full max-h-60 object-cover rounded-lg border" />
            )}
            <div>
              <div className="text-xs font-bold uppercase text-slate-500 mb-2">History Timeline</div>
              <div className="space-y-2">
                {(detailComplaint.history || []).map((h, i) => (
                  <div key={i} className="p-2.5 rounded-lg border border-slate-100 bg-slate-50 text-xs">
                    <div className="flex justify-between gap-2">
                      <span className="font-semibold capitalize text-slate-900">{h.status.replace("_", " ")}</span>
                      <span className="text-slate-400">{formatDateTime(h.at)}</span>
                    </div>
                    <div className="text-slate-600 mt-0.5">{h.note} {h.byName ? `— ${h.byName}` : ""}</div>
                  </div>
                ))}
                {(!detailComplaint.history || detailComplaint.history.length === 0) && (
                  <div className="text-xs text-slate-400">No status history recorded.</div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Reject Leave Modal */}
      {rejectTarget && (
        <div className="fixed inset-0 bg-slate-900/40 z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl max-w-sm w-full p-6 shadow-xl">
            <div className="flex justify-between items-center mb-3">
              <h3 className="font-bold text-slate-900">Reject Leave Request</h3>
              <button onClick={() => setRejectTarget(null)}><X className="w-4 h-4" /></button>
            </div>
            <p className="text-xs text-slate-500 mb-3">Provide a reason for rejecting {rejectTarget.residentId?.name}&rsquo;s leave.</p>
            <textarea
              rows={3}
              required
              placeholder="e.g. Exam week / curfew policy"
              className="w-full px-3 py-2 border rounded-lg text-sm"
              value={rejectReason}
              onChange={(e) => setRejectReason(e.target.value)}
            />
            <div className="flex justify-end gap-2 mt-4">
              <button type="button" onClick={() => setRejectTarget(null)} className="px-4 py-2 text-xs border rounded-lg">Cancel</button>
              <button
                type="button"
                onClick={() => decideLeave(rejectTarget._id, "rejected", rejectReason.trim() || "Rejected by staff")}
                className="px-4 py-2 text-xs bg-rose-600 text-white rounded-lg font-semibold"
              >
                Confirm Reject
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
