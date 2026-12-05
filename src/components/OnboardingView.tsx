import React, { useState } from 'react';
import { Building2, CheckCircle2, LogOut } from 'lucide-react';
import { apiRequest } from '../lib/api';
import { useAuth } from '../context/AuthContext';

export const OnboardingView: React.FC = () => {
  const { profile, activeOrg, refreshWorkspace, signOut, notify } = useAuth();
  const [step, setStep] = useState<1 | 2>(activeOrg ? 2 : 1);
  const [busy, setBusy] = useState(false);

  const [orgForm, setOrgForm] = useState({
    name: '',
    currency: 'INR',
    timezone: 'Asia/Kolkata',
    financialYearStartMonth: 4,
    aiEnabled: true,
  });

  const [companyForm, setCompanyForm] = useState({
    name: '',
    gstin: '',
    pan: '',
    financialYear: '2025-26',
    currency: 'INR',
    timezone: 'Asia/Kolkata',
    address: '',
  });

  const [createdOrgId, setCreatedOrgId] = useState<number | null>(activeOrg?.organizationId ?? null);

  const handleCreateOrg = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const res = await apiRequest<{ organization: { id: number; name: string } }>('/api/organizations', {
        method: 'POST',
        body: orgForm,
      });
      setCreatedOrgId(res.organization.id);
      setCompanyForm((prev) => ({ ...prev, name: prev.name || res.organization.name }));
      await refreshWorkspace();
      notify(`Organization "${res.organization.name}" created with 14-day Professional trial`, 'success');
      setStep(2);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to create organization', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleCreateCompany = async (e: React.FormEvent) => {
    e.preventDefault();
    const targetOrgId = createdOrgId ?? activeOrg?.organizationId;
    if (!targetOrgId) return;
    setBusy(true);
    try {
      await apiRequest(`/api/organizations/${targetOrgId}/companies`, {
        method: 'POST',
        body: companyForm,
      });
      await refreshWorkspace();
      notify(`Company "${companyForm.name}" is ready for reconciliation`, 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to create company', 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col">
      <header className="h-16 bg-white border-b border-slate-200 px-6 flex items-center justify-between">
        <span className="text-lg font-bold tracking-tight text-slate-900">LedgerFlow</span>
        <div className="flex items-center gap-4 text-xs text-slate-600">
          <span>{profile?.email}</span>
          <button
            type="button"
            onClick={signOut}
            className="inline-flex items-center gap-1.5 text-slate-600 hover:text-slate-900 cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>Sign out</span>
          </button>
        </div>
      </header>

      <main className="flex-1 flex items-center justify-center p-6">
        <div className="w-full max-w-xl bg-white border border-slate-200 rounded-xl p-8">
          <div className="flex items-center gap-3 text-xs text-slate-500 mb-6">
            <span className={step === 1 ? 'font-semibold text-slate-900' : 'text-teal-700 font-medium'}>
              {step > 1 ? '1. Organization Created' : '1. Create Organization'}
            </span>
            <span>/</span>
            <span className={step === 2 ? 'font-semibold text-slate-900' : ''}>
              2. Add First Company Entity
            </span>
          </div>

          {step === 1 ? (
            <form onSubmit={handleCreateOrg} className="space-y-5">
              <div>
                <h1 className="text-2xl font-bold text-slate-900 mb-1">Set up your LedgerFlow Organization</h1>
                <p className="text-sm text-slate-600">
                  Your organization provides isolated multi-company storage, team RBAC permissions, and a 14-day free trial.
                </p>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Organization / Group Name *</label>
                <input
                  type="text"
                  required
                  value={orgForm.name}
                  onChange={(e) => setOrgForm({ ...orgForm, name: e.target.value })}
                  placeholder="e.g., Mehta & Associates CA Firm or Shakti Industries Group"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Base Currency</label>
                  <select
                    value={orgForm.currency}
                    onChange={(e) => setOrgForm({ ...orgForm, currency: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="INR">INR (₹)</option>
                    <option value="USD">USD ($)</option>
                    <option value="AED">AED</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Financial Year Start</label>
                  <select
                    value={orgForm.financialYearStartMonth}
                    onChange={(e) => setOrgForm({ ...orgForm, financialYearStartMonth: Number(e.target.value) })}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    <option value={4}>April (Indian FY)</option>
                    <option value={1}>January (Calendar)</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Timezone</label>
                  <select
                    value={orgForm.timezone}
                    onChange={(e) => setOrgForm({ ...orgForm, timezone: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="Asia/Kolkata">Asia/Kolkata (IST)</option>
                    <option value="UTC">UTC</option>
                  </select>
                </div>
              </div>

              <label className="flex items-start gap-3 p-3.5 bg-slate-50 border border-slate-200 rounded-lg cursor-pointer">
                <input
                  type="checkbox"
                  checked={orgForm.aiEnabled}
                  onChange={(e) => setOrgForm({ ...orgForm, aiEnabled: e.target.checked })}
                  className="mt-1 accent-teal-700"
                />
                <span className="text-xs text-slate-700 leading-relaxed">
                  <strong className="text-slate-900">Enable optional AI-assisted insights</strong> — explains complex
                  discrepancies, supports scanned PDF extraction, and drafts vendor follow-up emails. Never modifies books. Can be toggled off anytime in Settings.
                </span>
              </label>

              <button
                type="submit"
                disabled={busy}
                className="w-full py-2.5 px-4 text-sm font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors cursor-pointer disabled:opacity-60"
              >
                {busy ? 'Creating Organization...' : 'Continue to Company Setup'}
              </button>
            </form>
          ) : (
            <form onSubmit={handleCreateCompany} className="space-y-5">
              <div className="flex items-start gap-3">
                <Building2 className="w-6 h-6 text-teal-700 shrink-0 mt-0.5" />
                <div>
                  <h1 className="text-2xl font-bold text-slate-900 mb-1">Add Your First Company</h1>
                  <p className="text-sm text-slate-600">
                    Add GSTIN, PAN, and financial year details for audit-ready reconciliation reports. You can add unlimited companies later.
                  </p>
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Legal Company Name *</label>
                <input
                  type="text"
                  required
                  value={companyForm.name}
                  onChange={(e) => setCompanyForm({ ...companyForm, name: e.target.value })}
                  placeholder="Shakti Precision Manufacturing Pvt Ltd"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">GSTIN</label>
                  <input
                    type="text"
                    value={companyForm.gstin}
                    onChange={(e) => setCompanyForm({ ...companyForm, gstin: e.target.value.toUpperCase() })}
                    placeholder="27AABCS1429B1ZS"
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">PAN</label>
                  <input
                    type="text"
                    value={companyForm.pan}
                    onChange={(e) => setCompanyForm({ ...companyForm, pan: e.target.value.toUpperCase() })}
                    placeholder="AABCS1429B"
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Financial Year *</label>
                  <select
                    value={companyForm.financialYear}
                    onChange={(e) => setCompanyForm({ ...companyForm, financialYear: e.target.value })}
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="2025-26">2025-26</option>
                    <option value="2026-27">2026-27</option>
                    <option value="2024-25">2024-25</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Registered Office Address</label>
                <input
                  type="text"
                  value={companyForm.address}
                  onChange={(e) => setCompanyForm({ ...companyForm, address: e.target.value })}
                  placeholder="MIDC Bhosari, Pune, Maharashtra 411026"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>

              <button
                type="submit"
                disabled={busy}
                className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 text-sm font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg transition-colors cursor-pointer disabled:opacity-60"
              >
                <CheckCircle2 className="w-4 h-4" />
                <span>{busy ? 'Setting up workspace...' : 'Enter LedgerFlow Workspace'}</span>
              </button>
            </form>
          )}
        </div>
      </main>
    </div>
  );
};
