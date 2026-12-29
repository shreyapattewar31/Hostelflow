"use client";

import { useEffect, useState } from "react";
import { Bell, Download, Edit2, Plus, Printer, Utensils, X, Copy, Calendar } from "lucide-react";
import { apiFetch, exportToCsv, formatDateTime } from "@/lib/api";

interface MenuDay {
  day: string;
  breakfast: string;
  lunch: string;
  dinner: string;
}

interface WeeklyMenuData {
  _id: string;
  weekStart: string;
  days: MenuDay[];
  createdAt?: string;
}

interface MealOptOutData {
  _id: string;
  date: string;
  meal: "breakfast" | "lunch" | "dinner";
  residentId?: { _id: string; name: string };
}

export function CommunityView({
  hostelId,
  canEdit,
  canViewFinanceReports = true,
}: {
  hostelId: string;
  canEdit: boolean;
  canViewFinanceReports?: boolean;
}) {
  const [subTab, setSubTab] = useState<"notices" | "menu" | "reports">("notices");
  const [notices, setNotices] = useState<Array<{ _id: string; title: string; body: string; audienceType: string; audienceValue?: string; readBy: Array<unknown>; createdAt: string }>>([]);
  const [currentMenu, setCurrentMenu] = useState<WeeklyMenuData | null>(null);
  const [optOuts, setOptOuts] = useState<MealOptOutData[]>([]);
  const [showMenuForm, setShowMenuForm] = useState(false);
  const [editingMenu, setEditingMenu] = useState<WeeklyMenuData | null>(null);
  const [noticeForm, setNoticeForm] = useState({ title: "", body: "", audienceType: "hostel", audienceValue: "" });
  const [menuWeekStart, setMenuWeekStart] = useState(() => getMonday(new Date()).toISOString().split("T")[0]);
  const [menuDays, setMenuDays] = useState<MenuDay[]>(getDefaultWeek());
  const [msg, setMsg] = useState("");

  function getMonday(d: Date): Date {
    d = new Date(d);
    const day = d.getDay();
    const diff = d.getDate() - day + (day === 0 ? -6 : 1);
    return new Date(d.setDate(diff));
  }

  function getDefaultWeek(): MenuDay[] {
    const days = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
    return days.map((day) => ({ day, breakfast: "", lunch: "", dinner: "" }));
  }

  const load = () => {
    const q = hostelId ? `?hostelId=${hostelId}` : "";
    apiFetch<{ notices: typeof notices }>(`/notices${q}`).then((d) => setNotices(d.notices || [])).catch(() => {});
    apiFetch<{ menu: WeeklyMenuData | null; optOuts: MealOptOutData[] }>(`/menu${q}`)
      .then((d) => {
        setCurrentMenu(d.menu || null);
        setOptOuts(d.optOuts || []);
      })
      .catch(() => {});
  };

  useEffect(() => {
    setMsg("");
    load();
  }, [hostelId]);

  useEffect(() => {
    setMsg("");
  }, [subTab]);

  const postNotice = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!hostelId) return setMsg("Select a hostel first.");
    try {
      await apiFetch("/notices", { method: "POST", body: JSON.stringify({ hostelId, ...noticeForm }) });
      setNoticeForm({ title: "", body: "", audienceType: "hostel", audienceValue: "" });
      setMsg("Notice published!");
      load();
    } catch (err) {
      setMsg(err instanceof Error ? err.message : "Failed to post notice");
    }
  };

  const saveMenu = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!hostelId) return setMsg("Select a hostel first.");
    if (!menuWeekStart) return setMsg("Select a week start date.");
    try {
      await apiFetch("/menu", {
        method: "POST",
        body: JSON.stringify({
          hostelId,
          weekStart: menuWeekStart,
          days: menuDays,
        }),
      });
      setShowMenuForm(false);
      setEditingMenu(null);
      setMenuWeekStart(getMonday(new Date()).toISOString().split("T")[0]);
      setMenuDays(getDefaultWeek());
      setMsg("Menu saved successfully!");
      load();
    } catch (err) {
      setMsg(err instanceof Error ? err.message : "Failed to save menu");
    }
  };

  const handleEditMenu = (menu: WeeklyMenuData) => {
    setEditingMenu(menu);
    setMenuWeekStart(menu.weekStart);
    setMenuDays(menu.days);
    setShowMenuForm(true);
  };

  const handleCopyMenu = (menu: WeeklyMenuData) => {
    const currentDate = new Date(menu.weekStart);
    const nextMonday = new Date(currentDate);
    nextMonday.setDate(nextMonday.getDate() + 7);
    setMenuWeekStart(nextMonday.toISOString().split("T")[0]);
    setMenuDays(menu.days);
    setShowMenuForm(true);
    setMsg("Copied previous menu. Update dates and save.");
  };

  const exportResidentsCsv = async () => {
    const q = hostelId ? `?hostelId=${hostelId}` : "";
    const d = await apiFetch<{ residents: Array<{ name: string; phone: string; status: string; depositHeldPaise: number; openDuesPaise: number }> }>(`/residents${q}`);
    if (canViewFinanceReports) {
      exportToCsv(
        "hostel-residents-report.csv",
        ["Name", "Phone", "Status", "Deposit Held (INR)", "Open Dues (INR)"],
        d.residents.map((r) => [r.name, r.phone, r.status, r.depositHeldPaise / 100, r.openDuesPaise / 100])
      );
    } else {
      exportToCsv(
        "hostel-residents-operational-report.csv",
        ["Name", "Phone", "Status"],
        d.residents.map((r) => [r.name, r.phone, r.status])
      );
    }
  };

  const exportInvoicesCsv = async () => {
    const q = hostelId ? `?hostelId=${hostelId}` : "";
    const d = await apiFetch<{ invoices: Array<{ invoiceNumber: string; period: string; totalPaise: number; paidPaise: number; status: string; residentId?: { name: string } }> }>(`/invoices${q}`);
    exportToCsv(
      "hostel-invoices-report.csv",
      ["Invoice #", "Resident", "Period", "Total (INR)", "Paid (INR)", "Status"],
      d.invoices.map((i) => [i.invoiceNumber, i.residentId?.name || "", i.period, i.totalPaise / 100, i.paidPaise / 100, i.status])
    );
  };

  return (
    <div className="space-y-5">
      <div className="flex gap-1 bg-white p-1 rounded-lg border border-slate-200 w-fit">
        {(["notices", "menu", "reports"] as const).map((t) => (
          <button
            key={t}
            onClick={() => setSubTab(t)}
            className={`px-3.5 py-1.5 text-xs font-semibold rounded-md capitalize ${subTab === t ? "bg-indigo-600 text-white" : "text-slate-600"}`}
          >
            {t}
          </button>
        ))}
      </div>

      {msg && (
        <div className="p-3 bg-indigo-50 text-indigo-800 border border-indigo-200 rounded-lg text-sm flex justify-between items-center">
          <span>{msg}</span>
          <button onClick={() => setMsg("")}><X className="w-4 h-4" /></button>
        </div>
      )}

      {subTab === "notices" && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
          {canEdit && (
            <form onSubmit={postNotice} className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm space-y-3 h-fit">
              <h3 className="font-bold text-sm flex items-center gap-2"><Bell className="w-4 h-4 text-amber-500" /> Post Notice (COM-1)</h3>
              <input required placeholder="Title" className="w-full px-3 py-2 border rounded-lg text-sm" value={noticeForm.title} onChange={(e) => setNoticeForm({ ...noticeForm, title: e.target.value })} />
              <textarea required rows={3} placeholder="Message..." className="w-full px-3 py-2 border rounded-lg text-sm" value={noticeForm.body} onChange={(e) => setNoticeForm({ ...noticeForm, body: e.target.value })} />
              <div className="grid grid-cols-2 gap-2">
                <select className="px-2 py-2 border rounded-lg text-xs" value={noticeForm.audienceType} onChange={(e) => setNoticeForm({ ...noticeForm, audienceType: e.target.value })}>
                  <option value="hostel">Entire Hostel</option>
                  <option value="floor">Specific Floor</option>
                  <option value="room">Specific Room</option>
                </select>
                {noticeForm.audienceType !== "hostel" && (
                  <input placeholder="e.g. 1 or 101" className="px-2 py-2 border rounded-lg text-xs" value={noticeForm.audienceValue} onChange={(e) => setNoticeForm({ ...noticeForm, audienceValue: e.target.value })} />
                )}
              </div>
              <button type="submit" className="w-full py-2 bg-indigo-600 text-white text-xs font-semibold rounded-lg">Publish Notice</button>
            </form>
          )}
          <div className="space-y-3 lg:col-span-2">
            {notices.map((n) => (
              <div key={n._id} className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm">
                <div className="flex justify-between items-start gap-2">
                  <div className="font-bold text-slate-900">{n.title}</div>
                  <span className="text-[10px] font-semibold uppercase px-2 py-0.5 bg-slate-100 rounded-full text-slate-600">
                    {n.audienceType} {n.audienceValue || ""}
                  </span>
                </div>
                <p className="text-sm text-slate-600 mt-1">{n.body}</p>
                <div className="text-xs text-slate-400 mt-2">
                  {formatDateTime(n.createdAt)} · Read by {n.readBy?.length || 0} resident(s)
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {subTab === "menu" && (
        <div className="space-y-5">
          {canEdit && (
            <div className="flex gap-2">
              <button
                onClick={() => {
                  setEditingMenu(null);
                  setMenuWeekStart(getMonday(new Date()).toISOString().split("T")[0]);
                  setMenuDays(getDefaultWeek());
                  setShowMenuForm(true);
                }}
                className="inline-flex items-center gap-1.5 px-4 py-2 bg-indigo-600 text-white text-xs font-semibold rounded-lg"
              >
                <Plus className="w-4 h-4" /> Create Menu
              </button>
              {currentMenu && (
                <>
                  <button
                    onClick={() => handleEditMenu(currentMenu)}
                    className="inline-flex items-center gap-1.5 px-4 py-2 border border-indigo-300 text-indigo-700 text-xs font-semibold rounded-lg"
                  >
                    <Edit2 className="w-4 h-4" /> Edit Current
                  </button>
                  <button
                    onClick={() => handleCopyMenu(currentMenu)}
                    className="inline-flex items-center gap-1.5 px-4 py-2 border border-slate-300 text-slate-700 text-xs font-semibold rounded-lg"
                  >
                    <Copy className="w-4 h-4" /> Copy to Next Week
                  </button>
                </>
              )}
            </div>
          )}

          {currentMenu ? (
            <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-x-auto">
              <div className="px-5 py-4 border-b border-slate-100 flex items-center gap-2 font-bold text-sm">
                <Utensils className="w-4 h-4 text-indigo-600" /> Weekly Menu (Week of {currentMenu.weekStart}) — COM-2
              </div>
              <table className="w-full text-sm">
                <thead className="bg-slate-50 text-xs uppercase text-slate-500">
                  <tr>
                    <th className="text-left px-4 py-3">Day</th>
                    <th className="text-left px-4 py-3">Breakfast</th>
                    <th className="text-left px-4 py-3">Lunch</th>
                    <th className="text-left px-4 py-3">Dinner</th>
                    {canEdit && <th className="text-right px-4 py-3">Opt-Out Count</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {currentMenu.days.map((d) => {
                    const dateStr = new Date(currentMenu.weekStart);
                    const dayNames = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
                    const dayIdx = dayNames.indexOf(d.day);
                    if (dayIdx >= 0) dateStr.setDate(dateStr.getDate() + dayIdx);

                    const optOutCounts = {
                      breakfast: optOuts.filter((o) => o.date === dateStr.toISOString().split("T")[0] && o.meal === "breakfast").length,
                      lunch: optOuts.filter((o) => o.date === dateStr.toISOString().split("T")[0] && o.meal === "lunch").length,
                      dinner: optOuts.filter((o) => o.date === dateStr.toISOString().split("T")[0] && o.meal === "dinner").length,
                    };

                    return (
                      <tr key={d.day}>
                        <td className="px-4 py-3 font-bold text-indigo-700">{d.day}</td>
                        <td className="px-4 py-3 text-xs">{d.breakfast || "—"}</td>
                        <td className="px-4 py-3 text-xs">{d.lunch || "—"}</td>
                        <td className="px-4 py-3 text-xs">{d.dinner || "—"}</td>
                        {canEdit && (
                          <td className="px-4 py-3 text-right text-xs text-slate-500">
                            B:{optOutCounts.breakfast} L:{optOutCounts.lunch} D:{optOutCounts.dinner}
                          </td>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="bg-white rounded-xl border border-slate-200 p-10 text-center">
              <Utensils className="w-12 h-12 text-slate-300 mx-auto mb-3" />
              <p className="text-slate-600 font-medium">No menu available for this week</p>
              <p className="text-xs text-slate-500 mt-1">
                {canEdit ? "Click 'Create Menu' to add meals for the week." : "Check back when management publishes the menu."}
              </p>
            </div>
          )}
        </div>
      )}

      {subTab === "reports" && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm">
            <h3 className="font-bold text-slate-900">
              {canViewFinanceReports ? "Resident & Deposit Report (REP-2)" : "Resident Occupancy Report"}
            </h3>
            <p className="text-xs text-slate-500 mt-1 mb-4">
              {canViewFinanceReports
                ? "Exports active/on-notice residents, deposits held, and pending dues to Excel-compatible CSV."
                : "Exports active/on-notice residents and status for your assigned hostel(s). Financial columns are restricted to Owner/Accountant."}
            </p>
            <button onClick={exportResidentsCsv} className="inline-flex items-center gap-1.5 px-4 py-2 bg-indigo-600 text-white text-xs font-semibold rounded-lg">
              <Download className="w-3.5 h-3.5" /> Export CSV (Excel)
            </button>
          </div>
          {canViewFinanceReports && (
            <div className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm">
              <h3 className="font-bold text-slate-900">Billing & Collection Report (REP-2)</h3>
              <p className="text-xs text-slate-500 mt-1 mb-4">Exports monthly invoices, collected amounts, and payment status for the selected hostel.</p>
              <div className="flex gap-2">
                <button onClick={exportInvoicesCsv} className="inline-flex items-center gap-1.5 px-4 py-2 bg-emerald-600 text-white text-xs font-semibold rounded-lg">
                  <Download className="w-3.5 h-3.5" /> Export CSV
                </button>
                <button onClick={() => window.print()} className="inline-flex items-center gap-1.5 px-4 py-2 border border-slate-300 text-xs font-semibold rounded-lg">
                  <Printer className="w-3.5 h-3.5" /> Print / PDF
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Menu Form Modal (COM-2) */}
      {showMenuForm && (
        <div className="fixed inset-0 bg-slate-900/40 z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl max-w-2xl w-full max-h-[90vh] overflow-y-auto p-6 shadow-xl">
            <div className="flex justify-between items-center mb-4 sticky top-0 bg-white pb-3 border-b">
              <h3 className="font-bold text-slate-900">
                {editingMenu ? `Edit Menu (Week of ${editingMenu.weekStart})` : "Create Weekly Menu"} — COM-2
              </h3>
              <button onClick={() => setShowMenuForm(false)} className="text-slate-400 hover:text-slate-600">
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={saveMenu} className="space-y-4">
              <div>
                <label className="text-xs font-medium text-slate-700 flex items-center gap-1">
                  <Calendar className="w-3.5 h-3.5" /> Week Starting (Monday)
                </label>
                <input
                  type="date"
                  required
                  className="w-full mt-1 px-3 py-2 border rounded-lg text-sm"
                  value={menuWeekStart}
                  onChange={(e) => setMenuWeekStart(e.target.value)}
                />
              </div>

              <div className="space-y-3">
                <h4 className="text-xs font-semibold text-slate-700">Daily Meals</h4>
                {menuDays.map((day, idx) => (
                  <div key={day.day} className="border rounded-lg p-3 space-y-2 bg-slate-50">
                    <div className="font-semibold text-sm text-slate-900">{day.day}</div>
                    <div className="grid grid-cols-3 gap-2">
                      <div>
                        <label className="text-xs text-slate-600">Breakfast</label>
                        <input
                          type="text"
                          placeholder="e.g. Idli, Dosa, Tea"
                          className="w-full mt-0.5 px-2 py-1.5 border rounded text-xs"
                          value={day.breakfast}
                          onChange={(e) => {
                            const updated = [...menuDays];
                            updated[idx].breakfast = e.target.value;
                            setMenuDays(updated);
                          }}
                        />
                      </div>
                      <div>
                        <label className="text-xs text-slate-600">Lunch</label>
                        <input
                          type="text"
                          placeholder="e.g. Rice, Dal, Vegetable"
                          className="w-full mt-0.5 px-2 py-1.5 border rounded text-xs"
                          value={day.lunch}
                          onChange={(e) => {
                            const updated = [...menuDays];
                            updated[idx].lunch = e.target.value;
                            setMenuDays(updated);
                          }}
                        />
                      </div>
                      <div>
                        <label className="text-xs text-slate-600">Dinner</label>
                        <input
                          type="text"
                          placeholder="e.g. Roti, Curry, Salad"
                          className="w-full mt-0.5 px-2 py-1.5 border rounded text-xs"
                          value={day.dinner}
                          onChange={(e) => {
                            const updated = [...menuDays];
                            updated[idx].dinner = e.target.value;
                            setMenuDays(updated);
                          }}
                        />
                      </div>
                    </div>
                  </div>
                ))}
              </div>

              <div className="flex justify-end gap-2 pt-4 border-t">
                <button
                  type="button"
                  onClick={() => setShowMenuForm(false)}
                  className="px-4 py-2 text-sm border rounded-lg text-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 text-sm bg-indigo-600 text-white rounded-lg font-medium"
                >
                  {editingMenu ? "Update Menu" : "Create Menu"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
