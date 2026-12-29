export const API_BASE =
  process.env.NEXT_PUBLIC_API_URL || "/api";

export interface AuthUser {
  id: string;
  name: string;
  phone: string;
  email?: string;
  role: "super_admin" | "owner" | "warden" | "accountant" | "guard" | "resident";
  orgId?: string;
  hostelIds: string[];
  residentId?: string;
}

export interface OrganisationInfo {
  _id: string;
  name: string;
  slug: string;
  subscriptionStatus: "trial" | "active" | "past_due" | "read_only" | "suspended" | "cancelled";
  renewsAt: string;
  smsCredits: number;
  whatsappCredits: number;
  suspendedReason?: string;
  planId?: {
    _id: string;
    name: string;
    code: string;
    bedLimit: number;
    hostelLimit: number;
    priceMonthlyPaise: number;
    features: string[];
  };
}

export function getToken(): string | null {
  if (typeof window === "undefined") return null;
  return localStorage.getItem("hms_token");
}

export function saveSession(token: string, user: AuthUser, org: OrganisationInfo | null) {
  localStorage.setItem("hms_token", token);
  localStorage.setItem("hms_user", JSON.stringify(user));
  if (org) localStorage.setItem("hms_org", JSON.stringify(org));
  else localStorage.removeItem("hms_org");
}

export function clearSession() {
  localStorage.removeItem("hms_token");
  localStorage.removeItem("hms_user");
  localStorage.removeItem("hms_org");
}

export function loadSession(): { user: AuthUser | null; org: OrganisationInfo | null; token: string | null } {
  if (typeof window === "undefined") return { user: null, org: null, token: null };
  const token = localStorage.getItem("hms_token");
  const u = localStorage.getItem("hms_user");
  const o = localStorage.getItem("hms_org");
  return {
    token,
    user: u ? JSON.parse(u) : null,
    org: o ? JSON.parse(o) : null,
  };
}

export async function apiFetch<T = Record<string, unknown>>(
  path: string,
  options: RequestInit = {}
): Promise<T> {
  const token = getToken();
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...(options.headers as Record<string, string>),
  };
  if (token) headers.Authorization = `Bearer ${token}`;

  const res = await fetch(`${API_BASE}${path}`, {
    ...options,
    headers,
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (
      res.status === 401 &&
      typeof window !== "undefined" &&
      (data.code === "ACCOUNT_DEACTIVATED" || data.code === "SESSION_REVOKED")
    ) {
      window.dispatchEvent(new CustomEvent("hms:session-invalid", { detail: data.error }));
    }
    const err = new Error(data.error || `Request failed (${res.status})`) as Error & {
      status?: number;
      code?: string;
    };
    err.status = res.status;
    err.code = data.code;
    throw err;
  }
  return data as T;
}

export function formatINR(paise: number | undefined | null): string {
  const val = Math.round(paise ?? 0) / 100;
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: val % 1 === 0 ? 0 : 2,
  }).format(val);
}

export function formatDate(d?: string | Date): string {
  if (!d) return "—";
  return new Date(d).toLocaleDateString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
}

export function formatDateTime(d?: string | Date): string {
  if (!d) return "—";
  return new Date(d).toLocaleString("en-IN", {
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function exportToCsv(filename: string, headers: string[], rows: Array<Array<string | number>>) {
  const escape = (v: string | number) => `"${String(v ?? "").replace(/"/g, '""')}"`;
  const csv = [headers.map(escape).join(","), ...rows.map((r) => r.map(escape).join(","))].join("\n");
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export const BED_STATUS_META: Record<string, { label: string; bg: string; border: string; text: string; dot: string }> = {
  vacant: { label: "Vacant", bg: "bg-emerald-50", border: "border-emerald-300", text: "text-emerald-800", dot: "bg-emerald-500" },
  reserved: { label: "Reserved", bg: "bg-amber-50", border: "border-amber-300", text: "text-amber-800", dot: "bg-amber-500" },
  occupied: { label: "Occupied", bg: "bg-indigo-50", border: "border-indigo-300", text: "text-indigo-800", dot: "bg-indigo-500" },
  on_notice: { label: "On Notice", bg: "bg-purple-50", border: "border-purple-300", text: "text-purple-800", dot: "bg-purple-500" },
  maintenance: { label: "Maintenance", bg: "bg-slate-100", border: "border-slate-300", text: "text-slate-700", dot: "bg-slate-500" },
};
