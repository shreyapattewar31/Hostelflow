"use client";

import { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import { Building2, CheckCircle2 } from "lucide-react";
import { API_BASE } from "@/lib/api";

export default function PublicEnquiryPage() {
  const params = useParams();
  const hostelId = params.hostelId as string;
  const [hostel, setHostel] = useState<{ name: string; address: string; city: string; type: string } | null>(null);
  const [vacantBeds, setVacantBeds] = useState<number>(0);
  const [loading, setLoading] = useState(true);
  const [submitted, setSubmitted] = useState<{ message: string; status: string } | null>(null);
  const [error, setError] = useState("");
  const [form, setForm] = useState({
    name: "",
    phone: "",
    email: "",
    preferredSharing: "2",
    budgetRupees: "",
    notes: "",
  });

  useEffect(() => {
    fetch(`${API_BASE}/public/hostels/${hostelId}`)
      .then((r) => r.json())
      .then((d) => {
        if (d.hostel) {
          setHostel(d.hostel);
          setVacantBeds(d.vacantBeds || 0);
        } else {
          setError(d.error || "Hostel not found");
        }
      })
      .catch(() => setError("Could not load hostel details"))
      .finally(() => setLoading(false));
  }, [hostelId]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    try {
      const res = await fetch(`${API_BASE}/public/enquiries/${hostelId}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: form.name,
          phone: form.phone,
          email: form.email,
          preferredSharing: Number(form.preferredSharing),
          budgetRupees: form.budgetRupees ? Number(form.budgetRupees) : undefined,
          notes: form.notes,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Submission failed");
      setSubmitted({ message: data.message, status: data.status });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to submit enquiry");
    }
  };

  if (loading) return <div className="min-h-screen flex items-center justify-center text-slate-500">Loading enquiry form...</div>;

  return (
    <div className="min-h-screen bg-gradient-to-br from-indigo-50 via-white to-slate-100 py-12 px-4">
      <div className="max-w-lg mx-auto bg-white rounded-2xl shadow-lg border border-slate-200 overflow-hidden">
        <div className="bg-indigo-600 px-6 py-5 text-white">
          <div className="flex items-center gap-2 text-indigo-100 text-xs font-medium uppercase tracking-wider mb-1">
            <Building2 className="w-4 h-4" /> Hostel Enquiry Form
          </div>
          <h1 className="text-xl font-bold">{hostel?.name || "Hostel"}</h1>
          {hostel && (
            <p className="text-indigo-100 text-sm mt-1">
              {hostel.address}, {hostel.city} · {hostel.type.toUpperCase()} ·{" "}
              <span className="font-semibold text-white">
                {vacantBeds > 0 ? `${vacantBeds} bed(s) available` : "Currently full (Join Waitlist)"}
              </span>
            </p>
          )}
        </div>

        <div className="p-6">
          {submitted ? (
            <div className="text-center py-8">
              <CheckCircle2 className="w-12 h-12 text-emerald-500 mx-auto mb-3" />
              <h2 className="text-lg font-bold text-slate-900">Enquiry Submitted!</h2>
              <p className="text-slate-600 mt-2 text-sm">{submitted.message}</p>
              <span className="inline-block mt-4 px-3 py-1 rounded-full text-xs font-semibold bg-indigo-50 text-indigo-700">
                Status: {submitted.status.toUpperCase()}
              </span>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-4">
              {error && <div className="p-3 bg-red-50 text-red-700 text-sm rounded-lg border border-red-200">{error}</div>}
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1">Full Name *</label>
                <input required className="w-full px-3 py-2 border rounded-lg text-sm" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-1">Mobile Number *</label>
                  <input required className="w-full px-3 py-2 border rounded-lg text-sm" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} />
                </div>
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-1">Email</label>
                  <input type="email" className="w-full px-3 py-2 border rounded-lg text-sm" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-1">Preferred Sharing</label>
                  <select className="w-full px-3 py-2 border rounded-lg text-sm" value={form.preferredSharing} onChange={(e) => setForm({ ...form, preferredSharing: e.target.value })}>
                    <option value="1">Single</option>
                    <option value="2">2-Sharing</option>
                    <option value="3">3-Sharing</option>
                    <option value="4">4-Sharing</option>
                  </select>
                </div>
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-1">Monthly Budget (₹)</label>
                  <input type="number" className="w-full px-3 py-2 border rounded-lg text-sm" value={form.budgetRupees} onChange={(e) => setForm({ ...form, budgetRupees: e.target.value })} />
                </div>
              </div>
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1">Message / Move-in Date</label>
                <textarea rows={3} className="w-full px-3 py-2 border rounded-lg text-sm" value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
              </div>
              <button type="submit" className="w-full py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg font-medium text-sm transition">
                {vacantBeds > 0 ? "Submit Enquiry" : "Join Waiting List"}
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
