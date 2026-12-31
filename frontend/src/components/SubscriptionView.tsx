"use client";

import { useEffect, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  CreditCard,
  Crown,
  Loader2,
  ShieldCheck,
  Sparkles,
} from "lucide-react";
import { apiFetch, formatDate, formatINR, logApiError, OrganisationInfo } from "@/lib/api";

interface PlanItem {
  _id: string;
  code: string;
  name: string;
  priceMonthlyPaise: number;
  isCustomPricing?: boolean;
  customPricingLabel?: string;
  bedLimit: number;
  hostelLimit: number;
  features: string[];
}

interface SubscriptionUsage {
  hostelsCount: number;
  hostelLimit: number;
  bedsCount: number;
  effectiveBedLimit: number;
  bedPercentUsed: number;
  atHostelLimit: boolean;
  atBedLimit: boolean;
}

interface SubscriptionOrderItem {
  _id: string;
  planCode: string;
  planName: string;
  razorpayOrderId: string;
  razorpayPaymentId?: string;
  amountPaise: number;
  status: string;
  capturedAt?: string;
  createdAt: string;
}

interface SubscriptionResponse {
  organisation: OrganisationInfo;
  usage: SubscriptionUsage;
  daysRemaining: number;
  isExpired: boolean;
  plans: PlanItem[];
  orders: SubscriptionOrderItem[];
  razorpayConfigured: boolean;
}

declare global {
  interface Window {
    Razorpay?: any;
  }
}

export function SubscriptionView({
  onUpgraded,
}: {
  onUpgraded?: (updatedOrg: OrganisationInfo | null) => void;
}) {
  const [data, setData] = useState<SubscriptionResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyPlan, setBusyPlan] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");

  const load = () => {
    setLoading(true);
    apiFetch<SubscriptionResponse>("/subscription")
      .then((res) => setData(res))
      .catch((err) => {
        logApiError(err);
        if ((err as { status?: number })?.status !== 401) {
          setError(err instanceof Error ? err.message : "Failed to load subscription details.");
        }
      })
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    load();
  }, []);

  const loadRazorpayScript = () =>
    new Promise<boolean>((resolve) => {
      if (typeof window !== "undefined" && window.Razorpay) return resolve(true);
      const script = document.createElement("script");
      script.src = "https://checkout.razorpay.com/v1/checkout.js";
      script.onload = () => resolve(true);
      script.onerror = () => resolve(false);
      document.body.appendChild(script);
    });

  const handleUpgrade = async (plan: PlanItem) => {
    setError("");
    setSuccess("");
    setBusyPlan(plan.code);
    try {
      const order = await apiFetch<{
        razorpayOrderId: string;
        amountPaise: number;
        currency: string;
        keyId: string;
        description: string;
        prefill: { name?: string; contact?: string; email?: string };
      }>("/subscription/create-order", {
        method: "POST",
        body: JSON.stringify({ planCode: plan.code }),
      });

      const loaded = await loadRazorpayScript();
      if (!loaded || !window.Razorpay) {
        throw new Error("Could not load Razorpay Checkout script. Check your internet connection.");
      }

      const rzp = new window.Razorpay({
        key: order.keyId,
        amount: order.amountPaise,
        currency: order.currency,
        name: "HostelFlow SaaS",
        description: order.description,
        order_id: order.razorpayOrderId,
        prefill: order.prefill,
        theme: { color: "#4f46e5" },
        handler: async (response: {
          razorpay_order_id: string;
          razorpay_payment_id: string;
          razorpay_signature: string;
        }) => {
          try {
            const verified = await apiFetch<{
              message: string;
              organisation: OrganisationInfo;
            }>("/subscription/verify", {
              method: "POST",
              body: JSON.stringify({
                razorpay_order_id: response.razorpay_order_id,
                razorpay_payment_id: response.razorpay_payment_id,
                razorpay_signature: response.razorpay_signature,
              }),
            });
            setSuccess(verified.message || `Upgraded to ${plan.name} Plan!`);
            load();
            onUpgraded?.(verified.organisation || null);
          } catch (verifyErr) {
            setError(
              verifyErr instanceof Error
                ? verifyErr.message
                : "Payment verification failed. Please contact support."
            );
          } finally {
            setBusyPlan(null);
          }
        },
        modal: {
          ondismiss: () => setBusyPlan(null),
        },
      });
      rzp.open();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not initiate subscription upgrade.");
      setBusyPlan(null);
    }
  };

  if (loading && !data) {
    return (
      <div className="bg-white rounded-xl border border-slate-200 p-10 flex items-center justify-center gap-2 text-sm text-slate-500">
        <Loader2 className="w-4 h-4 animate-spin" /> Loading subscription details...
      </div>
    );
  }

  const org = data?.organisation;
  const usage = data?.usage;
  const currentPlanCode = org?.planId?.code;

  return (
    <div className="space-y-6">
      {error && (
        <div className="p-3 bg-rose-50 border border-rose-200 text-rose-800 rounded-lg text-xs flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {success && (
        <div className="p-3 bg-emerald-50 border border-emerald-200 text-emerald-800 rounded-lg text-xs flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{success}</span>
        </div>
      )}

      {data && !data.razorpayConfigured && (
        <div className="p-3.5 bg-amber-50 border border-amber-200 text-amber-900 rounded-lg text-xs flex items-start gap-2.5">
          <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
          <div>
            <div className="font-semibold">Razorpay Test Mode Not Configured</div>
            <p className="mt-0.5 text-amber-800">
              Self-serve plan upgrades require verified Razorpay Test Mode keys (
              <code className="font-mono">RAZORPAY_KEY_ID</code>,{" "}
              <code className="font-mono">RAZORPAY_KEY_SECRET</code>,{" "}
              <code className="font-mono">RAZORPAY_WEBHOOK_SECRET</code>) in <code className="font-mono">.env</code>.
              No plan is ever upgraded without verified payment confirmation.
            </p>
          </div>
        </div>
      )}

      {/* Current Subscription Summary */}
      {org && usage && (
        <div className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <div className="flex items-center gap-2">
                <Crown className="w-5 h-5 text-indigo-600" />
                <h2 className="text-base font-bold text-slate-900">
                  {org.planId?.name || "Trial"} Plan
                </h2>
                <span className="px-2 py-0.5 rounded-full text-[10px] font-bold uppercase bg-indigo-50 text-indigo-700 border border-indigo-200">
                  {org.subscriptionStatus.replace("_", " ")}
                </span>
              </div>
              <p className="text-xs text-slate-500 mt-1">
                {data?.isExpired ? (
                  <span className="text-rose-600 font-semibold">
                    Expired on {formatDate(org.renewsAt)}
                  </span>
                ) : (
                  <>
                    Renews / expires on <strong>{formatDate(org.renewsAt)}</strong> (
                    <strong>{data?.daysRemaining ?? 0}</strong> day(s) remaining)
                  </>
                )}
              </p>
            </div>
            <div className="flex items-center gap-1.5 text-[11px] text-emerald-700 bg-emerald-50 border border-emerald-200 px-3 py-1.5 rounded-lg font-medium">
              <ShieldCheck className="w-3.5 h-3.5" />
              Separate from resident rent payments
            </div>
          </div>

          <div className="grid sm:grid-cols-2 gap-4 mt-5">
            <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200">
              <div className="flex justify-between text-xs font-medium text-slate-700 mb-1.5">
                <span>Hostels Used</span>
                <span>
                  {usage.hostelsCount} / {usage.hostelLimit === -1 ? "Unlimited" : usage.hostelLimit}
                </span>
              </div>
              <div className="w-full h-2 bg-slate-200 rounded-full overflow-hidden">
                <div
                  className={`h-full rounded-full ${usage.atHostelLimit ? "bg-amber-500" : "bg-indigo-600"}`}
                  style={{
                    width: `${
                      usage.hostelLimit === -1
                        ? 15
                        : Math.min(100, Math.round((usage.hostelsCount / Math.max(1, usage.hostelLimit)) * 100))
                    }%`,
                  }}
                />
              </div>
              {usage.atHostelLimit && (
                <p className="text-[11px] text-amber-700 mt-1.5 font-medium">
                  Hostel limit reached — upgrade below to add more hostels.
                </p>
              )}
            </div>

            <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200">
              <div className="flex justify-between text-xs font-medium text-slate-700 mb-1.5">
                <span>Beds Used</span>
                <span>
                  {usage.bedsCount} / {usage.effectiveBedLimit === -1 ? "Custom" : usage.effectiveBedLimit}
                </span>
              </div>
              <div className="w-full h-2 bg-slate-200 rounded-full overflow-hidden">
                <div
                  className={`h-full rounded-full ${usage.bedPercentUsed >= 90 ? "bg-rose-500" : "bg-indigo-600"}`}
                  style={{
                    width: `${usage.effectiveBedLimit === -1 ? 15 : Math.min(100, usage.bedPercentUsed)}%`,
                  }}
                />
              </div>
              {usage.bedPercentUsed >= 90 && usage.effectiveBedLimit !== -1 && (
                <p className="text-[11px] text-rose-700 mt-1.5 font-medium">
                  {usage.atBedLimit ? "Bed limit reached (100%)." : `Approaching bed limit (${usage.bedPercentUsed}%).`}
                </p>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Available SaaS Plans */}
      <div>
        <h3 className="text-sm font-bold text-slate-900 mb-3 flex items-center gap-2">
          <Sparkles className="w-4 h-4 text-indigo-600" /> Available Plans
        </h3>
        <div className="grid md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5 gap-4">
          {data?.plans.map((plan) => {
            const isCurrent = currentPlanCode === plan.code;
            const isGrowth = plan.code === "growth";
            const isTrial = plan.code === "trial";
            const isCustom = Boolean(plan.isCustomPricing || plan.priceMonthlyPaise === 0 && !isTrial);
            const isBusy = busyPlan === plan.code;

            return (
              <div
                key={plan._id}
                className={`rounded-xl border p-4 flex flex-col bg-white shadow-sm ${
                  isCurrent
                    ? "border-emerald-400 ring-1 ring-emerald-200"
                    : isGrowth
                    ? "border-indigo-400 ring-1 ring-indigo-100"
                    : "border-slate-200"
                }`}
              >
                <div className="flex items-center justify-between gap-2 mb-1">
                  <h4 className="font-bold text-slate-900 text-sm">{plan.name}</h4>
                  {isCurrent ? (
                    <span className="text-[10px] font-bold uppercase px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-700">
                      Current
                    </span>
                  ) : isGrowth ? (
                    <span className="text-[10px] font-bold uppercase px-2 py-0.5 rounded-full bg-indigo-100 text-indigo-700">
                      Popular
                    </span>
                  ) : null}
                </div>

                <div className="my-2">
                  {isCustom ? (
                    <span className="text-xl font-bold text-slate-900">
                      {plan.customPricingLabel || "Custom Quote"}
                    </span>
                  ) : isTrial ? (
                    <span className="text-xl font-bold text-slate-900">Free</span>
                  ) : (
                    <>
                      <span className="text-xl font-bold text-slate-900">
                        {formatINR(plan.priceMonthlyPaise)}
                      </span>
                      <span className="text-xs text-slate-500"> / mo</span>
                    </>
                  )}
                </div>

                <div className="text-xs text-slate-600 mb-3 space-y-0.5">
                  <div>
                    <strong>{plan.hostelLimit === -1 ? "Unlimited" : plan.hostelLimit}</strong> hostel(s)
                  </div>
                  <div>
                    <strong>{plan.bedLimit === -1 ? "750+" : plan.bedLimit}</strong> beds
                  </div>
                </div>

                <ul className="text-[11px] text-slate-600 space-y-1 flex-1 mb-4">
                  {plan.features.map((f, idx) => (
                    <li key={idx} className="flex items-start gap-1.5">
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0 mt-0.5" />
                      <span>{f}</span>
                    </li>
                  ))}
                </ul>

                {isCurrent ? (
                  <button
                    disabled
                    className="w-full py-2 rounded-lg text-xs font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200 cursor-default"
                  >
                    Active Plan
                  </button>
                ) : isTrial ? (
                  <button
                    disabled
                    className="w-full py-2 rounded-lg text-xs font-semibold bg-slate-100 text-slate-400 cursor-not-allowed"
                  >
                    Trial Only
                  </button>
                ) : isCustom ? (
                  <a
                    href="mailto:sales@hostelflow.in?subject=Enterprise%20Plan%20Enquiry"
                    className="w-full py-2 rounded-lg text-xs font-semibold text-center border border-slate-300 text-slate-700 hover:bg-slate-50"
                  >
                    Contact Sales
                  </a>
                ) : (
                  <button
                    disabled={Boolean(busyPlan) || !data.razorpayConfigured}
                    onClick={() => handleUpgrade(plan)}
                    className={`w-full py-2 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition ${
                      isGrowth
                        ? "bg-indigo-600 hover:bg-indigo-700 text-white"
                        : "bg-slate-900 hover:bg-slate-800 text-white"
                    } disabled:bg-slate-300 disabled:cursor-not-allowed`}
                  >
                    {isBusy ? (
                      <>
                        <Loader2 className="w-3.5 h-3.5 animate-spin" /> Processing...
                      </>
                    ) : (
                      <>
                        <CreditCard className="w-3.5 h-3.5" /> Upgrade to {plan.name}
                      </>
                    )}
                  </button>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* Subscription Payment History */}
      {data && data.orders.length > 0 && (
        <div className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm">
          <h3 className="text-sm font-bold text-slate-900 mb-3">Subscription Payment History</h3>
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead>
                <tr className="border-b text-slate-500 uppercase text-[10px]">
                  <th className="py-2 pr-4">Date</th>
                  <th className="py-2 pr-4">Plan</th>
                  <th className="py-2 pr-4">Amount</th>
                  <th className="py-2 pr-4">Order ID</th>
                  <th className="py-2">Status</th>
                </tr>
              </thead>
              <tbody>
                {data.orders.map((o) => (
                  <tr key={o._id} className="border-b last:border-0">
                    <td className="py-2 pr-4">{formatDate(o.capturedAt || o.createdAt)}</td>
                    <td className="py-2 pr-4 font-semibold">{o.planName}</td>
                    <td className="py-2 pr-4">{formatINR(o.amountPaise)}</td>
                    <td className="py-2 pr-4 font-mono text-[11px] text-slate-500">{o.razorpayOrderId}</td>
                    <td className="py-2">
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${
                          o.status === "captured"
                            ? "bg-emerald-50 text-emerald-700"
                            : o.status === "failed"
                            ? "bg-rose-50 text-rose-700"
                            : "bg-slate-100 text-slate-600"
                        }`}
                      >
                        {o.status}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
