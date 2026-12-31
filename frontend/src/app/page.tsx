"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Building2, KeyRound, ShieldCheck, Smartphone } from "lucide-react";
import { apiFetch, AuthUser, clearSession, loadSession, OrganisationInfo, saveSession } from "@/lib/api";
import { AppShell } from "@/components/AppShell";
import { PasswordInput } from "@/components/PasswordInput";

const DEMO_AUTH_ENABLED =
  process.env.NODE_ENV !== "production" && process.env.NEXT_PUBLIC_ENABLE_DEMO_AUTH === "true";

const DEMO_ROLES = [
  { label: "Owner", sub: "Sunrise Stays PG (All Hostels)", phone: "9820011223", color: "border-indigo-200 hover:bg-indigo-50" },
  { label: "Warden", sub: "Kothrud Boys PG (Assigned)", phone: "9820011224", color: "border-emerald-200 hover:bg-emerald-50" },
  { label: "Accountant", sub: "Billing, Receipts & Expenses", phone: "9820011225", color: "border-amber-200 hover:bg-amber-50" },
  { label: "Guard", sub: "Gate QR, Late List & Visitors", phone: "9820011226", color: "border-slate-300 hover:bg-slate-100" },
  { label: "Resident", sub: "Aarav Sharma (Mobile Portal)", phone: "9890112201", color: "border-purple-200 hover:bg-purple-50" },
  { label: "Super Admin", sub: "Platform Console (Orgs & Plans)", phone: "9999999999", color: "border-rose-200 hover:bg-rose-50" },
];

type Mode = "otp" | "password" | "verify" | "signup" | "admin2fa";

export default function HomePage() {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [org, setOrg] = useState<OrganisationInfo | null>(null);
  const [ready, setReady] = useState(false);

  const [mode, setMode] = useState<Mode>("otp");
  const [phone, setPhone] = useState("");
  const [password, setPassword] = useState("");
  const [otp, setOtp] = useState("");
  const [otpSentMsg, setOtpSentMsg] = useState("");
  const [resendSeconds, setResendSeconds] = useState(0);
  const resendTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const [signup, setSignup] = useState({
    orgName: "",
    ownerName: "",
    phone: "",
    city: "Pune",
    password: "",
    firstHostelName: "",
  });
  const [proofId, setProofId] = useState("");
  const [admin2FaStep, setAdmin2FaStep] = useState<"creds" | "otp">("creds");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [demoMode, setDemoMode] = useState(false);

  useEffect(() => {
    const s = loadSession();
    if (s.token && s.user) {
      setUser(s.user);
      setOrg(s.org);
    }
    apiFetch<{ demoMode?: boolean }>("/health")
      .then((h) => setDemoMode(Boolean(h.demoMode)))
      .catch(() => {});
    setReady(true);
  }, []);

  useEffect(() => {
    return () => {
      if (resendTimerRef.current) clearInterval(resendTimerRef.current);
    };
  }, []);

  const startResendCountdown = (seconds: number) => {
    setResendSeconds(seconds);
    if (resendTimerRef.current) clearInterval(resendTimerRef.current);
    resendTimerRef.current = setInterval(() => {
      setResendSeconds((prev) => {
        if (prev <= 1) {
          if (resendTimerRef.current) {
            clearInterval(resendTimerRef.current);
            resendTimerRef.current = null;
          }
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
  };

  const requestOtp = async (targetPhone: string, purpose: "login" | "signup" = "login") => {
    setError("");
    setOtpSentMsg("");
    setBusy(true);
    try {
      const path = purpose === "signup" ? "/auth/signup/request-otp" : "/auth/request-otp";
      const data = await apiFetch<{ message: string; expiresInSeconds: number }>(path, {
        method: "POST",
        body: JSON.stringify({ phone: targetPhone, purpose }),
      });
      setOtpSentMsg(data.message);
      if (purpose === "signup") {
        setMode("verify");
        startResendCountdown(data.expiresInSeconds);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not request OTP");
    } finally {
      setBusy(false);
    }
  };

  const loginWithOtp = async (targetPhone: string, targetOtp: string) => {
    setError("");
    setBusy(true);
    try {
      const data = await apiFetch<{ token: string; user: AuthUser; organisation: OrganisationInfo | null }>(
        "/auth/verify-otp",
        {
          method: "POST",
          body: JSON.stringify({ phone: targetPhone, otp: targetOtp, purpose: "login" }),
        }
      );
      saveSession(data.token, data.user, data.organisation);
      setUser(data.user);
      setOrg(data.organisation);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Login failed");
    } finally {
      setBusy(false);
    }
  };

  const loginWithPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    setBusy(true);
    try {
      const data = await apiFetch<{ token: string; user: AuthUser; organisation: OrganisationInfo | null }>(
        "/auth/login",
        {
          method: "POST",
          body: JSON.stringify({ phone, password }),
        }
      );
      saveSession(data.token, data.user, data.organisation);
      setUser(data.user);
      setOrg(data.organisation);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Login failed");
    } finally {
      setBusy(false);
    }
  };

  const verifyOtpForSignup = async (targetPhone: string, targetOtp: string) => {
    setError("");
    setBusy(true);
    try {
      const data = await apiFetch<{ message: string; proofId: string; expiresInSeconds: number }>(
        "/auth/signup/verify-otp",
        {
          method: "POST",
          body: JSON.stringify({ phone: targetPhone, otp: targetOtp }),
        }
      );
      setProofId(data.proofId);
      setMode("signup");
      setSignup((prev) => ({ ...prev, phone: targetPhone }));
      setOtpSentMsg(data.message);
    } catch (err) {
      setError(err instanceof Error ? err.message : "OTP verification failed");
    } finally {
      setBusy(false);
    }
  };

  const handleSignup = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    setBusy(true);
    try {
      const data = await apiFetch<{ token: string; user: AuthUser; organisation: OrganisationInfo }>(
        "/auth/signup",
        {
          method: "POST",
          body: JSON.stringify({ ...signup, proofId }),
        }
      );
      saveSession(data.token, data.user, data.organisation);
      setUser(data.user);
      setOrg(data.organisation);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Sign-up failed");
    } finally {
      setBusy(false);
    }
  };

  const handleAdminPasswordStep = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    setOtpSentMsg("");
    setBusy(true);
    try {
      const data = await apiFetch<{ message: string; expiresInSeconds: number }>("/auth/super-admin/login", {
        method: "POST",
        body: JSON.stringify({ phone, password }),
      });
      setOtpSentMsg(data.message);
      setAdmin2FaStep("otp");
      startResendCountdown(Math.min(30, data.expiresInSeconds || 30));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Super Admin login failed");
    } finally {
      setBusy(false);
    }
  };

  const handleAdminVerify2Fa = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    setBusy(true);
    try {
      const data = await apiFetch<{ token: string; user: AuthUser }>("/auth/super-admin/verify-2fa", {
        method: "POST",
        body: JSON.stringify({ phone, otp }),
      });
      saveSession(data.token, data.user, null);
      setUser(data.user);
      setOrg(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "2FA verification failed");
    } finally {
      setBusy(false);
    }
  };

  if (!ready) return null;

  if (user) {
    return (
      <AppShell
        user={user}
        org={org}
        onLogout={(reason) => {
          clearSession();
          setUser(null);
          setOrg(null);
          if (reason) setError(reason);
        }}
      />
    );
  }

  return (
    <div className="min-h-screen bg-gradient-to-br from-slate-900 via-indigo-950 to-slate-900 flex items-center justify-center p-4">
      <div className="max-w-4xl w-full grid grid-cols-1 lg:grid-cols-2 bg-white rounded-2xl shadow-2xl overflow-hidden">
        {/* Left: Brand & Value Props */}
        <div className="bg-indigo-600 text-white p-8 flex flex-col justify-between">
          <div>
            <div className="inline-flex items-center gap-2 bg-indigo-500/40 px-3 py-1.5 rounded-full text-xs font-semibold mb-6">
              <Building2 className="w-4 h-4" /> HostelFlow · Multi-Tenant SaaS
            </div>
            <h1 className="text-3xl font-extrabold leading-tight">
              Run every bed, rupee & gate movement from one place.
            </h1>
            <p className="text-indigo-100 text-sm mt-3 leading-relaxed">
              Built for Indian private hostels & PGs. Replaces paper registers, spreadsheets, and WhatsApp follow-ups with automated billing, move-out settlements, KYC consent checks, and offline-ready gate logs.
            </p>
          </div>

          <div className="mt-8 space-y-2.5 text-xs text-indigo-100">
            <div className="flex items-center gap-2"><ShieldCheck className="w-4 h-4 text-emerald-300" /> Strict orgId multi-tenant isolation & audit logs</div>
            <div className="flex items-center gap-2"><KeyRound className="w-4 h-4 text-emerald-300" /> Part-month rent, FIFO payments & deposit liability engine</div>
            <div className="flex items-center gap-2"><Smartphone className="w-4 h-4 text-emerald-300" /> Dedicated views for all 7 roles (Owner to Guard & Resident)</div>
          </div>
        </div>

        {/* Right: Auth Form & Quick Demo Switcher */}
        <div className="p-8 space-y-5">
          <div className="flex gap-1 bg-slate-100 p-1 rounded-lg">
            <button
              onClick={() => { setError(""); setOtpSentMsg(""); setMode("otp"); }}
              className={`flex-1 py-2 text-xs font-semibold rounded-md transition ${mode === "otp" ? "bg-white shadow text-slate-900" : "text-slate-600"}`}
            >
              Mobile OTP
            </button>
            <button
              onClick={() => { setError(""); setOtpSentMsg(""); setMode("password"); }}
              className={`flex-1 py-2 text-xs font-semibold rounded-md transition ${mode === "password" ? "bg-white shadow text-slate-900" : "text-slate-600"}`}
            >
              Password
            </button>
            <button
              onClick={() => { setError(""); setOtpSentMsg(""); setMode("verify"); }}
              className={`flex-1 py-2 text-xs font-semibold rounded-md transition ${mode === "verify" || mode === "signup" ? "bg-white shadow text-slate-900" : "text-slate-600"}`}
            >
              Free Trial
            </button>
          </div>

          {demoMode && (
            <div className="p-2.5 bg-amber-50 text-amber-800 border border-amber-200 rounded-lg text-xs">
              <strong>Demo Mode Active</strong> — Isolated dev database with sample data. Password: <span className="font-mono font-bold">Demo@123</span> · Mock OTP: <span className="font-mono font-bold">123456</span>
            </div>
          )}

          {error && <div className="p-3 bg-rose-50 text-rose-700 border border-rose-200 rounded-lg text-xs">{error}</div>}

          {otpSentMsg && (
            <p className="text-[11px] text-emerald-700">{otpSentMsg}</p>
          )}

          {mode === "password" ? (
            <form onSubmit={loginWithPassword} className="space-y-3">
              <div>
                <label className="text-xs font-medium text-slate-700">Mobile Number</label>
                <input
                  required
                  placeholder="10-digit mobile number"
                  className="w-full mt-1 px-3 py-2 border rounded-lg text-sm"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                />
              </div>
              <div>
                <label className="text-xs font-medium text-slate-700">Password</label>
                <div className="mt-1">
                  <PasswordInput
                    required
                    placeholder="Enter your password"
                    className="w-full px-3 py-2 border rounded-lg text-sm"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                  />
                </div>
              </div>
              <button disabled={busy} type="submit" className="w-full py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg text-sm font-semibold">
                {busy ? "Signing in..." : "Sign In"}
              </button>
              <p className="text-[11px] text-slate-500 text-center">
                Invited staff?{" "}
                <Link href="/invite/accept" className="text-indigo-600 font-semibold hover:underline">
                  Activate your account
                </Link>
              </p>
              <p className="text-[11px] text-slate-500 text-center">
                Platform operator?{" "}
                <button
                  type="button"
                  onClick={() => { setError(""); setOtpSentMsg(""); setAdmin2FaStep("creds"); setOtp(""); setMode("admin2fa"); }}
                  className="text-rose-600 font-semibold hover:underline"
                >
                  Super Admin 2FA Sign In
                </button>
              </p>
            </form>
          ) : mode === "admin2fa" ? (
            admin2FaStep === "creds" ? (
              <form onSubmit={handleAdminPasswordStep} className="space-y-3">
                <div className="text-xs font-bold text-slate-800">Super Admin Sign In (Step 1 of 2)</div>
                <div>
                  <label className="text-xs font-medium text-slate-700">Mobile Number</label>
                  <input
                    required
                    placeholder="Registered admin phone"
                    className="w-full mt-1 px-3 py-2 border rounded-lg text-sm"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                  />
                </div>
                <div>
                  <label className="text-xs font-medium text-slate-700">Password</label>
                  <div className="mt-1">
                    <PasswordInput
                      required
                      placeholder="Enter admin password"
                      className="w-full px-3 py-2 border rounded-lg text-sm"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                    />
                  </div>
                </div>
                <button disabled={busy} type="submit" className="w-full py-2.5 bg-slate-900 hover:bg-slate-800 text-white rounded-lg text-sm font-semibold">
                  {busy ? "Verifying..." : "Verify Password & Send 2FA OTP"}
                </button>
              </form>
            ) : (
              <form onSubmit={handleAdminVerify2Fa} className="space-y-3">
                <div className="text-xs font-bold text-slate-800">Super Admin 2FA Verification (Step 2 of 2)</div>
                {process.env.NODE_ENV === "development" && (
                  <div className="p-2.5 bg-amber-50 border border-amber-200 text-amber-700 text-xs rounded-lg font-medium">
                    Development mode: Use OTP <span className="font-mono font-bold">123456</span>
                  </div>
                )}
                <div>
                  <label className="text-xs font-medium text-slate-700">6-digit 2FA OTP</label>
                  <input
                    required
                    maxLength={6}
                    placeholder="000000"
                    className="w-full mt-1 px-3 py-2 border rounded-lg text-sm font-mono tracking-widest"
                    value={otp}
                    onChange={(e) => setOtp(e.target.value)}
                  />
                </div>
                <button disabled={busy} type="submit" className="w-full py-2.5 bg-rose-600 hover:bg-rose-700 text-white rounded-lg text-sm font-semibold">
                  {busy ? "Signing in..." : "Verify 2FA & Enter Console"}
                </button>
                <button
                  type="button"
                  onClick={() => setAdmin2FaStep("creds")}
                  className="w-full text-xs text-slate-500 hover:underline"
                >
                  Back to password step
                </button>
              </form>
            )
          ) : mode === "otp" ? (
            <>
              {process.env.NODE_ENV === "development" && (
                <div className="p-2.5 bg-amber-50 border border-amber-200 text-amber-700 text-xs rounded-lg font-medium">
                  Development mode: Use OTP <span className="font-mono font-bold">123456</span>
                </div>
              )}
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  loginWithOtp(phone, otp);
                }}
                className="space-y-3"
              >
                <div>
                  <label className="text-xs font-medium text-slate-700">Mobile Number</label>
                  <input
                    required
                    className="w-full mt-1 px-3 py-2 border rounded-lg text-sm"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                  />
                </div>
                <div>
                  <label className="text-xs font-medium text-slate-700">OTP</label>
                  <div className="flex gap-2 mt-1">
                    <input
                      required
                      placeholder="6-digit OTP"
                      className="flex-1 px-3 py-2 border rounded-lg text-sm font-mono tracking-widest"
                      value={otp}
                      onChange={(e) => setOtp(e.target.value)}
                    />
                    <button
                      type="button"
                      disabled={busy || !phone || resendSeconds > 0}
                      onClick={() => requestOtp(phone, "login")}
                      className="px-3 py-2 border border-indigo-200 text-indigo-700 rounded-lg text-xs font-semibold hover:bg-indigo-50 whitespace-nowrap"
                    >
                      {resendSeconds > 0 ? `Wait ${resendSeconds}s` : "Send OTP"}
                    </button>
                  </div>
                </div>
                <button disabled={busy} type="submit" className="w-full py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg text-sm font-semibold">
                  {busy ? "Signing in..." : "Sign In"}
                </button>
              </form>

              {(DEMO_AUTH_ENABLED || demoMode) && (
                <div className="border-t pt-4">
                  <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400 mb-2.5">
                    Demo Accounts (Dev Only — Click to Fill Phone)
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    {DEMO_ROLES.map((r) => (
                      <button
                        key={r.phone}
                        type="button"
                        disabled={busy}
                        onClick={() => setPhone(r.phone)}
                        className={`text-left p-2.5 rounded-lg border transition ${r.color}`}
                      >
                        <div className="text-xs font-bold text-slate-900">{r.label}</div>
                        <div className="text-[10px] text-slate-500 truncate">{r.phone} · {r.sub}</div>
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </>
          ) : mode === "verify" ? (
            <div className="space-y-3">
              {process.env.NODE_ENV === "development" && (
                <div className="p-2.5 bg-amber-50 border border-amber-200 text-amber-700 text-xs rounded-lg font-medium">
                  Development mode: Use OTP <span className="font-mono font-bold">123456</span>
                </div>
              )}
              <div>
                <label className="text-xs font-medium text-slate-700">Mobile Number to Verify</label>
                <div className="flex gap-2 mt-1">
                  <input
                    required
                    placeholder="10-digit mobile number"
                    className="flex-1 px-3 py-2 border rounded-lg text-sm"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                  />
                  <button
                    type="button"
                    disabled={busy || !phone || resendSeconds > 0}
                    onClick={() => requestOtp(phone, "signup")}
                    className="px-3 py-2 border border-indigo-200 text-indigo-700 rounded-lg text-xs font-semibold hover:bg-indigo-50 whitespace-nowrap"
                  >
                    {resendSeconds > 0 ? `Wait ${resendSeconds}s` : "Send OTP"}
                  </button>
                </div>
              </div>
              <div className="space-y-2">
                <label className="text-xs font-medium text-slate-700">Enter 6-digit OTP</label>
                <input
                  required
                  maxLength={6}
                  className="w-full px-3 py-2 border rounded-lg text-sm font-mono tracking-widest"
                  value={otp}
                  onChange={(e) => setOtp(e.target.value)}
                />
              </div>
              <button
                disabled={busy || !otp}
                onClick={() => verifyOtpForSignup(phone, otp)}
                className="w-full py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg text-sm font-semibold"
              >
                {busy ? "Verifying..." : "Verify OTP"}
              </button>
            </div>
          ) : (
            <form onSubmit={handleSignup} className="space-y-3">
              <div className="grid grid-cols-2 gap-2">
                <input
                  required
                  placeholder="Organisation Name"
                  className="px-3 py-2 border rounded-lg text-sm"
                  value={signup.orgName}
                  onChange={(e) => setSignup({ ...signup, orgName: e.target.value })}
                />
                <input
                  required
                  placeholder="Owner Full Name"
                  className="px-3 py-2 border rounded-lg text-sm"
                  value={signup.ownerName}
                  onChange={(e) => setSignup({ ...signup, ownerName: e.target.value })}
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <input
                  required
                  placeholder="Mobile Number"
                  className="px-3 py-2 border rounded-lg text-sm"
                  value={signup.phone}
                  onChange={(e) => setSignup({ ...signup, phone: e.target.value })}
                />
                <input
                  required
                  placeholder="City"
                  className="px-3 py-2 border rounded-lg text-sm"
                  value={signup.city}
                  onChange={(e) => setSignup({ ...signup, city: e.target.value })}
                />
              </div>
              <input
                required
                placeholder="First Hostel Name"
                className="w-full px-3 py-2 border rounded-lg text-sm"
                value={signup.firstHostelName}
                onChange={(e) => setSignup({ ...signup, firstHostelName: e.target.value })}
              />
              <PasswordInput
                required
                placeholder="Password (min 6 chars)"
                className="w-full px-3 py-2 border rounded-lg text-sm"
                value={signup.password}
                onChange={(e) => setSignup({ ...signup, password: e.target.value })}
              />
              <button disabled={busy} type="submit" className="w-full py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg text-sm font-semibold">
                {busy ? "Creating Organisation..." : "Create Org & Start 14-Day Trial"}
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}