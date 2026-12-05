import React, { useCallback, useEffect, useState } from 'react';
import { Building2, Check, CreditCard, Plus, Shield, Users } from 'lucide-react';
import { apiRequest } from '../lib/api';
import { useAuth } from '../context/AuthContext';
import { formatCurrencyINR, formatIndianDate, humanizeRole } from '../lib/format';
import type { SubscriptionPlanItem } from '../types/ledgerflow';

interface MemberItem {
  id: number;
  userId: number | null;
  invitedEmail: string;
  fullName: string | null;
  role: string;
  status: string;
  createdAt: string;
}

interface BillingState {
  subscription: {
    id: number;
    planCode: string;
    billingCycle: 'MONTHLY' | 'ANNUAL';
    status: string;
    trialEndsAt: string | null;
    currentPeriodEnd: string;
    cancelAtPeriodEnd: boolean;
  } | null;
  plans: SubscriptionPlanItem[];
  payments: {
    id: number;
    invoiceNumber: string;
    planCode: string;
    billingCycle: string;
    amountInr: string;
    status: string;
    razorpaySignatureVerified: boolean;
    createdAt: string;
  }[];
  razorpayConfigured: boolean;
}

export const SettingsAndBillingView: React.FC<{ initialTab?: 'settings' | 'billing' }> = ({
  initialTab = 'settings',
}) => {
  const { activeOrg, companies, refreshWorkspace, notify } = useAuth();
  const [tab, setTab] = useState<'org' | 'companies' | 'team' | 'billing'>(
    initialTab === 'billing' ? 'billing' : 'org'
  );
  const [busy, setBusy] = useState(false);

  // Org settings state
  const [orgName, setOrgName] = useState(activeOrg?.organizationName || '');
  const [aiEnabled, setAiEnabled] = useState(activeOrg?.aiEnabled ?? true);
  const [retentionDays, setRetentionDays] = useState(activeOrg?.dataRetentionDays ?? 2555);
  const [currency, setCurrency] = useState(activeOrg?.currency || 'INR');
  const [timezone, setTimezone] = useState(activeOrg?.timezone || 'Asia/Kolkata');

  // Add company form
  const [compForm, setCompForm] = useState({
    name: '',
    gstin: '',
    pan: '',
    financialYear: '2025-26',
    address: '',
  });

  // Team members
  const [members, setMembers] = useState<MemberItem[]>([]);
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRole, setInviteRole] = useState<'ORG_ADMIN' | 'FINANCE_MANAGER' | 'ACCOUNTANT' | 'VIEWER'>('ACCOUNTANT');

  // Billing
  const [billing, setBilling] = useState<BillingState | null>(null);
  const [billingCycle, setBillingCycle] = useState<'MONTHLY' | 'ANNUAL'>('MONTHLY');

  useEffect(() => {
    setTab(initialTab === 'billing' ? 'billing' : 'org');
  }, [initialTab]);

  useEffect(() => {
    if (activeOrg) {
      setOrgName(activeOrg.organizationName);
      setAiEnabled(activeOrg.aiEnabled);
      setRetentionDays(activeOrg.dataRetentionDays);
      setCurrency(activeOrg.currency);
      setTimezone(activeOrg.timezone);
    }
  }, [activeOrg]);

  const loadExtra = useCallback(async () => {
    if (!activeOrg) return;
    try {
      const [memRes, billRes] = await Promise.all([
        apiRequest<{ members: MemberItem[] }>(`/api/organizations/${activeOrg.organizationId}/members`),
        apiRequest<BillingState>(`/api/organizations/${activeOrg.organizationId}/billing`),
      ]);
      setMembers(memRes.members);
      setBilling(billRes);
    } catch {
      // handled gracefully
    }
  }, [activeOrg]);

  useEffect(() => {
    void loadExtra();
  }, [loadExtra]);

  const handleSaveOrg = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeOrg) return;
    setBusy(true);
    try {
      await apiRequest(`/api/organizations/${activeOrg.organizationId}`, {
        method: 'PATCH',
        body: {
          name: orgName,
          aiEnabled,
          dataRetentionDays: Number(retentionDays),
          currency,
          timezone,
        },
      });
      await refreshWorkspace();
      notify('Organization settings saved', 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to update settings', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleAddCompany = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeOrg) return;
    setBusy(true);
    try {
      await apiRequest(`/api/organizations/${activeOrg.organizationId}/companies`, {
        method: 'POST',
        body: { ...compForm, currency, timezone },
      });
      setCompForm({ name: '', gstin: '', pan: '', financialYear: '2025-26', address: '' });
      await refreshWorkspace();
      notify('Company entity added', 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to create company', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeOrg) return;
    setBusy(true);
    try {
      await apiRequest(`/api/organizations/${activeOrg.organizationId}/members`, {
        method: 'POST',
        body: { email: inviteEmail, role: inviteRole },
      });
      setInviteEmail('');
      await loadExtra();
      notify(`Invitation created for ${inviteEmail}`, 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Invite failed', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleCheckout = async (planCode: 'STARTER' | 'PROFESSIONAL' | 'BUSINESS') => {
    if (!activeOrg) return;
    setBusy(true);
    try {
      const res = await apiRequest<{ message: string; payment: { invoiceNumber: string } }>(
        `/api/organizations/${activeOrg.organizationId}/billing/checkout`,
        {
          method: 'POST',
          body: { planCode, billingCycle },
        }
      );
      await loadExtra();
      notify(res.message, 'info');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Checkout failed', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleCancelToggle = async (cancel: boolean) => {
    if (!activeOrg) return;
    setBusy(true);
    try {
      await apiRequest(`/api/organizations/${activeOrg.organizationId}/billing/cancel`, {
        method: 'POST',
        body: { cancel },
      });
      await loadExtra();
      notify(cancel ? 'Subscription cancellation scheduled' : 'Subscription reactivated', 'info');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Action failed', 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-slate-900">
          {tab === 'billing' ? 'Subscription & Razorpay Billing' : 'Organization & Access Settings'}
        </h1>
        <p className="text-sm text-slate-500 mt-0.5">
          Manage companies, team roles, AI governance controls, Indian data retention policy, and INR billing plans.
        </p>
      </div>

      {/* Segmented Navigation */}
      <div className="inline-flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg">
        {[
          { id: 'org', label: 'Organization & AI', icon: Shield },
          { id: 'companies', label: `Companies (${companies.length})`, icon: Building2 },
          { id: 'team', label: `Team & Roles (${members.length})`, icon: Users },
          { id: 'billing', label: 'Subscription & Billing', icon: CreditCard },
        ].map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => setTab(item.id as typeof tab)}
            className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold rounded-md cursor-pointer whitespace-nowrap ${
              tab === item.id ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <item.icon className="w-3.5 h-3.5" />
            <span>{item.label}</span>
          </button>
        ))}
      </div>

      {tab === 'org' && (
        <form onSubmit={handleSaveOrg} className="bg-white border border-slate-200 rounded-lg p-6 max-w-2xl space-y-5">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Organization Name</label>
            <input
              type="text"
              value={orgName}
              onChange={(e) => setOrgName(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Base Currency</label>
              <select
                value={currency}
                onChange={(e) => setCurrency(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              >
                <option value="INR">INR (₹)</option>
                <option value="USD">USD ($)</option>
                <option value="AED">AED</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Timezone</label>
              <select
                value={timezone}
                onChange={(e) => setTimezone(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              >
                <option value="Asia/Kolkata">Asia/Kolkata (IST)</option>
                <option value="UTC">UTC</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Data Retention (Days)</label>
              <input
                type="number"
                min={90}
                max={3650}
                value={retentionDays}
                onChange={(e) => setRetentionDays(Number(e.target.value))}
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
              />
            </div>
          </div>

          <label className="flex items-start gap-3 p-4 bg-slate-50 border border-slate-200 rounded-lg cursor-pointer">
            <input
              type="checkbox"
              checked={aiEnabled}
              onChange={(e) => setAiEnabled(e.target.checked)}
              className="mt-1 accent-teal-700"
            />
            <div className="text-xs text-slate-700 leading-relaxed">
              <p className="font-semibold text-slate-900">Enable Optional AI-Assisted Accounting Co-Pilot</p>
              <p className="mt-0.5">
                Allows discrepancy root-cause explanations, scanned PDF OCR extraction, follow-up email drafting, and executive summaries. Turning this off disables all AI endpoints immediately for this organization.
              </p>
            </div>
          </label>

          <button
            type="submit"
            disabled={busy}
            className="px-5 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg cursor-pointer disabled:opacity-50"
          >
            {busy ? 'Saving...' : 'Save Organization Settings'}
          </button>
        </form>
      )}

      {tab === 'companies' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-7 bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 text-sm font-semibold text-slate-900">
              Registered Legal Entities ({companies.length})
            </div>
            <div className="divide-y divide-slate-100">
              {companies.map((c) => (
                <div key={c.id} className="px-5 py-3.5 flex items-center justify-between text-xs">
                  <div>
                    <p className="font-semibold text-slate-900">{c.name}</p>
                    <p className="text-[11px] font-mono text-slate-500 mt-0.5">
                      GSTIN: {c.gstin || 'N/A'} · PAN: {c.pan || 'N/A'} · FY {c.financialYear}
                    </p>
                  </div>
                  <span className="font-mono text-slate-500">{c.currency}</span>
                </div>
              ))}
            </div>
          </div>

          <form onSubmit={handleAddCompany} className="lg:col-span-5 bg-white border border-slate-200 rounded-lg p-5 space-y-4">
            <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-1.5">
              <Plus className="w-4 h-4" />
              <span>Add Company to Organization</span>
            </h3>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Company Name *</label>
              <input
                type="text"
                required
                value={compForm.name}
                onChange={(e) => setCompForm({ ...compForm, name: e.target.value })}
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">GSTIN</label>
                <input
                  type="text"
                  value={compForm.gstin}
                  onChange={(e) => setCompForm({ ...compForm, gstin: e.target.value.toUpperCase() })}
                  className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">PAN</label>
                <input
                  type="text"
                  value={compForm.pan}
                  onChange={(e) => setCompForm({ ...compForm, pan: e.target.value.toUpperCase() })}
                  className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg"
                />
              </div>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Financial Year</label>
              <select
                value={compForm.financialYear}
                onChange={(e) => setCompForm({ ...compForm, financialYear: e.target.value })}
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
              >
                <option value="2025-26">2025-26</option>
                <option value="2026-27">2026-27</option>
                <option value="2024-25">2024-25</option>
              </select>
            </div>
            <button
              type="submit"
              disabled={busy}
              className="w-full py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg cursor-pointer"
            >
              Add Company
            </button>
          </form>
        </div>
      )}

      {tab === 'team' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-7 bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 text-sm font-semibold text-slate-900">
              Organization Members & RBAC Roles
            </div>
            <div className="divide-y divide-slate-100">
              {members.map((m) => (
                <div key={m.id} className="px-5 py-3 flex items-center justify-between text-xs">
                  <div>
                    <p className="font-semibold text-slate-900">{m.fullName || m.invitedEmail}</p>
                    <p className="text-[11px] text-slate-500">
                      {m.invitedEmail} · {m.status}
                    </p>
                  </div>
                  <span className="font-mono text-slate-700">{humanizeRole(m.role)}</span>
                </div>
              ))}
            </div>
          </div>

          <form onSubmit={handleInvite} className="lg:col-span-5 bg-white border border-slate-200 rounded-lg p-5 space-y-4">
            <h3 className="text-sm font-semibold text-slate-900">Invite Team Member</h3>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Work Email *</label>
              <input
                type="email"
                required
                value={inviteEmail}
                onChange={(e) => setInviteEmail(e.target.value)}
                placeholder="accountant@company.in"
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Access Role</label>
              <select
                value={inviteRole}
                onChange={(e) => setInviteRole(e.target.value as typeof inviteRole)}
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
              >
                <option value="ORG_ADMIN">Organization Admin</option>
                <option value="FINANCE_MANAGER">Finance Manager</option>
                <option value="ACCOUNTANT">Accountant</option>
                <option value="VIEWER">Viewer (Read-Only Audit)</option>
              </select>
            </div>
            <button
              type="submit"
              disabled={busy}
              className="w-full py-2 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg cursor-pointer"
            >
              Send Role Invitation
            </button>
          </form>
        </div>
      )}

      {tab === 'billing' && billing && (
        <div className="space-y-6">
          {/* Active Subscription Banner */}
          <div className="bg-white border border-slate-200 rounded-lg p-5 flex flex-wrap items-center justify-between gap-4">
            <div>
              <p className="text-xs text-slate-500">Current Subscription</p>
              <p className="text-lg font-bold text-slate-900 mt-0.5">
                {billing.subscription?.planCode || 'NONE'} Plan · {billing.subscription?.status || 'INACTIVE'}
              </p>
              <p className="text-xs text-slate-500 font-mono mt-0.5">
                Cycle: {billing.subscription?.billingCycle || 'MONTHLY'} · Period ends{' '}
                {formatIndianDate(billing.subscription?.currentPeriodEnd)} · Razorpay Gateway:{' '}
                {billing.razorpayConfigured ? 'Configured' : 'Awaiting Server Secrets'}
              </p>
            </div>
            {billing.subscription && (
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleCancelToggle(!billing.subscription!.cancelAtPeriodEnd)}
                className="px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg cursor-pointer"
              >
                {billing.subscription.cancelAtPeriodEnd ? 'Resume Auto-Renewal' : 'Cancel Renewal'}
              </button>
            )}
          </div>

          {/* Billing Cycle Toggle + Plan Cards */}
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-900">Upgrade or Switch Plan (Razorpay Server-Verified)</h2>
            <div className="inline-flex p-1 bg-slate-200/80 rounded-lg text-xs">
              <button
                type="button"
                onClick={() => setBillingCycle('MONTHLY')}
                className={`px-3 py-1 rounded-md font-semibold cursor-pointer ${
                  billingCycle === 'MONTHLY' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
                }`}
              >
                Monthly
              </button>
              <button
                type="button"
                onClick={() => setBillingCycle('ANNUAL')}
                className={`px-3 py-1 rounded-md font-semibold cursor-pointer ${
                  billingCycle === 'ANNUAL' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
                }`}
              >
                Annual
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {billing.plans.map((p) => {
              const isCurrent = billing.subscription?.planCode === p.code;
              const price = billingCycle === 'ANNUAL' ? p.annualPriceInr : p.monthlyPriceInr;
              return (
                <div key={p.code} className="bg-white border border-slate-200 rounded-lg p-5 flex flex-col justify-between">
                  <div>
                    <p className="text-sm font-bold text-slate-900">{p.name}</p>
                    <p className="text-xs text-slate-500 mt-0.5">{p.audienceTagline}</p>
                    <p className="text-2xl font-bold font-mono tabular-nums text-slate-900 my-4">
                      {formatCurrencyINR(price).replace('.00', '')}
                      <span className="text-xs font-sans font-normal text-slate-500">
                        /{billingCycle === 'ANNUAL' ? 'yr' : 'mo'}
                      </span>
                    </p>
                    <ul className="space-y-2 text-xs text-slate-600 mb-6">
                      {p.featuresJson.map((f) => (
                        <li key={f} className="flex items-start gap-2">
                          <Check className="w-3.5 h-3.5 text-teal-700 shrink-0 mt-0.5" />
                          <span>{f}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleCheckout(p.code)}
                    className={`w-full py-2 text-xs font-semibold rounded-lg cursor-pointer ${
                      isCurrent
                        ? 'bg-slate-100 text-slate-800 hover:bg-slate-200'
                        : 'bg-slate-900 text-white hover:bg-slate-800'
                    }`}
                  >
                    {isCurrent ? 'Renew / Create Invoice' : `Select ${p.name}`}
                  </button>
                </div>
              );
            })}
          </div>

          {/* Payment & Invoice History */}
          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 text-sm font-semibold text-slate-900">
              Invoices & Razorpay Payment History
            </div>
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="px-4 py-2.5">Invoice #</th>
                  <th className="px-4 py-2.5">Plan / Cycle</th>
                  <th className="px-4 py-2.5 text-right">Amount</th>
                  <th className="px-4 py-2.5">Status</th>
                  <th className="px-4 py-2.5">Webhook / HMAC</th>
                  <th className="px-4 py-2.5">Date</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {billing.payments.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-6 text-center text-slate-500">
                      No invoices generated yet (currently on free trial).
                    </td>
                  </tr>
                ) : (
                  billing.payments.map((pay) => (
                    <tr key={pay.id}>
                      <td className="px-4 py-2.5 font-mono font-medium">{pay.invoiceNumber}</td>
                      <td className="px-4 py-2.5">{pay.planCode} · {pay.billingCycle}</td>
                      <td className="px-4 py-2.5 font-mono tabular-nums text-right">{formatCurrencyINR(pay.amountInr)}</td>
                      <td className="px-4 py-2.5 font-medium">{pay.status}</td>
                      <td className="px-4 py-2.5 font-mono text-[11px]">
                        {pay.razorpaySignatureVerified ? 'Verified' : 'Pending Verification'}
                      </td>
                      <td className="px-4 py-2.5 font-mono text-slate-500">{formatIndianDate(pay.createdAt)}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};
