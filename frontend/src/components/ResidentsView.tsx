"use client";

import { useEffect, useState } from "react";
import { Calculator, ExternalLink, History, LogOut, Plus, Upload, UserPlus, X } from "lucide-react";
import { apiFetch, formatDate, formatINR, logApiError } from "@/lib/api";

interface ResidentRow {
  _id: string;
  name: string;
  phone: string;
  dob: string;
  status: string;
  isMinor: boolean;
  qrCode: string;
  depositHeldPaise: number;
  openDuesPaise: number;
  guardian: { name: string; phone: string };
  currentRoomId?: { number: string; baseRentPaise: number };
  currentBedId?: { _id: string; label: string };
  hostelId?: { _id: string; name: string };
  consent?: { guardianConsentRecorded: boolean };
}

interface EnquiryRow {
  _id: string;
  name: string;
  phone: string;
  email?: string;
  source: string;
  preferredSharing?: number;
  status: string;
  notes?: string;
  bookingAmountPaise?: number;
  reservedBedId?: { _id: string; label: string; status?: string };
  holdExpiresAt?: string;
  hostelId?: { _id: string; name: string };
}

interface AllotmentHistoryRow {
  _id: string;
  from: string;
  to?: string;
  rentPaise: number;
  status: string;
  hostelId?: { name: string; code?: string };
  roomId?: { number: string; floor?: number };
  bedId?: { label: string };
}

interface ImportResult {
  total: number;
  imported: number;
  failed: number;
  results: Array<{ row: number; status: "imported" | "error"; message: string }>;
}

const SAMPLE_RESIDENT_CSV = `name,phone,email,dob,roomNumber,bedLabel,guardianName,guardianPhone,depositRupees,openingBalanceRupees
Rohan Verma,9876543210,rohan@example.com,2003-05-14,101,A,Suresh Verma,9876543211,10000,0`;

function parseCsvRows(text: string): Array<Record<string, string>> {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length < 2) return [];
  const parseLine = (line: string): string[] => {
    const out: string[] = [];
    let cur = "";
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') {
        if (inQuotes && line[i + 1] === '"') {
          cur += '"';
          i++;
        } else {
          inQuotes = !inQuotes;
        }
      } else if (ch === "," && !inQuotes) {
        out.push(cur.trim());
        cur = "";
      } else {
        cur += ch;
      }
    }
    out.push(cur.trim());
    return out;
  };
  const headers = parseLine(lines[0]).map((h) => h.trim());
  return lines.slice(1).map((line) => {
    const cols = parseLine(line);
    const obj: Record<string, string> = {};
    headers.forEach((h, idx) => {
      if (h) obj[h] = cols[idx] ?? "";
    });
    return obj;
  });
}

const EMPTY_CHECKIN = {
  enquiryId: "",
  name: "",
  phone: "",
  email: "",
  dob: "2002-01-01",
  gender: "male" as "male" | "female" | "other",
  occupation: "",
  organization: "",
  bedId: "",
  guardianName: "",
  guardianPhone: "",
  emergencyName: "",
  emergencyPhone: "",
  depositRupees: "",
  foodIncluded: true,
  joinedAt: new Date().toISOString().slice(0, 10),
  guardianConsentRecorded: false,
  privacyNoticeAccepted: true,
};

export function ResidentsView({
  hostelId,
  canEdit,
  canSettle = true,
}: {
  hostelId: string;
  canEdit: boolean;
  canSettle?: boolean;
}) {
  const [tab, setTab] = useState<"residents" | "enquiries">("residents");
  const [residents, setResidents] = useState<ResidentRow[]>([]);
  const [enquiries, setEnquiries] = useState<EnquiryRow[]>([]);
  const [vacantBeds, setVacantBeds] = useState<Array<{ _id: string; label: string; roomNumber: string }>>([]);
  const [msg, setMsg] = useState("");
  const [showCheckIn, setShowCheckIn] = useState(false);
  const [settleTarget, setSettleTarget] = useState<ResidentRow | null>(null);
  const [inspectTarget, setInspectTarget] = useState<ResidentRow | null>(null);
  const [inspectForm, setInspectForm] = useState({ damageRupees: "0", inspectionNote: "Room inspected" });
  const [settleForm, setSettleForm] = useState({ noticeGivenDays: "", electricityRupees: "", damageRupees: "0", inspectionNote: "" });
  const [preview, setPreview] = useState<Record<string, number> | null>(null);
  const [checkInForm, setCheckInForm] = useState(EMPTY_CHECKIN);

  // Enquiries modals
  const [showEnquiryModal, setShowEnquiryModal] = useState(false);
  const [enquiryForm, setEnquiryForm] = useState({
    name: "",
    phone: "",
    email: "",
    source: "walk_in",
    preferredSharing: "2",
    budgetRupees: "",
    notes: "",
  });
  const [reserveTarget, setReserveTarget] = useState<EnquiryRow | null>(null);
  const [reserveForm, setReserveForm] = useState({ bedId: "", bookingAmountRupees: "2000", holdDays: "3" });

  // CSV Import modal (RES-6)
  const [showImport, setShowImport] = useState(false);
  const [csvText, setCsvText] = useState(SAMPLE_RESIDENT_CSV);
  const [importResult, setImportResult] = useState<ImportResult | null>(null);
  const [importing, setImporting] = useState(false);

  // Allotment History modal (BED-4)
  const [historyTarget, setHistoryTarget] = useState<ResidentRow | null>(null);
  const [historyRows, setHistoryRows] = useState<AllotmentHistoryRow[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);

  const load = () => {
    const q = hostelId ? `?hostelId=${hostelId}` : "";
    Promise.all([
      apiFetch<{ residents: ResidentRow[] }>(`/residents${q}`),
      apiFetch<{ enquiries: EnquiryRow[] }>(`/enquiries${q}`),
      apiFetch<{ floors: Array<{ rooms: Array<{ number: string; beds: Array<{ _id: string; label: string; status: string }> }> }> }>(`/bed-map${q}`),
    ])
      .then(([r, e, bm]) => {
        setResidents(r.residents || []);
        setEnquiries(e.enquiries || []);
        const vb = bm.floors.flatMap((f) =>
          f.rooms.flatMap((rm) => rm.beds.filter((b) => b.status === "vacant").map((b) => ({ _id: b._id, label: b.label, roomNumber: rm.number })))
        );
        setVacantBeds(vb);
      })
      .catch(logApiError);
  };

  useEffect(() => {
    setMsg("");
    load();
  }, [hostelId]);

  useEffect(() => {
    setMsg("");
  }, [tab]);

  const loadSettlementPreview = async (r: ResidentRow, formState = settleForm) => {
    try {
      // Build query params only for non-empty values
      // Empty values allow backend to use defaults/auto-populate from inspection
      const params = new URLSearchParams();
      
      // Only add notice days if explicitly set (non-empty)
      if (formState.noticeGivenDays) {
        params.set("noticeGivenDays", formState.noticeGivenDays);
      }
      
      // Only add electricity if user explicitly entered a non-zero value
      const electricityNum = Number(formState.electricityRupees || 0);
      if (electricityNum > 0) {
        params.set("electricityRupees", formState.electricityRupees);
      }
      
      // Only add damage if user explicitly entered a non-zero value
      // This allows backend to auto-populate from inspection record
      const damageNum = Number(formState.damageRupees || 0);
      if (damageNum > 0) {
        params.set("damageRupees", formState.damageRupees);
      }
      
      const qs = params.toString() ? `?${params.toString()}` : "";
      const data = await apiFetch<{
        calculation: Record<string, number>;
        inspectionDamagePaise?: number;
        inspectionNote?: string;
        noticeGivenDays?: number;
      }>(`/residents/${r._id}/settlement-preview${qs}`);
      
      setPreview(data.calculation);
      
      // Auto-populate empty fields from preview data on first load
      if (formState.noticeGivenDays === "") {
        setSettleForm(f => ({ 
          ...f, 
          noticeGivenDays: (data.noticeGivenDays || 0).toString() 
        }));
      }
      if (formState.damageRupees === "0" && data.inspectionDamagePaise) {
        const damageRupees = Math.round(data.inspectionDamagePaise / 100);
        setSettleForm(f => ({ ...f, damageRupees: damageRupees.toString() }));
      }
      if (formState.inspectionNote === "" && data.inspectionNote) {
        setSettleForm(f => ({ ...f, inspectionNote: data.inspectionNote || "" }));
      }
      if (formState.electricityRupees === "") {
        setSettleForm(f => ({ ...f, electricityRupees: "0" }));
      }
    } catch (err) {
      setMsg(err instanceof Error ? err.message : "Preview failed");
    }
  };

  const handleCheckIn = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!hostelId) return setMsg("Please select a specific hostel first.");
    try {
      await apiFetch("/residents/check-in", {
        method: "POST",
        body: JSON.stringify({
          hostelId,
          bedId: checkInForm.bedId,
          name: checkInForm.name,
          phone: checkInForm.phone,
          email: checkInForm.email.trim() || undefined,
          dob: checkInForm.dob,
          gender: checkInForm.gender,
          occupation: checkInForm.occupation.trim() || undefined,
          organization: checkInForm.organization.trim() || undefined,
          guardianName: checkInForm.guardianName,
          guardianPhone: checkInForm.guardianPhone,
          emergencyName: checkInForm.emergencyName.trim() || checkInForm.guardianName,
          emergencyPhone: checkInForm.emergencyPhone.trim() || checkInForm.guardianPhone,
          depositRupees: checkInForm.depositRupees !== "" ? Number(checkInForm.depositRupees) : undefined,
          foodIncluded: checkInForm.foodIncluded,
          joinedAt: checkInForm.joinedAt || undefined,
          guardianConsentRecorded: checkInForm.guardianConsentRecorded,
          privacyNoticeAccepted: checkInForm.privacyNoticeAccepted,
          enquiryId: checkInForm.enquiryId || undefined,
        }),
      });
      setShowCheckIn(false);
      setCheckInForm(EMPTY_CHECKIN);
      setMsg("Resident checked in! Bed marked occupied, deposit held, joining invoice generated.");
      load();
    } catch (err) {
      setMsg(err instanceof Error ? err.message : "Check-in failed");
    }
  };

  const handleCreateEnquiry = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!hostelId) return setMsg("Please select a specific hostel first.");
    try {
      const res = await apiFetch<{ autoWaitlisted?: boolean }>("/enquiries", {
        method: "POST",
        body: JSON.stringify({
          hostelId,
          name: enquiryForm.name,
          phone: enquiryForm.phone,
          email: enquiryForm.email.trim() || undefined,
          source: enquiryForm.source,
          preferredSharing: enquiryForm.preferredSharing ? Number(enquiryForm.preferredSharing) : undefined,
          budgetRupees: enquiryForm.budgetRupees ? Number(enquiryForm.budgetRupees) : undefined,
          notes: enquiryForm.notes.trim() || undefined,
        }),
      });
      setShowEnquiryModal(false);
      setEnquiryForm({ name: "", phone: "", email: "", source: "walk_in", preferredSharing: "2", budgetRupees: "", notes: "" });
      setMsg(res.autoWaitlisted ? "No vacant beds — enquiry added to waiting list." : "Enquiry added.");
      load();
    } catch (err) {
      setMsg(err instanceof Error ? err.message : "Failed to create enquiry");
    }
  };

  const handleEnquiryStatus = async (id: string, status: string) => {
    try {
      await apiFetch(`/enquiries/${id}/status`, {
        method: "PATCH",
        body: JSON.stringify({ status }),
      });
      setMsg(`Enquiry status updated to ${status}.`);
      load();
    } catch (err) {
      setMsg(err instanceof Error ? err.message : "Failed to update status");
    }
  };

  const handleReserveBed = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reserveTarget) return;
    try {
      await apiFetch(`/enquiries/${reserveTarget._id}/reserve`, {
        method: "POST",
        body: JSON.stringify({
          bedId: reserveForm.bedId,
          bookingAmountRupees: Number(reserveForm.bookingAmountRupees || 0),
          holdDays: Number(reserveForm.holdDays || 3),
        }),
      });
      setReserveTarget(null);
      setMsg(`Bed reserved for ${reserveTarget.name}.`);
      load();
    } catch (err) {
      setMsg(err instanceof Error ? err.message : "Reservation failed");
    }
  };

  const handleOfferBed = async (eq: EnquiryRow) => {
    try {
      await apiFetch(`/enquiries/${eq._id}/offer-bed`, {
        method: "POST",
        body: JSON.stringify({ holdHours: 24 }),
      });
      setMsg(`Vacant bed offered to ${eq.name} (24h hold).`);
      load();
    } catch (err) {
      setMsg(err instanceof Error ? err.message : "Failed to offer bed");
    }
  };

  const handleReleaseReservation = async (eq: EnquiryRow) => {
    try {
      await apiFetch(`/enquiries/${eq._id}/release-reservation`, { method: "POST" });
      setMsg(`Reservation released for ${eq.name}. Bed returned to vacant.`);
      load();
    } catch (err) {
      setMsg(err instanceof Error ? err.message : "Failed to release reservation");
    }
  };

  const openConvertCheckIn = (eq: EnquiryRow) => {
    setCheckInForm({
      ...EMPTY_CHECKIN,
      enquiryId: eq._id,
      name: eq.name,
      phone: eq.phone,
      email: eq.email || "",
      bedId: eq.reservedBedId?._id || "",
    });
    setShowCheckIn(true);
  };

  const handleImportResidents = async () => {
    if (!hostelId) return setMsg("Please select a specific hostel first.");
    const rows = parseCsvRows(csvText);
    if (rows.length === 0) return setMsg("Paste CSV data with a header row and at least one resident row.");
    setImporting(true);
    setImportResult(null);
    try {
      const res = await apiFetch<ImportResult>("/residents/import", {
        method: "POST",
        body: JSON.stringify({ hostelId, rows }),
      });
      setImportResult(res);
      setMsg(`Import finished: ${res.imported} imported, ${res.failed} error(s).`);
      load();
    } catch (err) {
      setMsg(err instanceof Error ? err.message : "Import failed");
    } finally {
      setImporting(false);
    }
  };

  const openAllotmentHistory = async (r: ResidentRow) => {
    setHistoryTarget(r);
    setHistoryRows([]);
    setHistoryLoading(true);
    try {
      const res = await apiFetch<{ allotments: AllotmentHistoryRow[] }>(`/residents/${r._id}/allotments`);
      setHistoryRows(res.allotments || []);
    } catch (err) {
      setMsg(err instanceof Error ? err.message : "Failed to load bed history");
    } finally {
      setHistoryLoading(false);
    }
  };

  const handleMoveOut = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!settleTarget) return;
    try {
      const res = await apiFetch<{
        settlement: { refundPaise: number };
        nextWaitlistedEnquiry?: { name: string; phone: string } | null;
      }>(`/residents/${settleTarget._id}/move-out`, {
        method: "POST",
        body: JSON.stringify({
          noticeGivenDays: Number(settleForm.noticeGivenDays),
          electricityRupees: Number(settleForm.electricityRupees),
          damageRupees: Number(settleForm.damageRupees),
          inspectionNote: settleForm.inspectionNote,
        }),
      });
      setSettleTarget(null);
      setPreview(null);
      const waitlistHint = res.nextWaitlistedEnquiry
        ? ` Next waitlisted lead: ${res.nextWaitlistedEnquiry.name} (${res.nextWaitlistedEnquiry.phone}).`
        : "";
      setMsg(`Move-out settled! Refund due: ${formatINR(res.settlement.refundPaise)}. Bed released.${waitlistHint}`);
      load();
    } catch (err) {
      setMsg(err instanceof Error ? err.message : "Move-out failed");
    }
  };

  const handleRecordInspection = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!inspectTarget) return;
    try {
      await apiFetch(`/residents/${inspectTarget._id}/inspection`, {
        method: "POST",
        body: JSON.stringify({
          damageRupees: Number(inspectForm.damageRupees || 0),
          inspectionNote: inspectForm.inspectionNote.trim() || "Room inspected",
        }),
      });
      setInspectTarget(null);
      setMsg("Room inspection recorded. Ready for Accountant/Owner financial settlement.");
      load();
    } catch (err) {
      setMsg(err instanceof Error ? err.message : "Inspection failed");
    }
  };

  const handleGiveNotice = async (r: ResidentRow) => {
    const outDate = new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10);
    try {
      await apiFetch(`/residents/${r._id}/notice`, {
        method: "POST",
        body: JSON.stringify({ intendedMoveOutAt: outDate }),
      });
      setMsg(`${r.name} marked On Notice. Bed is now visible for advance booking.`);
      load();
    } catch (err) {
      setMsg(err instanceof Error ? err.message : "Failed");
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex gap-2 bg-white p-1 rounded-lg border border-slate-200">
          <button
            onClick={() => setTab("residents")}
            className={`px-3.5 py-1.5 text-xs font-semibold rounded-md ${tab === "residents" ? "bg-indigo-600 text-white" : "text-slate-600 hover:bg-slate-50"}`}
          >
            Residents ({residents.length})
          </button>
          <button
            onClick={() => setTab("enquiries")}
            className={`px-3.5 py-1.5 text-xs font-semibold rounded-md ${tab === "enquiries" ? "bg-indigo-600 text-white" : "text-slate-600 hover:bg-slate-50"}`}
          >
            Enquiries & Waitlist ({enquiries.length})
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {hostelId && (
            <a
              href={`/enquiry/${hostelId}`}
              target="_blank"
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold border border-slate-300 bg-white rounded-lg hover:border-indigo-400 text-slate-700"
            >
              <ExternalLink className="w-3.5 h-3.5" /> Shareable Enquiry Link
            </a>
          )}
          {canEdit && tab === "enquiries" && (
            <button
              onClick={() => setShowEnquiryModal(true)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold rounded-lg"
            >
              <Plus className="w-4 h-4" /> Add Walk-in Enquiry
            </button>
          )}
          {canEdit && tab === "residents" && (
            <>
              <button
                onClick={() => { setImportResult(null); setShowImport(true); }}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold border border-slate-300 bg-white rounded-lg hover:border-indigo-400 text-slate-700"
              >
                <Upload className="w-3.5 h-3.5" /> Import CSV
              </button>
              <button
                onClick={() => { setCheckInForm(EMPTY_CHECKIN); setShowCheckIn(true); }}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold rounded-lg"
              >
                <UserPlus className="w-4 h-4" /> Check-in Resident
              </button>
            </>
          )}
        </div>
      </div>

      {msg && (
        <div className="p-3 bg-indigo-50 border border-indigo-200 text-indigo-800 text-sm rounded-lg flex justify-between gap-2">
          <span>{msg}</span>
          <button onClick={() => setMsg("")}><X className="w-4 h-4" /></button>
        </div>
      )}

      {tab === "residents" ? (
        <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 text-xs uppercase text-slate-500">
                <tr>
                  <th className="text-left px-4 py-3">Resident</th>
                  <th className="text-left px-4 py-3">Room / Bed</th>
                  <th className="text-left px-4 py-3">Status</th>
                  <th className="text-left px-4 py-3">Deposit Held</th>
                  <th className="text-left px-4 py-3">Open Dues</th>
                  <th className="text-right px-4 py-3">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {residents.map((r) => (
                  <tr key={r._id} className="hover:bg-slate-50/60">
                    <td className="px-4 py-3">
                      <div className="font-semibold text-slate-900 flex items-center gap-2">
                        {r.name}
                        {r.isMinor && (
                          <span className="px-1.5 py-0.5 text-[10px] font-bold bg-amber-100 text-amber-800 rounded">
                            MINOR {r.consent?.guardianConsentRecorded ? "✓ CONSENT" : "⚠ NO CONSENT"}
                          </span>
                        )}
                      </div>
                      <div className="text-xs text-slate-500">{r.phone} · QR: {r.qrCode}</div>
                    </td>
                    <td className="px-4 py-3 text-xs">
                      {r.currentRoomId ? `Room ${r.currentRoomId.number} — Bed ${r.currentBedId?.label}` : "—"}
                    </td>
                    <td className="px-4 py-3">
                      <span className={`px-2 py-0.5 rounded-full text-xs font-semibold capitalize ${
                        r.status === "active" ? "bg-emerald-50 text-emerald-700" : r.status === "on_notice" ? "bg-purple-50 text-purple-700" : "bg-slate-100 text-slate-600"
                      }`}>
                        {r.status.replace("_", " ")}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-xs font-medium">{formatINR(r.depositHeldPaise)}</td>
                    <td className="px-4 py-3 text-xs font-semibold text-rose-600">
                      {r.openDuesPaise > 0 ? formatINR(r.openDuesPaise) : <span className="text-emerald-600">Cleared</span>}
                    </td>
                    <td className="px-4 py-3 text-right space-x-1.5 whitespace-nowrap">
                      <button
                        onClick={() => openAllotmentHistory(r)}
                        className="inline-flex items-center gap-1 px-2 py-1 text-xs border border-slate-200 text-slate-700 rounded-md hover:bg-slate-50"
                        title="View bed allotment & transfer history"
                      >
                        <History className="w-3 h-3" /> History
                      </button>
                      {canEdit && r.status === "active" && (
                        <button onClick={() => handleGiveNotice(r)} className="px-2.5 py-1 text-xs border border-purple-200 text-purple-700 rounded-md hover:bg-purple-50">
                          Mark Notice
                        </button>
                      )}
                      {canEdit && (r.status === "active" || r.status === "on_notice") && (
                        <button
                          onClick={() => {
                            setInspectTarget(r);
                            setInspectForm({ damageRupees: "0", inspectionNote: "Room inspected" });
                          }}
                          className="px-2.5 py-1 text-xs border border-amber-200 text-amber-800 bg-amber-50 rounded-md hover:bg-amber-100"
                        >
                          Record Inspection
                        </button>
                      )}
                      {canSettle && (r.status === "active" || r.status === "on_notice") && (
                        <button
                          onClick={() => {
                            setSettleTarget(r);
                            loadSettlementPreview(r);
                          }}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-xs bg-slate-900 text-white rounded-md hover:bg-slate-800"
                        >
                          <LogOut className="w-3 h-3" /> Settle & Move Out
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-xs uppercase text-slate-500">
              <tr>
                <th className="text-left px-4 py-3">Lead</th>
                <th className="text-left px-4 py-3">Source</th>
                <th className="text-left px-4 py-3">Sharing</th>
                <th className="text-left px-4 py-3">Status</th>
                <th className="text-left px-4 py-3">Bed / Notes</th>
                {canEdit && <th className="text-right px-4 py-3">Actions</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {enquiries.map((eq) => (
                <tr key={eq._id}>
                  <td className="px-4 py-3">
                    <div className="font-semibold text-slate-900">{eq.name}</div>
                    <div className="text-xs text-slate-500">{eq.phone}</div>
                  </td>
                  <td className="px-4 py-3 text-xs capitalize">{eq.source.replace("_", " ")}</td>
                  <td className="px-4 py-3 text-xs">{eq.preferredSharing ? `${eq.preferredSharing}-Sharing` : "—"}</td>
                  <td className="px-4 py-3">
                    {canEdit ? (
                      <select
                        value={eq.status}
                        onChange={(e) => handleEnquiryStatus(eq._id, e.target.value)}
                        className="text-xs border border-slate-200 rounded-md px-2 py-1 capitalize bg-white"
                      >
                        {["new", "contacted", "waitlisted", "offered", "booked", "converted", "lost"].map((s) => (
                          <option key={s} value={s}>{s}</option>
                        ))}
                      </select>
                    ) : (
                      <span className={`px-2 py-0.5 rounded-full text-xs font-semibold capitalize ${
                        eq.status === "booked" ? "bg-emerald-50 text-emerald-700" : eq.status === "waitlisted" ? "bg-amber-50 text-amber-700" : "bg-indigo-50 text-indigo-700"
                      }`}>
                        {eq.status}
                      </span>
                    )}
                  </td>
                  <td className="px-4 py-3 text-xs text-slate-500">
                    {eq.reservedBedId?.label ? (
                      <div className="text-indigo-700 font-medium">
                        Held Bed {eq.reservedBedId.label}
                        {eq.holdExpiresAt ? ` (until ${formatDate(eq.holdExpiresAt)})` : ""}
                      </div>
                    ) : null}
                    <div>{eq.notes || (!eq.reservedBedId?.label ? "—" : "")}</div>
                  </td>
                  {canEdit && (
                    <td className="px-4 py-3 text-right space-x-1.5 whitespace-nowrap">
                      {["new", "contacted", "waitlisted"].includes(eq.status) && (
                        <>
                          <button
                            onClick={() => handleOfferBed(eq)}
                            className="px-2 py-1 text-xs border border-amber-200 bg-amber-50 text-amber-800 rounded-md hover:bg-amber-100"
                          >
                            Offer Bed
                          </button>
                          <button
                            onClick={() => {
                              setReserveTarget(eq);
                              setReserveForm({ bedId: vacantBeds[0]?._id || "", bookingAmountRupees: "2000", holdDays: "3" });
                            }}
                            className="px-2 py-1 text-xs border border-indigo-200 text-indigo-700 rounded-md hover:bg-indigo-50"
                          >
                            Reserve
                          </button>
                        </>
                      )}
                      {["booked", "offered"].includes(eq.status) && (
                        <button
                          onClick={() => handleReleaseReservation(eq)}
                          className="px-2 py-1 text-xs border border-rose-200 text-rose-700 rounded-md hover:bg-rose-50"
                        >
                          Release
                        </button>
                      )}
                      {eq.status !== "converted" && eq.status !== "lost" && (
                        <button
                          onClick={() => openConvertCheckIn(eq)}
                          className="px-2 py-1 text-xs bg-indigo-600 text-white rounded-md hover:bg-indigo-700"
                        >
                          Check-in
                        </button>
                      )}
                    </td>
                  )}
                </tr>
              ))}
              {enquiries.length === 0 && (
                <tr><td colSpan={canEdit ? 6 : 5} className="px-4 py-6 text-center text-xs text-slate-400">No enquiries yet.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      {/* Walk-in Enquiry Modal (RES-1) */}
      {showEnquiryModal && (
        <div className="fixed inset-0 bg-slate-900/40 z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl max-w-md w-full p-6 shadow-xl">
            <div className="flex justify-between items-center mb-4">
              <h3 className="font-bold text-slate-900">Add Walk-in Enquiry (RES-1)</h3>
              <button onClick={() => setShowEnquiryModal(false)}><X className="w-4 h-4" /></button>
            </div>
            <form onSubmit={handleCreateEnquiry} className="space-y-3">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-medium text-slate-700">Name *</label>
                  <input required className="w-full mt-1 px-3 py-2 border rounded-lg text-sm" value={enquiryForm.name} onChange={(e) => setEnquiryForm({ ...enquiryForm, name: e.target.value })} />
                </div>
                <div>
                  <label className="text-xs font-medium text-slate-700">Phone *</label>
                  <input required className="w-full mt-1 px-3 py-2 border rounded-lg text-sm" value={enquiryForm.phone} onChange={(e) => setEnquiryForm({ ...enquiryForm, phone: e.target.value })} />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-medium text-slate-700">Source</label>
                  <select className="w-full mt-1 px-3 py-2 border rounded-lg text-sm" value={enquiryForm.source} onChange={(e) => setEnquiryForm({ ...enquiryForm, source: e.target.value })}>
                    <option value="walk_in">Walk-in</option>
                    <option value="phone">Phone</option>
                    <option value="referral">Referral</option>
                    <option value="shareable_form">Shareable Form</option>
                  </select>
                </div>
                <div>
                  <label className="text-xs font-medium text-slate-700">Preferred Sharing</label>
                  <select className="w-full mt-1 px-3 py-2 border rounded-lg text-sm" value={enquiryForm.preferredSharing} onChange={(e) => setEnquiryForm({ ...enquiryForm, preferredSharing: e.target.value })}>
                    {[1, 2, 3, 4, 6].map((n) => <option key={n} value={n}>{n}-Sharing</option>)}
                  </select>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-medium text-slate-700">Email</label>
                  <input type="email" className="w-full mt-1 px-3 py-2 border rounded-lg text-sm" value={enquiryForm.email} onChange={(e) => setEnquiryForm({ ...enquiryForm, email: e.target.value })} />
                </div>
                <div>
                  <label className="text-xs font-medium text-slate-700">Budget (₹/month)</label>
                  <input type="number" min="0" className="w-full mt-1 px-3 py-2 border rounded-lg text-sm" value={enquiryForm.budgetRupees} onChange={(e) => setEnquiryForm({ ...enquiryForm, budgetRupees: e.target.value })} />
                </div>
              </div>
              <div>
                <label className="text-xs font-medium text-slate-700">Notes</label>
                <textarea rows={2} className="w-full mt-1 px-3 py-2 border rounded-lg text-sm" value={enquiryForm.notes} onChange={(e) => setEnquiryForm({ ...enquiryForm, notes: e.target.value })} />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setShowEnquiryModal(false)} className="px-4 py-2 text-xs border rounded-lg">Cancel</button>
                <button type="submit" className="px-4 py-2 text-xs bg-indigo-600 text-white rounded-lg font-semibold">Save Enquiry</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Reserve Bed Modal (RES-2) */}
      {reserveTarget && (
        <div className="fixed inset-0 bg-slate-900/40 z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl max-w-sm w-full p-6 shadow-xl">
            <div className="flex justify-between items-center mb-3">
              <h3 className="font-bold text-slate-900">Reserve Bed for {reserveTarget.name}</h3>
              <button onClick={() => setReserveTarget(null)}><X className="w-4 h-4" /></button>
            </div>
            <form onSubmit={handleReserveBed} className="space-y-3">
              <div>
                <label className="text-xs font-medium text-slate-700">Vacant Bed *</label>
                <select required className="w-full mt-1 px-3 py-2 border rounded-lg text-sm" value={reserveForm.bedId} onChange={(e) => setReserveForm({ ...reserveForm, bedId: e.target.value })}>
                  <option value="">Select vacant bed...</option>
                  {vacantBeds.map((vb) => (
                    <option key={vb._id} value={vb._id}>Room {vb.roomNumber} — Bed {vb.label}</option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-medium text-slate-700">Booking Amount (₹)</label>
                  <input type="number" min="0" className="w-full mt-1 px-3 py-2 border rounded-lg text-sm" value={reserveForm.bookingAmountRupees} onChange={(e) => setReserveForm({ ...reserveForm, bookingAmountRupees: e.target.value })} />
                </div>
                <div>
                  <label className="text-xs font-medium text-slate-700">Hold Days</label>
                  <input type="number" min="1" max="30" className="w-full mt-1 px-3 py-2 border rounded-lg text-sm" value={reserveForm.holdDays} onChange={(e) => setReserveForm({ ...reserveForm, holdDays: e.target.value })} />
                </div>
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setReserveTarget(null)} className="px-4 py-2 text-xs border rounded-lg">Cancel</button>
                <button type="submit" className="px-4 py-2 text-xs bg-indigo-600 text-white rounded-lg font-semibold">Reserve Bed</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Check-in Modal (RES-3 & RES-4) */}
      {showCheckIn && (
        <div className="fixed inset-0 bg-slate-900/40 z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl max-w-lg w-full p-6 shadow-xl max-h-[90vh] overflow-y-auto">
            <div className="flex justify-between items-center mb-4">
              <h3 className="font-bold text-slate-900">Onboard & Check-in Resident (RES-3 / RES-4)</h3>
              <button onClick={() => setShowCheckIn(false)}><X className="w-4 h-4" /></button>
            </div>
            <form onSubmit={handleCheckIn} className="space-y-3">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-medium text-slate-700">Full Name *</label>
                  <input required className="w-full mt-1 px-3 py-2 border rounded-lg text-sm" value={checkInForm.name} onChange={(e) => setCheckInForm({ ...checkInForm, name: e.target.value })} />
                </div>
                <div>
                  <label className="text-xs font-medium text-slate-700">Mobile *</label>
                  <input required className="w-full mt-1 px-3 py-2 border rounded-lg text-sm" value={checkInForm.phone} onChange={(e) => setCheckInForm({ ...checkInForm, phone: e.target.value })} />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-medium text-slate-700">Email</label>
                  <input type="email" className="w-full mt-1 px-3 py-2 border rounded-lg text-sm" value={checkInForm.email} onChange={(e) => setCheckInForm({ ...checkInForm, email: e.target.value })} />
                </div>
                <div>
                  <label className="text-xs font-medium text-slate-700">Gender</label>
                  <select className="w-full mt-1 px-3 py-2 border rounded-lg text-sm" value={checkInForm.gender} onChange={(e) => setCheckInForm({ ...checkInForm, gender: e.target.value as "male" | "female" | "other" })}>
                    <option value="male">Male</option>
                    <option value="female">Female</option>
                    <option value="other">Other</option>
                  </select>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-medium text-slate-700">Date of Birth *</label>
                  <input type="date" required className="w-full mt-1 px-3 py-2 border rounded-lg text-sm" value={checkInForm.dob} onChange={(e) => setCheckInForm({ ...checkInForm, dob: e.target.value })} />
                </div>
                <div>
                  <label className="text-xs font-medium text-slate-700">Joining Date</label>
                  <input type="date" className="w-full mt-1 px-3 py-2 border rounded-lg text-sm" value={checkInForm.joinedAt} onChange={(e) => setCheckInForm({ ...checkInForm, joinedAt: e.target.value })} />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-medium text-slate-700">Bed *</label>
                  <select required className="w-full mt-1 px-3 py-2 border rounded-lg text-sm" value={checkInForm.bedId} onChange={(e) => setCheckInForm({ ...checkInForm, bedId: e.target.value })}>
                    <option value="">Select bed...</option>
                    {checkInForm.bedId && !vacantBeds.some((b) => b._id === checkInForm.bedId) && (
                      <option value={checkInForm.bedId}>Reserved Bed (from enquiry)</option>
                    )}
                    {vacantBeds.map((vb) => (
                      <option key={vb._id} value={vb._id}>Room {vb.roomNumber} — Bed {vb.label}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="text-xs font-medium text-slate-700">Deposit Override (₹)</label>
                  <input type="number" min="0" placeholder="Default room deposit" className="w-full mt-1 px-3 py-2 border rounded-lg text-sm" value={checkInForm.depositRupees} onChange={(e) => setCheckInForm({ ...checkInForm, depositRupees: e.target.value })} />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-medium text-slate-700">Occupation</label>
                  <input placeholder="Student / Working" className="w-full mt-1 px-3 py-2 border rounded-lg text-sm" value={checkInForm.occupation} onChange={(e) => setCheckInForm({ ...checkInForm, occupation: e.target.value })} />
                </div>
                <div>
                  <label className="text-xs font-medium text-slate-700">College / Company</label>
                  <input className="w-full mt-1 px-3 py-2 border rounded-lg text-sm" value={checkInForm.organization} onChange={(e) => setCheckInForm({ ...checkInForm, organization: e.target.value })} />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-medium text-slate-700">Guardian Name *</label>
                  <input required className="w-full mt-1 px-3 py-2 border rounded-lg text-sm" value={checkInForm.guardianName} onChange={(e) => setCheckInForm({ ...checkInForm, guardianName: e.target.value })} />
                </div>
                <div>
                  <label className="text-xs font-medium text-slate-700">Guardian Phone *</label>
                  <input required className="w-full mt-1 px-3 py-2 border rounded-lg text-sm" value={checkInForm.guardianPhone} onChange={(e) => setCheckInForm({ ...checkInForm, guardianPhone: e.target.value })} />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-medium text-slate-700">Emergency Contact Name</label>
                  <input placeholder="Defaults to guardian" className="w-full mt-1 px-3 py-2 border rounded-lg text-sm" value={checkInForm.emergencyName} onChange={(e) => setCheckInForm({ ...checkInForm, emergencyName: e.target.value })} />
                </div>
                <div>
                  <label className="text-xs font-medium text-slate-700">Emergency Contact Phone</label>
                  <input placeholder="Defaults to guardian" className="w-full mt-1 px-3 py-2 border rounded-lg text-sm" value={checkInForm.emergencyPhone} onChange={(e) => setCheckInForm({ ...checkInForm, emergencyPhone: e.target.value })} />
                </div>
              </div>
              <label className="flex items-center gap-2 text-xs text-slate-700">
                <input type="checkbox" checked={checkInForm.foodIncluded} onChange={(e) => setCheckInForm({ ...checkInForm, foodIncluded: e.target.checked })} />
                Include mess / food plan
              </label>
              <label className="flex items-center gap-2 text-xs text-slate-700">
                <input type="checkbox" checked={checkInForm.guardianConsentRecorded} onChange={(e) => setCheckInForm({ ...checkInForm, guardianConsentRecorded: e.target.checked })} />
                Guardian consent recorded (mandatory if resident is under 18 — RES-4)
              </label>
              <label className="flex items-center gap-2 text-xs text-slate-700">
                <input type="checkbox" checked={checkInForm.privacyNoticeAccepted} onChange={(e) => setCheckInForm({ ...checkInForm, privacyNoticeAccepted: e.target.checked })} />
                Itemised privacy notice accepted by resident (separate from terms)
              </label>
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setShowCheckIn(false)} className="px-4 py-2 text-sm border rounded-lg">Cancel</button>
                <button type="submit" className="px-4 py-2 text-sm bg-indigo-600 text-white rounded-lg font-medium">Complete Check-in</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Bulk Resident CSV Import Modal (RES-6) */}
      {showImport && (
        <div className="fixed inset-0 bg-slate-900/40 z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl max-w-2xl w-full p-6 shadow-xl max-h-[90vh] overflow-y-auto space-y-4">
            <div className="flex justify-between items-center">
              <h3 className="font-bold text-slate-900">Import Residents CSV (RES-6)</h3>
              <button onClick={() => setShowImport(false)}><X className="w-4 h-4" /></button>
            </div>
            <p className="text-xs text-slate-500">
              Upload a CSV file or paste rows below. Matching <code>roomNumber</code> and <code>bedLabel</code> automatically allots the bed, creates a deposit record, and adds any opening balance invoice.
            </p>
            <input
              type="file"
              accept=".csv,text/csv"
              className="block w-full text-xs text-slate-600"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (!file) return;
                const reader = new FileReader();
                reader.onload = () => setCsvText(String(reader.result || ""));
                reader.readAsText(file);
              }}
            />
            <textarea
              rows={6}
              className="w-full px-3 py-2 border rounded-lg text-xs font-mono"
              value={csvText}
              onChange={(e) => setCsvText(e.target.value)}
            />
            {importResult && (
              <div className="rounded-lg border border-slate-200 p-3 space-y-2 max-h-48 overflow-y-auto">
                <div className="text-xs font-semibold text-slate-800">
                  Imported {importResult.imported} of {importResult.total} ({importResult.failed} error(s))
                </div>
                {importResult.results.map((r) => (
                  <div
                    key={r.row}
                    className={`text-xs px-2 py-1 rounded ${r.status === "imported" ? "bg-emerald-50 text-emerald-700" : "bg-rose-50 text-rose-700"}`}
                  >
                    Row {r.row}: {r.message}
                  </div>
                ))}
              </div>
            )}
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setShowImport(false)} className="px-4 py-2 text-xs border rounded-lg">Close</button>
              <button
                type="button"
                disabled={importing}
                onClick={handleImportResidents}
                className="px-4 py-2 text-xs bg-indigo-600 text-white rounded-lg font-semibold disabled:opacity-50"
              >
                {importing ? "Importing..." : "Run Import"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Allotment / Bed Transfer History Modal (BED-4) */}
      {historyTarget && (
        <div className="fixed inset-0 bg-slate-900/40 z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl max-w-lg w-full p-6 shadow-xl max-h-[85vh] overflow-y-auto">
            <div className="flex justify-between items-center mb-3">
              <h3 className="font-bold text-slate-900">Bed Allotment History — {historyTarget.name}</h3>
              <button onClick={() => setHistoryTarget(null)}><X className="w-4 h-4" /></button>
            </div>
            {historyLoading ? (
              <div className="text-xs text-slate-500 py-4">Loading history...</div>
            ) : historyRows.length === 0 ? (
              <div className="text-xs text-slate-400 py-4">No bed allotment records found.</div>
            ) : (
              <div className="space-y-2">
                {historyRows.map((h) => (
                  <div key={h._id} className="p-3 rounded-lg border border-slate-200 bg-slate-50 flex items-center justify-between gap-2 text-xs">
                    <div>
                      <div className="font-semibold text-slate-900">
                        Room {h.roomId?.number || "—"} · Bed {h.bedId?.label || "—"}
                      </div>
                      <div className="text-slate-500">
                        {formatDate(h.from)} → {h.to ? formatDate(h.to) : "Present"} · Rent {formatINR(h.rentPaise)}/mo
                      </div>
                    </div>
                    <span className={`px-2 py-0.5 rounded-full font-semibold capitalize ${h.status === "active" ? "bg-emerald-100 text-emerald-700" : "bg-slate-200 text-slate-700"}`}>
                      {h.status}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Record Inspection Modal (RES-5 Step 2 — Warden / Owner) */}
      {inspectTarget && (
        <div className="fixed inset-0 bg-slate-900/40 z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl max-w-sm w-full p-6 shadow-xl">
            <div className="flex justify-between items-center mb-3">
              <h3 className="font-bold text-slate-900">Record Room Inspection</h3>
              <button onClick={() => setInspectTarget(null)}><X className="w-4 h-4" /></button>
            </div>
            <p className="text-xs text-slate-500 mb-3">
              Step 2 of Move-Out for <strong>{inspectTarget.name}</strong>. Financial settlement & refund are handled by the Accountant or Owner.
            </p>
            <form onSubmit={handleRecordInspection} className="space-y-3">
              <div>
                <label className="text-xs font-medium text-slate-700">Estimated Damage (₹)</label>
                <input
                  type="number"
                  min="0"
                  className="w-full mt-1 px-3 py-2 border rounded-lg text-sm"
                  value={inspectForm.damageRupees}
                  onChange={(e) => setInspectForm({ ...inspectForm, damageRupees: e.target.value })}
                />
              </div>
              <div>
                <label className="text-xs font-medium text-slate-700">Inspection Note</label>
                <textarea
                  rows={3}
                  required
                  className="w-full mt-1 px-3 py-2 border rounded-lg text-sm"
                  value={inspectForm.inspectionNote}
                  onChange={(e) => setInspectForm({ ...inspectForm, inspectionNote: e.target.value })}
                />
              </div>
              <div className="flex justify-end gap-2 pt-1">
                <button type="button" onClick={() => setInspectTarget(null)} className="px-4 py-2 text-xs border rounded-lg">Cancel</button>
                <button type="submit" className="px-4 py-2 text-xs bg-amber-600 text-white rounded-lg font-semibold">Save Inspection</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Move-out Settlement Modal (RES-5 + Page 6 formula — Accountant / Owner) */}
      {settleTarget && (
        <div className="fixed inset-0 bg-slate-900/40 z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl max-w-md w-full p-6 shadow-xl">
            <div className="flex justify-between items-center mb-3">
              <h3 className="font-bold text-slate-900 flex items-center gap-2">
                <Calculator className="w-4 h-4 text-indigo-600" /> Move-out Settlement
              </h3>
              <button onClick={() => { setSettleTarget(null); setPreview(null); }}><X className="w-4 h-4" /></button>
            </div>
            <p className="text-xs text-slate-500 mb-3">Settling <strong>{settleTarget.name}</strong> (Deposit held: {formatINR(settleTarget.depositHeldPaise)})</p>
            <form onSubmit={handleMoveOut} className="space-y-3">
              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label className="text-[11px] font-medium text-slate-600">Notice Days</label>
                  <input type="number" className="w-full mt-1 px-2 py-1.5 border rounded text-sm" value={settleForm.noticeGivenDays} onChange={(e) => { const f = { ...settleForm, noticeGivenDays: e.target.value }; setSettleForm(f); loadSettlementPreview(settleTarget, f); }} />
                </div>
                <div>
                  <label className="text-[11px] font-medium text-slate-600">Electricity (₹)</label>
                  <input type="number" className="w-full mt-1 px-2 py-1.5 border rounded text-sm" value={settleForm.electricityRupees} onChange={(e) => { const f = { ...settleForm, electricityRupees: e.target.value }; setSettleForm(f); loadSettlementPreview(settleTarget, f); }} />
                </div>
                <div>
                  <label className="text-[11px] font-medium text-slate-600">Damage (₹)</label>
                  <input type="number" className="w-full mt-1 px-2 py-1.5 border rounded text-sm" value={settleForm.damageRupees} onChange={(e) => { const f = { ...settleForm, damageRupees: e.target.value }; setSettleForm(f); loadSettlementPreview(settleTarget, f); }} />
                </div>
              </div>
              {preview && (
                <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 text-xs space-y-1.5">
                  <div className="flex justify-between"><span>Deposit held</span><span className="font-semibold">{formatINR(preview.depositHeldPaise)}</span></div>
                  <div className="flex justify-between text-rose-600"><span>Unpaid invoices</span><span>- {formatINR(preview.unpaidInvoicesPaise)}</span></div>
                  <div className="flex justify-between text-rose-600"><span>Unpaid electricity</span><span>- {formatINR(preview.unpaidElectricityPaise)}</span></div>
                  <div className="flex justify-between text-rose-600"><span>Inspection damage</span><span>- {formatINR(preview.damagePaise)}</span></div>
                  <div className="flex justify-between text-rose-600"><span>Notice shortfall ({preview.noticeShortfallDays} days)</span><span>- {formatINR(preview.noticeShortfallPaise)}</span></div>
                  <div className="border-t pt-1.5 flex justify-between font-bold text-sm text-emerald-700">
                    <span>Refund to resident</span>
                    <span>{formatINR(preview.refundPaise)}</span>
                  </div>
                </div>
              )}
              <input placeholder="Inspection note..." className="w-full px-3 py-2 border rounded-lg text-sm" value={settleForm.inspectionNote} onChange={(e) => setSettleForm({ ...settleForm, inspectionNote: e.target.value })} />
              <div className="flex justify-end gap-2 pt-1">
                <button type="button" onClick={() => setSettleTarget(null)} className="px-4 py-2 text-xs border rounded-lg">Cancel</button>
                <button type="submit" className="px-4 py-2 text-xs bg-slate-900 text-white rounded-lg font-semibold">Finalize & Release Bed</button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
