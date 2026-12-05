import React, { useCallback, useEffect, useState } from 'react';
import { RefreshCw, Save, ShieldAlert } from 'lucide-react';
import { apiRequest } from '../lib/api';
import { useAuth } from '../context/AuthContext';
import { formatCurrencyINR, formatIndianDate } from '../lib/format';
import type { SubscriptionPlanItem } from '../types/ledgerflow';

interface AdminOverview {
  metrics: {
    totalOrganizations: number;
    totalUsers: number;
    activeSubscriptions: number;
    trialingSubscriptions: number;
    cancelledSubscriptions: number;
    monthlyRecurringRevenueInr: string;
    totalReconciliationsProcessed: number;
    totalDemoRequests: number;
  };
  systemHealth: {
    databaseConnected: boolean;
    aiServiceConfigured: boolean;
    razorpayConfigured: boolean;
    uptimeSeconds: number;
  };
}

interface AdminOrg {
  id: number;
  name: string;
  slug: string;
  currency: string;
  aiEnabled: boolean;
  dataRetentionDays: number;
  memberCount: number;
  planCode: string;
  subscriptionStatus: string;
  createdAt: string;
}

interface AdminUser {
  id: number;
  email: string;
  fullName: string;
  isSuperAdmin: boolean;
  createdAt: string;
}

export const SuperAdminView: React.FC = () => {
  const { notify } = useAuth();
  const [overview, setOverview] = useState<AdminOverview | null>(null);
  const [orgs, setOrgs] = useState<AdminOrg[]>([]);
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [plans, setPlans] = useState<SubscriptionPlanItem[]>([]);
  const [auditLogs, setAuditLogs] = useState<{ id: number; actorEmail: string; action: string; summary: string; createdAt: string }[]>([]);
  const [loading, setLoading] = useState(true);
  const [savingPlan, setSavingPlan] = useState<string | null>(null);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [ov, oRes, uRes, pRes, aRes] = await Promise.all([
        apiRequest<AdminOverview>('/api/admin/overview'),
        apiRequest<{ organizations: AdminOrg[] }>('/api/admin/organizations'),
        apiRequest<{ users: AdminUser[] }>('/api/admin/users'),
        apiRequest<{ plans: SubscriptionPlanItem[] }>('/api/admin/plans'),
        apiRequest<{ auditLogs: { id: number; actorEmail: string; action: string; summary: string; createdAt: string }[] }>('/api/admin/audit-logs'),
      ]);
      setOverview(ov);
      setOrgs(oRes.organizations);
      setUsers(uRes.users);
      setPlans(pRes.plans);
      setAuditLogs(aRes.auditLogs);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to load Super Admin console', 'error');
    } finally {
      setLoading(false);
    }
  }, [notify]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const handleSavePlan = async (plan: SubscriptionPlanItem) => {
    setSavingPlan(plan.code);
    try {
      await apiRequest(`/api/admin/plans/${plan.code}`, {
        method: 'PATCH',
        body: {
          monthlyPriceInr: plan.monthlyPriceInr,
          annualPriceInr: plan.annualPriceInr,
          maxCompanies: Number(plan.maxCompanies),
          maxUsers: Number(plan.maxUsers),
          maxReconciliationsPerMonth: Number(plan.maxReconciliationsPerMonth),
        },
      });
      notify(`Updated ${plan.name} plan configuration`, 'success');
      await loadAll();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to update plan', 'error');
    } finally {
      setSavingPlan(null);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <p className="text-xs font-semibold text-red-700 flex items-center gap-1.5">
            <ShieldAlert className="w-3.5 h-3.5" />
            <span>Isolated Platform Governance Console</span>
          </p>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 mt-0.5">Super Admin Panel</h1>
          <p className="text-sm text-slate-500">
            Tenant subscriptions, platform MRR, plan pricing limits, and governance logs (customer accounting ledgers are strictly isolated).
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadAll()}
          className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-white border border-slate-300 rounded-lg cursor-pointer"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          <span>Refresh</span>
        </button>
      </div>

      {/* Platform KPI Strip */}
      <div className="grid grid-cols-2 md:grid-cols-4 xl:grid-cols-6 gap-3">
        {[
          { label: 'Registered Orgs', value: String(overview?.metrics.totalOrganizations ?? 0) },
          { label: 'Total Users', value: String(overview?.metrics.totalUsers ?? 0) },
          { label: 'Active Paid Subs', value: String(overview?.metrics.activeSubscriptions ?? 0) },
          { label: 'Trialing / Cancelled', value: `${overview?.metrics.trialingSubscriptions ?? 0} / ${overview?.metrics.cancelledSubscriptions ?? 0}` },
          { label: 'Platform MRR', value: formatCurrencyINR(overview?.metrics.monthlyRecurringRevenueInr ?? '0') },
          { label: 'Jobs Processed', value: String(overview?.metrics.totalReconciliationsProcessed ?? 0) },
        ].map((k) => (
          <div key={k.label} className="bg-white border border-slate-200 rounded-lg p-4">
            <p className="text-xs text-slate-500">{k.label}</p>
            <p className="text-lg font-bold font-mono tabular-nums text-slate-900 mt-1">{k.value}</p>
          </div>
        ))}
      </div>

      {/* Configurable Subscription Plans */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 text-sm font-semibold text-slate-900">
          Subscription Plan Pricing & Feature Limits
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
              <tr>
                <th className="px-4 py-2.5">Plan</th>
                <th className="px-4 py-2.5">Monthly (₹)</th>
                <th className="px-4 py-2.5">Annual (₹)</th>
                <th className="px-4 py-2.5">Max Companies</th>
                <th className="px-4 py-2.5">Max Users</th>
                <th className="px-4 py-2.5">Max Recons/Mo</th>
                <th className="px-4 py-2.5 text-right">Save</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {plans.map((p, idx) => (
                <tr key={p.code}>
                  <td className="px-4 py-2.5 font-semibold text-slate-900">{p.name} ({p.code})</td>
                  <td className="px-4 py-2.5">
                    <input
                      type="text"
                      value={p.monthlyPriceInr}
                      onChange={(e) => {
                        const copy = [...plans];
                        copy[idx] = { ...p, monthlyPriceInr: e.target.value };
                        setPlans(copy);
                      }}
                      className="w-24 px-2 py-1 font-mono border border-slate-300 rounded"
                    />
                  </td>
                  <td className="px-4 py-2.5">
                    <input
                      type="text"
                      value={p.annualPriceInr}
                      onChange={(e) => {
                        const copy = [...plans];
                        copy[idx] = { ...p, annualPriceInr: e.target.value };
                        setPlans(copy);
                      }}
                      className="w-24 px-2 py-1 font-mono border border-slate-300 rounded"
                    />
                  </td>
                  <td className="px-4 py-2.5">
                    <input
                      type="number"
                      value={p.maxCompanies}
                      onChange={(e) => {
                        const copy = [...plans];
                        copy[idx] = { ...p, maxCompanies: Number(e.target.value) };
                        setPlans(copy);
                      }}
                      className="w-20 px-2 py-1 font-mono border border-slate-300 rounded"
                    />
                  </td>
                  <td className="px-4 py-2.5">
                    <input
                      type="number"
                      value={p.maxUsers}
                      onChange={(e) => {
                        const copy = [...plans];
                        copy[idx] = { ...p, maxUsers: Number(e.target.value) };
                        setPlans(copy);
                      }}
                      className="w-20 px-2 py-1 font-mono border border-slate-300 rounded"
                    />
                  </td>
                  <td className="px-4 py-2.5">
                    <input
                      type="number"
                      value={p.maxReconciliationsPerMonth}
                      onChange={(e) => {
                        const copy = [...plans];
                        copy[idx] = { ...p, maxReconciliationsPerMonth: Number(e.target.value) };
                        setPlans(copy);
                      }}
                      className="w-24 px-2 py-1 font-mono border border-slate-300 rounded"
                    />
                  </td>
                  <td className="px-4 py-2.5 text-right">
                    <button
                      type="button"
                      disabled={savingPlan === p.code}
                      onClick={() => void handleSavePlan(p)}
                      className="inline-flex items-center gap-1 px-3 py-1 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded cursor-pointer"
                    >
                      <Save className="w-3 h-3" />
                      <span>{savingPlan === p.code ? '...' : 'Save'}</span>
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Organizations & Users */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 text-sm font-semibold text-slate-900">
            Tenant Organizations ({orgs.length})
          </div>
          <div className="divide-y divide-slate-100 max-h-80 overflow-y-auto">
            {orgs.map((o) => (
              <div key={o.id} className="px-5 py-3 flex items-center justify-between text-xs">
                <div>
                  <p className="font-semibold text-slate-900">{o.name}</p>
                  <p className="text-[11px] font-mono text-slate-500">
                    {o.memberCount} members · AI {o.aiEnabled ? 'ON' : 'OFF'} · {formatIndianDate(o.createdAt)}
                  </p>
                </div>
                <div className="text-right font-mono">
                  <p className="font-semibold text-slate-900">{o.planCode}</p>
                  <p className="text-[11px] text-slate-500">{o.subscriptionStatus}</p>
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 text-sm font-semibold text-slate-900">
            Platform Audit Logs ({auditLogs.length})
          </div>
          <div className="divide-y divide-slate-100 max-h-80 overflow-y-auto">
            {auditLogs.slice(0, 30).map((a) => (
              <div key={a.id} className="px-5 py-2.5 text-xs">
                <div className="flex justify-between font-mono text-[11px] text-slate-500">
                  <span>{a.actorEmail}</span>
                  <span>{a.createdAt.slice(0, 16).replace('T', ' ')}</span>
                </div>
                <p className="text-slate-800 mt-0.5">{a.summary}</p>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Platform Users Directory */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 text-sm font-semibold text-slate-900">
          Registered Platform Users ({users.length})
        </div>
        <div className="divide-y divide-slate-100 max-h-64 overflow-y-auto">
          {users.map((u) => (
            <div key={u.id} className="px-5 py-2.5 flex items-center justify-between text-xs">
              <div>
                <span className="font-semibold text-slate-900">{u.fullName || u.email}</span>
                <span className="text-slate-500 ml-2">{u.email}</span>
              </div>
              <span className="font-mono text-[11px] text-slate-500">
                {u.isSuperAdmin ? 'Super Admin' : 'Tenant User'} · Joined {formatIndianDate(u.createdAt)}
              </span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
