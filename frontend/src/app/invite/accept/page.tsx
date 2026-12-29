"use client";

import { Suspense, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import Link from "next/link";
import { Building2, CheckCircle2, AlertTriangle, Loader2 } from "lucide-react";
import { API_BASE } from "@/lib/api";

interface InviteMeta {
  name: string;
  email: string;
  phone: string;
  role: string;
  organisationName: string;
  hostels: Array<{ _id: string; name: string; code: string }>;
  expiresAt: string;
}

type ApiError = Error & { code?: string };

const STALE_LINK_MESSAGE =
  "This invitation link is no longer valid. It may have been replaced when the invitation was resent. Please open the latest invitation email or ask your administrator to resend the invitation.";

function AcceptInviteContent() {
  const params = useSearchParams();
  const initialToken = params.get("token") || "";

  const [token, setToken] = useState(initialToken);
  const [meta, setMeta] = useState<InviteMeta | null>(null);
  const [verifying, setVerifying] = useState(Boolean(initialToken));
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [error, setError] = useState("");
  const [activated, setActivated] = useState(false);
  const [busy, setBusy] = useState(false);

  const verifyToken = async (tok: string) => {
    if (!tok.trim()) return;
    setError("");
    setVerifying(true);
    try {
      const res = await fetch(`${API_BASE}/staff/invite/verify?token=${encodeURIComponent(tok.trim())}`);
      const data = (await res.json().catch(() => ({}))) as { error?: string; code?: string; invitation?: InviteMeta };
      if (!res.ok) {
        const error = new Error(data.error || "Invalid or expired invitation") as ApiError;
        error.code = data.code;
        throw error;
      }
      setMeta(data.invitation ?? null);
    } catch (err) {
      setMeta(null);
      const apiError = err as ApiError;
      if (apiError.code === "INVITATION_NOT_FOUND") {
        setError(STALE_LINK_MESSAGE);
      } else {
        setError(err instanceof Error ? err.message : "Could not verify invitation");
      }
    } finally {
      setVerifying(false);
    }
  };

  useEffect(() => {
    if (initialToken) {
      verifyToken(initialToken);
    }
  }, [initialToken]);

  const handleAccept = async (e: React.FormEvent) => {
    e.preventDefault();
    if (password !== confirmPassword) {
      setError("Passwords do not match.");
      return;
    }
    setError("");
    setBusy(true);
    try {
      const res = await fetch(`${API_BASE}/staff/invite/accept`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token: token.trim(), password }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string; code?: string };
      if (!res.ok) {
        const error = new Error(data.error || "Failed to activate account") as ApiError;
        error.code = data.code;
        throw error;
      }
      setActivated(true);
    } catch (err) {
      const apiError = err as ApiError;
      if (apiError.code === "INVITATION_NOT_FOUND") {
        setError(STALE_LINK_MESSAGE);
      } else if (apiError.code === "INVITATION_EXPIRED") {
        setError("This invitation has expired. Please ask your administrator to send a new invitation.");
      } else {
        setError(err instanceof Error ? err.message : "Activation failed");
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen bg-gradient-to-br from-slate-900 via-indigo-950 to-slate-900 flex items-center justify-center p-4">
      <div className="max-w-md w-full bg-white rounded-2xl shadow-2xl overflow-hidden">
        <div className="bg-indigo-600 px-6 py-5 text-white">
          <div className="flex items-center gap-2 text-indigo-100 text-xs font-semibold uppercase tracking-wider mb-1">
            <Building2 className="w-4 h-4" /> HostelFlow Staff Activation
          </div>
          <h1 className="text-xl font-bold">Accept Staff Invitation</h1>
        </div>

        <div className="p-6 space-y-4">
          {activated ? (
            <div className="text-center py-6 space-y-3">
              <CheckCircle2 className="w-12 h-12 text-emerald-500 mx-auto" />
              <h2 className="text-lg font-bold text-slate-900">Account Activated!</h2>
              <p className="text-sm text-slate-600">
                Your staff account is ready. Sign in using your mobile number and password (or OTP).
              </p>
              <Link
                href="/"
                className="inline-block mt-2 px-5 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg text-sm font-semibold"
              >
                Go to Sign In
              </Link>
            </div>
          ) : (
            <>
              {error && (
                <div className="p-3 bg-rose-50 text-rose-700 border border-rose-200 rounded-lg text-xs flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{error}</span>
                </div>
              )}

              {verifying && (
                <div className="py-6 flex items-center justify-center gap-2 text-sm text-slate-500">
                  <Loader2 className="w-4 h-4 animate-spin" /> Verifying invitation...
                </div>
              )}

              {!meta && !verifying && (
                <div className="space-y-3">
                  <label className="block text-xs font-medium text-slate-700">Invitation Token</label>
                  <input
                    placeholder="Paste your invitation token"
                    className="w-full px-3 py-2 border rounded-lg text-sm font-mono"
                    value={token}
                    onChange={(e) => setToken(e.target.value)}
                  />
                  <button
                    type="button"
                    disabled={!token.trim()}
                    onClick={() => verifyToken(token)}
                    className="w-full py-2.5 bg-indigo-600 hover:bg-indigo-700 disabled:bg-slate-300 text-white rounded-lg text-sm font-semibold"
                  >
                    Verify Token
                  </button>
                </div>
              )}

              {meta && (
                <form onSubmit={handleAccept} className="space-y-4">
                  <div className="bg-slate-50 border border-slate-200 rounded-lg p-3.5 text-xs space-y-1">
                    <div className="font-bold text-slate-900 text-sm">{meta.organisationName}</div>
                    <div>Invitee: <strong>{meta.name}</strong> ({meta.email})</div>
                    <div>Mobile: <strong>{meta.phone}</strong></div>
                    <div>Role: <span className="uppercase font-semibold text-indigo-700">{meta.role}</span></div>
                    <div>Hostels: {meta.hostels.map((h) => `${h.name} (${h.code})`).join(", ")}</div>
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Set Password (min 8 characters) *</label>
                    <input
                      type="password"
                      required
                      minLength={8}
                      className="w-full px-3 py-2 border rounded-lg text-sm"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Confirm Password *</label>
                    <input
                      type="password"
                      required
                      minLength={8}
                      className="w-full px-3 py-2 border rounded-lg text-sm"
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                    />
                  </div>
                  <button
                    disabled={busy}
                    type="submit"
                    className="w-full py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg text-sm font-semibold"
                  >
                    {busy ? "Activating..." : "Activate Account"}
                  </button>
                </form>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}

export default function InviteAcceptPage() {
  return (
    <Suspense fallback={<div className="min-h-screen flex items-center justify-center text-slate-500">Loading...</div>}>
      <AcceptInviteContent />
    </Suspense>
  );
}
