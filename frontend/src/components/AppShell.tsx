"use client";

import { useEffect, useState } from "react";
import {
  AlertTriangle,
  BedDouble,
  Bell,
  Building2,
  ClipboardList,
  CreditCard,
  Crown,
  LayoutDashboard,
  LogOut,
  Shield,
  Users,
} from "lucide-react";
import { apiFetch, AuthUser, OrganisationInfo } from "@/lib/api";
import { OverviewView } from "./OverviewView";
import { BedMapView } from "./BedMapView";
import { ResidentsView } from "./ResidentsView";
import { BillingView } from "./BillingView";
import { OperationsView } from "./OperationsView";
import { CommunityView } from "./CommunityView";
import { HostelsView } from "./HostelsView";
import { StaffView } from "./StaffView";
import { SuperAdminView } from "./SuperAdminView";
import { ResidentPortalView } from "./ResidentPortalView";
import { StaffDashboardView } from "./StaffDashboardView";
import { SubscriptionView } from "./SubscriptionView";

interface HostelOption {
  _id: string;
  name: string;
  code: string;
}

export function AppShell({
  user: initialUser,
  org: initialOrg,
  onLogout,
}: {
  user: AuthUser;
  org: OrganisationInfo | null;
  onLogout: (reason?: string) => void;
}) {
  const [user, setUser] = useState<AuthUser>(initialUser);
  const [org, setOrg] = useState<OrganisationInfo | null>(initialOrg);

  const defaultTab =
    user.role === "super_admin"
      ? "admin"
      : user.role === "guard"
      ? "operations"
      : user.role === "resident"
      ? "portal"
      : "overview";

  const [activeTab, setActiveTab] = useState(defaultTab);
  const [hostels, setHostels] = useState<HostelOption[]>([]);
  const [selectedHostelId, setSelectedHostelId] = useState("");
  const [planUsage, setPlanUsage] = useState<{ currentBeds: number; limit: number; percentUsed: number; planName: string } | null>(null);
  const [demoMode, setDemoMode] = useState(false);

  const refreshHostels = () => {
    if (user.role === "super_admin" || user.role === "resident") return;
    apiFetch<{ hostels: HostelOption[]; planUsage: typeof planUsage }>("/hostels")
      .then((d) => {
        setHostels(d.hostels || []);
        setPlanUsage(d.planUsage || null);
        if (d.hostels?.length === 1) setSelectedHostelId(d.hostels[0]._id);
        else if (selectedHostelId && !d.hostels?.some((h) => h._id === selectedHostelId)) {
          setSelectedHostelId("");
        }
      })
      .catch(() => {});
  };

  useEffect(() => {
    const handleSessionInvalid = (e: Event) => {
      const detail = (e as CustomEvent<string>).detail;
      onLogout(detail || "Your session is no longer valid. Please sign in again.");
    };
    const handleBedsChanged = () => {
      refreshHostels();
    };
    window.addEventListener("hms:session-invalid", handleSessionInvalid);
    window.addEventListener("hms:beds-changed", handleBedsChanged);

    // Refresh live user/org state (catches deactivated staff, changed role, or suspended org immediately)
    apiFetch<{ user: AuthUser & { _id?: string }; organisation: OrganisationInfo | null }>("/auth/me")
      .then((d) => {
        if (d.user) {
          setUser({
            ...d.user,
            id: d.user.id || String(d.user._id || initialUser.id),
            hostelIds: (d.user.hostelIds || []).map(String),
          });
        }
        setOrg(d.organisation);
      })
      .catch(() => {});

    apiFetch<{ demoMode?: boolean }>("/health")
      .then((h) => setDemoMode(Boolean(h.demoMode)))
      .catch(() => {});

    return () => {
      window.removeEventListener("hms:session-invalid", handleSessionInvalid);
      window.removeEventListener("hms:beds-changed", handleBedsChanged);
    };
  }, []);

  useEffect(() => {
    refreshHostels();
  }, [user.role]);

  const isAccountant = user.role === "accountant";
  const isWarden = user.role === "warden";

  const navItems =
    user.role === "super_admin"
      ? [{ id: "admin", label: "Platform Console", icon: Shield }]
      : user.role === "resident"
      ? [{ id: "portal", label: "Resident Portal", icon: LayoutDashboard }]
      : user.role === "guard"
      ? [{ id: "operations", label: "Gate & Visitors", icon: ClipboardList }]
      : isAccountant
      ? [
          { id: "overview", label: "Finance Dashboard", icon: LayoutDashboard },
          { id: "billing", label: "Billing & Receipts", icon: CreditCard },
        ]
      : isWarden
      ? [
          { id: "overview", label: "Operations Dashboard", icon: LayoutDashboard },
          { id: "beds", label: "Bed Map", icon: BedDouble },
          { id: "residents", label: "Residents & Leads", icon: Users },
          { id: "operations", label: "Ops & Gate", icon: ClipboardList },
          { id: "community", label: "Notices & Reports", icon: Bell },
        ]
      : [
          { id: "overview", label: "Dashboard", icon: LayoutDashboard },
          { id: "hostels", label: "Hostels", icon: Building2 },
          { id: "staff", label: "Staff & Invites", icon: Users },
          { id: "beds", label: "Bed Map", icon: BedDouble },
          { id: "residents", label: "Residents & Leads", icon: Users },
          { id: "billing", label: "Billing & Receipts", icon: CreditCard },
          { id: "operations", label: "Ops & Gate", icon: ClipboardList },
          { id: "community", label: "Notices & Reports", icon: Bell },
          { id: "subscription", label: "Subscription", icon: Crown },
        ];

  const isOwner = user.role === "owner";
  const isReadOnly =
    org?.subscriptionStatus === "suspended" ||
    org?.subscriptionStatus === "read_only" ||
    org?.subscriptionStatus === "cancelled";
  const isPastDue = org?.subscriptionStatus === "past_due";
  const canEditCore = !isReadOnly && (user.role === "owner" || user.role === "warden");
  const canEditBilling = !isReadOnly && (user.role === "owner" || user.role === "accountant");

  return (
    <div className="min-h-screen flex bg-slate-50">
      {/* Sidebar */}
      <aside className="no-print w-64 bg-slate-900 text-slate-200 hidden md:flex flex-col shrink-0">
        <div className="px-5 py-5 border-b border-slate-800 flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-lg bg-indigo-600 flex items-center justify-center text-white font-bold">
            <Building2 className="w-5 h-5" />
          </div>
          <div>
            <div className="font-bold text-white leading-tight">HostelFlow</div>
            <div className="text-[10px] text-slate-400 uppercase tracking-wider">SaaS Release 1</div>
          </div>
        </div>

        <nav className="flex-1 p-3 space-y-1">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                onClick={() => setActiveTab(item.id)}
                className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition ${
                  active ? "bg-indigo-600 text-white shadow" : "text-slate-300 hover:bg-slate-800 hover:text-white"
                }`}
              >
                <Icon className="w-4 h-4" />
                {item.label}
              </button>
            );
          })}
        </nav>

        <div className="p-4 border-t border-slate-800 space-y-3">
          {planUsage && (
            <button
              type="button"
              onClick={() => isOwner && setActiveTab("subscription")}
              className={`w-full text-left p-3 rounded-lg bg-slate-800/80 text-xs transition ${
                isOwner ? "hover:bg-slate-800 cursor-pointer" : "cursor-default"
              }`}
            >
              <div className="flex justify-between text-slate-300 mb-1">
                <span>{planUsage.planName} Plan</span>
                <span>
                  {planUsage.limit === -1
                    ? `${planUsage.currentBeds} beds (Custom)`
                    : `${planUsage.currentBeds}/${planUsage.limit} beds`}
                </span>
              </div>
              <div className="w-full h-1.5 bg-slate-700 rounded-full overflow-hidden">
                <div
                  className={`h-full rounded-full ${
                    planUsage.limit !== -1 && planUsage.percentUsed >= 90 ? "bg-rose-500" : "bg-indigo-500"
                  }`}
                  style={{ width: `${planUsage.limit === -1 ? 10 : Math.min(100, planUsage.percentUsed)}%` }}
                />
              </div>
              {isOwner && (
                <div className="mt-1.5 text-[10px] font-semibold text-indigo-400">
                  Manage / Upgrade Plan →
                </div>
              )}
            </button>
          )}
          <div className="flex items-center justify-between">
            <div className="min-w-0">
              <div className="text-sm font-semibold text-white truncate">{user.name}</div>
              <div className="text-[11px] text-indigo-400 uppercase font-semibold">{user.role.replace("_", " ")}</div>
            </div>
            <button
              onClick={() => {
                apiFetch("/auth/logout", { method: "POST" }).catch(() => {});
                onLogout();
              }}
              title="Sign out"
              className="p-2 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </div>
      </aside>

      {/* Main Content */}
      <div className="flex-1 flex flex-col min-w-0">
        <header className="no-print bg-white border-b border-slate-200 px-6 py-3.5 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-lg font-bold text-slate-900">
              {navItems.find((n) => n.id === activeTab)?.label || "HostelFlow"}
            </h1>
            <p className="text-xs text-slate-500">
              {org ? `${org.name} · ${org.subscriptionStatus.toUpperCase()}` : "Platform Super Admin Console"}
            </p>
          </div>

          <div className="flex items-center gap-3">
            {hostels.length > 0 && (
              <select
                value={selectedHostelId}
                onChange={(e) => setSelectedHostelId(e.target.value)}
                className="px-3 py-1.5 border border-slate-300 rounded-lg text-xs font-medium bg-slate-50 text-slate-800"
              >
                <option value="">All Assigned Hostels ({hostels.length})</option>
                {hostels.map((h) => (
                  <option key={h._id} value={h._id}>
                    {h.name} ({h.code})
                  </option>
                ))}
              </select>
            )}
            <button
              onClick={() => {
                apiFetch("/auth/logout", { method: "POST" }).catch(() => {});
                onLogout();
              }}
              className="md:hidden px-3 py-1.5 text-xs border rounded-lg"
            >
              Sign Out
            </button>
          </div>
        </header>

        {demoMode && (
          <div className="no-print bg-amber-50 border-b border-amber-200 text-amber-900 px-6 py-2 text-xs font-medium flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
            <span>
              <strong>Demo Mode Active</strong> — Using isolated development data with full CRUD support. Changes reset when the server restarts.
            </span>
          </div>
        )}

        {isReadOnly && (
          <div className="bg-rose-600 text-white px-6 py-2.5 text-xs font-medium flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            Your organisation is currently {org?.subscriptionStatus?.replace("_", " ").toUpperCase()}. All data is preserved in read-only mode and no changes can be saved.
          </div>
        )}

        {isPastDue && (
          <div className="bg-amber-100 border-b border-amber-300 text-amber-950 px-6 py-2 text-xs font-medium flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0" />
            Subscription renewal is past due. A 7-day full-access grace period is active before the account switches to read-only.
          </div>
        )}

        {planUsage && planUsage.limit !== -1 && planUsage.percentUsed >= 90 && (
          <div className="bg-amber-50 border-b border-amber-200 text-amber-900 px-6 py-2 text-xs font-medium flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
            {planUsage.percentUsed >= 100
              ? `Bed limit reached (${planUsage.currentBeds}/${planUsage.limit}). Adding new beds is blocked until you upgrade.`
              : `You have used ${planUsage.percentUsed}% of your ${planUsage.planName} bed limit (${planUsage.currentBeds}/${planUsage.limit}). Upgrade before adding more beds.`}
          </div>
        )}

        <main className="p-6 max-w-7xl w-full mx-auto">
          {activeTab === "admin" && <SuperAdminView />}
          {activeTab === "portal" && <ResidentPortalView user={user} />}
          {activeTab === "overview" &&
            (user.role === "owner" ? (
              <OverviewView hostelId={selectedHostelId} onNavigate={setActiveTab} />
            ) : (
              <StaffDashboardView role={user.role as "warden" | "accountant"} hostelId={selectedHostelId} onNavigate={setActiveTab} />
            ))}
          {activeTab === "hostels" && (
            <HostelsView
              isOwner={isOwner}
              isReadOnly={isReadOnly}
              hostelLimit={org?.planId?.hostelLimit}
              onHostelsChanged={refreshHostels}
              onUpgradeClick={() => setActiveTab("subscription")}
            />
          )}
          {activeTab === "subscription" && isOwner && (
            <SubscriptionView
              onUpgraded={(updatedOrg) => {
                if (updatedOrg) setOrg(updatedOrg);
                refreshHostels();
              }}
            />
          )}
          {activeTab === "staff" && <StaffView isOwner={isOwner} isReadOnly={isReadOnly} />}
          {activeTab === "beds" && <BedMapView hostelId={selectedHostelId} canEdit={canEditCore} isOwner={isOwner} />}
          {activeTab === "residents" && (
            <ResidentsView
              hostelId={selectedHostelId}
              canEdit={canEditCore}
              canSettle={user.role === "owner" || user.role === "accountant"}
            />
          )}
          {activeTab === "billing" && <BillingView hostelId={selectedHostelId} canEdit={canEditBilling} />}
          {activeTab === "operations" && <OperationsView hostelId={selectedHostelId} role={user.role} />}
          {activeTab === "community" && (
            <CommunityView
              hostelId={selectedHostelId}
              canEdit={canEditCore}
              canViewFinanceReports={user.role === "owner" || user.role === "accountant"}
            />
          )}
        </main>
      </div>
    </div>
  );
}
