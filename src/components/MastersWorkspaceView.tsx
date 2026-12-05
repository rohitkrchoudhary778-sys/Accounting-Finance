import React, { useCallback, useEffect, useState } from 'react';
import { ArrowUpRight, Plus, Trash2, Upload, X } from 'lucide-react';
import { apiRequest } from '../lib/api';
import { useAuth } from '../context/AuthContext';
import { formatCurrencyINR } from '../lib/format';
import type { ActiveNavSection } from '../types/ledgerflow';

interface MastersWorkspaceViewProps {
  mode: 'vendors' | 'customers' | 'banking' | 'branches';
  onOpenJob: (jobId: number) => void;
  onNavigate: (section: ActiveNavSection) => void;
}

interface MasterRow {
  id: number;
  name?: string;
  vendorCode?: string;
  customerCode?: string;
  code?: string;
  bankName?: string;
  accountNumberMasked?: string;
  ifscCode?: string;
  branchName?: string;
  accountType?: string;
  city?: string;
  isHeadOffice?: boolean;
  gstin?: string;
  contactPerson?: string;
  email?: string;
  phone?: string;
  openingBalance: string;
  closingBalance?: string;
  reconciliationCount: number;
  latestStatus: string;
  latestAccuracy: string | null;
  latestDiscrepancyAmount?: string;
  latestJobId: number | null;
}

const META = {
  vendors: {
    title: 'Vendor Reconciliation Workspace',
    subtitle: 'Manage GSTIN-tagged vendor masters, opening/closing balances, and accounts payable reconciliation runs.',
    endpoint: 'vendors',
    listKey: 'vendors',
    addLabel: 'Add Vendor',
  },
  customers: {
    title: 'Customer Reconciliation Workspace',
    subtitle: 'Track customer receivables, missing receipts, unadjusted credit notes, and customer-wise reconciliation reports.',
    endpoint: 'customers',
    listKey: 'customers',
    addLabel: 'Add Customer',
  },
  banking: {
    title: 'Bank Reconciliation (BRS) Workspace',
    subtitle: 'Manage current and cash-credit bank accounts, cash book vs bank passbook matching, and formal BRS statements.',
    endpoint: 'bank-accounts',
    listKey: 'bankAccounts',
    addLabel: 'Add Bank Account',
  },
  branches: {
    title: 'Branch & Intercompany Reconciliation',
    subtitle: 'Configure Head Office and branch units, reconcile stock and fund transfers, and isolate goods-in-transit variances.',
    endpoint: 'branches',
    listKey: 'branches',
    addLabel: 'Add Branch',
  },
} as const;

export const MastersWorkspaceView: React.FC<MastersWorkspaceViewProps> = ({
  mode,
  onOpenJob,
  onNavigate,
}) => {
  const { activeOrg, companies, activeCompanyId, notify } = useAuth();
  const [rows, setRows] = useState<MasterRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [showAdd, setShowAdd] = useState(false);
  const [saving, setSaving] = useState(false);

  const [form, setForm] = useState({
    companyId: activeCompanyId || companies[0]?.id || 0,
    code: '',
    name: '',
    gstin: '',
    contactPerson: '',
    email: '',
    phone: '',
    openingBalance: '0.00',
    closingBalance: '0.00',
    bankName: '',
    accountNumberMasked: '',
    ifscCode: '',
    branchName: '',
    accountType: 'CURRENT',
    city: '',
    isHeadOffice: false,
  });

  useEffect(() => {
    if (activeCompanyId) setForm((p) => ({ ...p, companyId: activeCompanyId }));
  }, [activeCompanyId]);

  const info = META[mode];

  const loadRows = useCallback(async () => {
    if (!activeOrg) return;
    setLoading(true);
    try {
      const qs = activeCompanyId ? `?companyId=${activeCompanyId}` : '';
      const res = await apiRequest<Record<string, MasterRow[]>>(
        `/api/organizations/${activeOrg.organizationId}/${info.endpoint}${qs}`
      );
      setRows(res[info.listKey] ?? []);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to load master records', 'error');
    } finally {
      setLoading(false);
    }
  }, [activeOrg, activeCompanyId, info.endpoint, info.listKey, notify]);

  useEffect(() => {
    void loadRows();
  }, [loadRows]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeOrg) return;
    setSaving(true);
    try {
      const targetCompId = Number(form.companyId || companies[0]?.id);
      let body: Record<string, unknown>;
      if (mode === 'banking') {
        body = {
          companyId: targetCompId,
          bankName: form.bankName,
          accountNumberMasked: form.accountNumberMasked,
          ifscCode: form.ifscCode,
          branchName: form.branchName,
          accountType: form.accountType,
          openingBalance: form.openingBalance,
          closingBalance: form.closingBalance,
        };
      } else if (mode === 'branches') {
        body = {
          companyId: targetCompId,
          code: form.code,
          name: form.name,
          city: form.city,
          gstin: form.gstin,
          isHeadOffice: form.isHeadOffice,
          openingBalance: form.openingBalance,
        };
      } else {
        body = {
          companyId: targetCompId,
          code: form.code,
          name: form.name,
          gstin: form.gstin,
          contactPerson: form.contactPerson,
          email: form.email,
          phone: form.phone,
          openingBalance: form.openingBalance,
          closingBalance: form.closingBalance,
        };
      }

      await apiRequest(`/api/organizations/${activeOrg.organizationId}/${info.endpoint}`, {
        method: 'POST',
        body,
      });
      setShowAdd(false);
      setForm({
        companyId: targetCompId,
        code: '',
        name: '',
        gstin: '',
        contactPerson: '',
        email: '',
        phone: '',
        openingBalance: '0.00',
        closingBalance: '0.00',
        bankName: '',
        accountNumberMasked: '',
        ifscCode: '',
        branchName: '',
        accountType: 'CURRENT',
        city: '',
        isHeadOffice: false,
      });
      await loadRows();
      notify(`${info.addLabel} saved successfully`, 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Save failed', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (id: number) => {
    if (!activeOrg) return;
    try {
      await apiRequest(`/api/organizations/${activeOrg.organizationId}/${info.endpoint}/${id}`, {
        method: 'DELETE',
      });
      await loadRows();
      notify('Record deleted', 'info');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Delete failed', 'error');
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">{info.title}</h1>
          <p className="text-sm text-slate-500 mt-0.5">{info.subtitle}</p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => onNavigate('import')}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg cursor-pointer"
          >
            <Upload className="w-3.5 h-3.5" />
            <span>Import Statement</span>
          </button>
          <button
            type="button"
            onClick={() => setShowAdd(true)}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>{info.addLabel}</span>
          </button>
        </div>
      </div>

      <div className="bg-white border border-slate-200 rounded-lg overflow-x-auto">
        <table className="w-full text-xs text-left">
          <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
            <tr>
              <th className="px-4 py-3 font-semibold">
                {mode === 'banking' ? 'Bank & Account' : 'Code / Name'}
              </th>
              <th className="px-4 py-3 font-semibold">
                {mode === 'banking' ? 'IFSC / Branch' : mode === 'branches' ? 'City / GSTIN' : 'GSTIN / Contact'}
              </th>
              <th className="px-4 py-3 font-semibold text-right">Opening Balance</th>
              <th className="px-4 py-3 font-semibold">Latest Status</th>
              <th className="px-4 py-3 font-semibold text-right">Runs</th>
              <th className="px-4 py-3 font-semibold text-right">Accuracy</th>
              <th className="px-4 py-3 font-semibold text-right">Action</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {loading ? (
              <tr>
                <td colSpan={7} className="px-4 py-8 text-center text-slate-500">Loading records...</td>
              </tr>
            ) : rows.length === 0 ? (
              <tr>
                <td colSpan={7} className="px-4 py-10 text-center text-slate-500">
                  No records added yet. Click &ldquo;{info.addLabel}&rdquo; to register your first master entity.
                </td>
              </tr>
            ) : (
              rows.map((r) => (
                <tr key={r.id} className="hover:bg-slate-50">
                  <td className="px-4 py-3">
                    <p className="font-semibold text-slate-900">
                      {mode === 'banking' ? r.bankName : r.name}
                      {r.isHeadOffice ? ' (Head Office)' : ''}
                    </p>
                    <p className="text-[11px] font-mono text-slate-500">
                      {mode === 'banking'
                        ? `${r.accountNumberMasked} · ${r.accountType}`
                        : r.vendorCode || r.customerCode || r.code}
                    </p>
                  </td>
                  <td className="px-4 py-3 text-slate-600">
                    {mode === 'banking' ? (
                      <>
                        <p className="font-mono">{r.ifscCode || '—'}</p>
                        <p className="text-[11px] text-slate-500">{r.branchName || '—'}</p>
                      </>
                    ) : (
                      <>
                        <p className="font-mono">{r.gstin || 'Unregistered'}</p>
                        <p className="text-[11px] text-slate-500">
                          {mode === 'branches' ? r.city || '—' : r.email || r.contactPerson || '—'}
                        </p>
                      </>
                    )}
                  </td>
                  <td className="px-4 py-3 font-mono tabular-nums text-right">
                    {formatCurrencyINR(r.openingBalance)}
                  </td>
                  <td className="px-4 py-3 font-medium">
                    <span
                      className={
                        r.latestStatus === 'COMPLETED'
                          ? 'text-emerald-700'
                          : r.latestStatus === 'IN_REVIEW'
                          ? 'text-amber-700'
                          : 'text-slate-500'
                      }
                    >
                      {r.latestStatus.replace(/_/g, ' ')}
                    </span>
                  </td>
                  <td className="px-4 py-3 font-mono tabular-nums text-right">{r.reconciliationCount}</td>
                  <td className="px-4 py-3 font-mono tabular-nums text-right font-semibold text-teal-700">
                    {r.latestAccuracy ? `${r.latestAccuracy}%` : '—'}
                  </td>
                  <td className="px-4 py-3 text-right">
                    <div className="inline-flex items-center gap-2">
                      {r.latestJobId ? (
                        <button
                          type="button"
                          onClick={() => onOpenJob(r.latestJobId!)}
                          className="inline-flex items-center gap-1 text-teal-700 hover:text-teal-900 font-semibold cursor-pointer"
                        >
                          <span>Latest Run</span>
                          <ArrowUpRight className="w-3.5 h-3.5" />
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => onNavigate('reconciliations')}
                          className="text-slate-700 hover:text-slate-900 font-medium cursor-pointer"
                        >
                          Reconcile
                        </button>
                      )}
                      {(mode === 'vendors' || mode === 'customers') && (
                        <button
                          type="button"
                          onClick={() => void handleDelete(r.id)}
                          className="p-1 text-slate-400 hover:text-red-700 cursor-pointer"
                          title="Delete master"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {/* Add Master Modal */}
      {showAdd && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
          <form
            onSubmit={handleCreate}
            className="bg-white border border-slate-200 rounded-xl w-full max-w-lg p-6 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-base font-bold text-slate-900">{info.addLabel}</h2>
              <button
                type="button"
                onClick={() => setShowAdd(false)}
                className="p-1 text-slate-500 hover:text-slate-900 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Company *</label>
              <select
                value={form.companyId}
                onChange={(e) => setForm({ ...form, companyId: Number(e.target.value) })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              >
                {companies.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>

            {mode === 'banking' ? (
              <>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Bank Name *</label>
                    <input
                      type="text"
                      required
                      value={form.bankName}
                      onChange={(e) => setForm({ ...form, bankName: e.target.value })}
                      placeholder="HDFC Bank Ltd"
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Masked Account No *</label>
                    <input
                      type="text"
                      required
                      value={form.accountNumberMasked}
                      onChange={(e) => setForm({ ...form, accountNumberMasked: e.target.value })}
                      placeholder="XXXX-4910"
                      className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                    />
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">IFSC Code</label>
                    <input
                      type="text"
                      value={form.ifscCode}
                      onChange={(e) => setForm({ ...form, ifscCode: e.target.value.toUpperCase() })}
                      placeholder="HDFC0000142"
                      className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Opening Balance (INR)</label>
                    <input
                      type="text"
                      value={form.openingBalance}
                      onChange={(e) => setForm({ ...form, openingBalance: e.target.value })}
                      className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                    />
                  </div>
                </div>
              </>
            ) : (
              <>
                <div className="grid grid-cols-3 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Code *</label>
                    <input
                      type="text"
                      required
                      value={form.code}
                      onChange={(e) => setForm({ ...form, code: e.target.value.toUpperCase() })}
                      placeholder={mode === 'vendors' ? 'VND-001' : mode === 'customers' ? 'CUST-001' : 'BR-PNQ'}
                      className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                    />
                  </div>
                  <div className="col-span-2">
                    <label className="block text-xs font-medium text-slate-700 mb-1">Name *</label>
                    <input
                      type="text"
                      required
                      value={form.name}
                      onChange={(e) => setForm({ ...form, name: e.target.value })}
                      placeholder={
                        mode === 'vendors'
                          ? 'Bharat Precision Castings Pvt Ltd'
                          : mode === 'customers'
                          ? 'Deccan Distributors LLP'
                          : 'Pune Plant Branch'
                      }
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                    />
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">GSTIN</label>
                    <input
                      type="text"
                      value={form.gstin}
                      onChange={(e) => setForm({ ...form, gstin: e.target.value.toUpperCase() })}
                      placeholder="27AABCB1234D1Z5"
                      className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Opening Balance (INR)</label>
                    <input
                      type="text"
                      value={form.openingBalance}
                      onChange={(e) => setForm({ ...form, openingBalance: e.target.value })}
                      className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                    />
                  </div>
                </div>
                {mode === 'branches' ? (
                  <div className="grid grid-cols-2 gap-3 items-center">
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">City</label>
                      <input
                        type="text"
                        value={form.city}
                        onChange={(e) => setForm({ ...form, city: e.target.value })}
                        placeholder="Pune"
                        className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                      />
                    </div>
                    <label className="flex items-center gap-2 text-xs text-slate-700 mt-5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={form.isHeadOffice}
                        onChange={(e) => setForm({ ...form, isHeadOffice: e.target.checked })}
                        className="accent-teal-700"
                      />
                      <span>Designate as Head Office</span>
                    </label>
                  </div>
                ) : (
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">Contact Email</label>
                      <input
                        type="email"
                        value={form.email}
                        onChange={(e) => setForm({ ...form, email: e.target.value })}
                        placeholder="accounts@party.in"
                        className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">Phone</label>
                      <input
                        type="text"
                        value={form.phone}
                        onChange={(e) => setForm({ ...form, phone: e.target.value })}
                        placeholder="+91 98200 11223"
                        className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                      />
                    </div>
                  </div>
                )}
              </>
            )}

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowAdd(false)}
                className="px-4 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-lg cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="px-4 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg cursor-pointer disabled:opacity-50"
              >
                {saving ? 'Saving...' : 'Save Record'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
