import React, { useCallback, useEffect, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { ArrowUpRight, Download, FileSpreadsheet, GitCompareArrows, RefreshCw, Upload } from 'lucide-react';
import { apiDownloadFile, apiRequest } from '../lib/api';
import { useAuth } from '../context/AuthContext';
import { formatCurrencyINR, formatIndianDate, humanizeCategory } from '../lib/format';
import type { ActiveNavSection, DiscrepancyItem, ReconciliationJob } from '../types/ledgerflow';

interface DashboardData {
  summary: {
    totalReconciliations: number;
    completedReconciliations: number;
    pendingReconciliations: number;
    unmatchedTransactions: number;
    totalDiscrepancyAmount: string;
    totalMatchedTransactions: number;
    totalMatchedAmount: string;
    reconciliationAccuracyPercent: string;
  };
  charts: {
    monthlyActivity: {
      month: string;
      reconciliations: number;
      matched: number;
      unmatched: number;
      discrepancyAmount: number;
    }[];
    matchedVsUnmatched: { name: string; value: number }[];
    vendorDiscrepancies: { vendor: string; discrepancyAmount: number; unmatchedCount: number }[];
    companyPerformance: { company: string; jobs: number; accuracy: number }[];
  };
  recentActivity: {
    recentUploads: {
      id: number;
      originalFileName: string;
      fileType: string;
      datasetKind: string;
      validRowCount: number;
      errorRowCount: number;
      createdAt: string;
    }[];
    recentReconciliations: ReconciliationJob[];
    pendingReviews: ReconciliationJob[];
    recentDiscrepancies: DiscrepancyItem[];
  };
}

interface SampleItem {
  key: string;
  title: string;
  scope: string;
  kind: string;
  format: string;
  fileName: string;
  description: string;
  openingBalance: string;
}

interface DashboardViewProps {
  onNavigate: (section: ActiveNavSection) => void;
  onOpenJob: (jobId: number) => void;
}

export const DashboardView: React.FC<DashboardViewProps> = ({ onNavigate, onOpenJob }) => {
  const { activeOrg, companies, activeCompanyId, notify } = useAuth();
  const [companyFilter, setCompanyFilter] = useState<string>(activeCompanyId ? String(activeCompanyId) : 'ALL');
  const [fyFilter, setFyFilter] = useState<string>('ALL');
  const [typeFilter, setTypeFilter] = useState<string>('ALL');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');

  const [data, setData] = useState<DashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [samples, setSamples] = useState<SampleItem[]>([]);
  const [downloadingKey, setDownloadingKey] = useState<string | null>(null);

  const loadDashboard = useCallback(async () => {
    if (!activeOrg) return;
    setLoading(true);
    try {
      const qs = new URLSearchParams();
      if (companyFilter !== 'ALL') qs.set('companyId', companyFilter);
      if (fyFilter !== 'ALL') qs.set('financialYear', fyFilter);
      if (typeFilter !== 'ALL') qs.set('type', typeFilter);
      if (statusFilter !== 'ALL') qs.set('status', statusFilter);

      const res = await apiRequest<DashboardData>(
        `/api/organizations/${activeOrg.organizationId}/dashboard?${qs.toString()}`
      );
      setData(res);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to load dashboard', 'error');
    } finally {
      setLoading(false);
    }
  }, [activeOrg, companyFilter, fyFilter, typeFilter, statusFilter, notify]);

  useEffect(() => {
    void loadDashboard();
  }, [loadDashboard]);

  useEffect(() => {
    apiRequest<{ samples: SampleItem[] }>('/api/samples/catalog', { skipAuth: true })
      .then((res) => setSamples(res.samples))
      .catch(() => {});
  }, []);

  const handleDownloadSample = async (sample: SampleItem) => {
    setDownloadingKey(sample.key);
    try {
      await apiDownloadFile(`/api/samples/download/${sample.key}`, sample.fileName, true);
      notify(`Downloaded ${sample.fileName}`, 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Sample download failed', 'error');
    } finally {
      setDownloadingKey(null);
    }
  };

  const s = data?.summary;

  return (
    <div className="space-y-6">
      {/* Header & Filters */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">Financial Reconciliation Overview</h1>
          <p className="text-sm text-slate-500 mt-0.5">
            Live metrics computed exclusively from stored PostgreSQL datasets and reconciliation runs.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Filter by Company"
            value={companyFilter}
            onChange={(e) => setCompanyFilter(e.target.value)}
            className="px-3 py-1.5 text-xs font-medium bg-white border border-slate-300 rounded-lg text-slate-700"
          >
            <option value="ALL">All Companies</option>
            {companies.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by Financial Year"
            value={fyFilter}
            onChange={(e) => setFyFilter(e.target.value)}
            className="px-3 py-1.5 text-xs font-medium bg-white border border-slate-300 rounded-lg text-slate-700"
          >
            <option value="ALL">All FYs</option>
            <option value="2025-26">FY 2025-26</option>
            <option value="2026-27">FY 2026-27</option>
            <option value="2024-25">FY 2024-25</option>
          </select>

          <select
            aria-label="Filter by Type"
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value)}
            className="px-3 py-1.5 text-xs font-medium bg-white border border-slate-300 rounded-lg text-slate-700"
          >
            <option value="ALL">All Types</option>
            <option value="VENDOR">Vendor</option>
            <option value="CUSTOMER">Customer</option>
            <option value="BANK">Bank BRS</option>
            <option value="BRANCH">Branch</option>
          </select>

          <select
            aria-label="Filter by Status"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="px-3 py-1.5 text-xs font-medium bg-white border border-slate-300 rounded-lg text-slate-700"
          >
            <option value="ALL">All Statuses</option>
            <option value="COMPLETED">Completed</option>
            <option value="IN_REVIEW">In Review</option>
          </select>

          <button
            type="button"
            onClick={() => void loadDashboard()}
            className="p-2 text-slate-600 hover:text-slate-900 bg-white border border-slate-300 rounded-lg cursor-pointer"
            title="Refresh metrics"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {/* 7 Real KPI Summary Strip */}
      <div className="grid grid-cols-2 md:grid-cols-4 xl:grid-cols-7 gap-3">
        {[
          { label: 'Total Reconciliations', value: s ? String(s.totalReconciliations) : '0', tone: 'text-slate-900' },
          { label: 'Completed', value: s ? String(s.completedReconciliations) : '0', tone: 'text-emerald-700' },
          { label: 'Pending Review', value: s ? String(s.pendingReconciliations) : '0', tone: 'text-amber-700' },
          { label: 'Matched Entries', value: s ? String(s.totalMatchedTransactions) : '0', tone: 'text-slate-900' },
          { label: 'Unmatched Entries', value: s ? String(s.unmatchedTransactions) : '0', tone: 'text-red-700' },
          {
            label: 'Total Discrepancy',
            value: s ? formatCurrencyINR(s.totalDiscrepancyAmount) : '₹0.00',
            tone: 'text-red-700',
          },
          {
            label: 'Accuracy Rate',
            value: s ? `${s.reconciliationAccuracyPercent}%` : '0.00%',
            tone: 'text-teal-700',
          },
        ].map((kpi) => (
          <div key={kpi.label} className="bg-white border border-slate-200 rounded-lg p-4">
            <p className="text-xs text-slate-500 truncate">{kpi.label}</p>
            <p className={`text-lg font-bold font-mono tabular-nums mt-1.5 truncate ${kpi.tone}`}>
              {loading ? '...' : kpi.value}
            </p>
          </div>
        ))}
      </div>

      {/* Clean-Slate Quick Start Banner when 0 Reconciliations exist */}
      {!loading && s && s.totalReconciliations === 0 && (
        <div className="bg-white border border-slate-200 rounded-lg p-6 flex flex-col lg:flex-row lg:items-center justify-between gap-6">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Your workspace is ready — zero fabricated statistics shown
            </h2>
            <p className="text-sm text-slate-600 mt-1 max-w-2xl">
              Upload an internal ledger (Excel/CSV/PDF) and an external counterparty or bank statement,
              or download one of the realistic Indian accounting sample packs below to test the full 9-step
              import, weighted matching engine, discrepancy workflow, and Excel/PDF exports.
            </p>
          </div>
          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={() => onNavigate('import')}
              className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg cursor-pointer whitespace-nowrap"
            >
              <Upload className="w-4 h-4" />
              <span>Import Statements</span>
            </button>
            <button
              type="button"
              onClick={() => onNavigate('reconciliations')}
              className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold text-slate-800 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg cursor-pointer whitespace-nowrap"
            >
              <GitCompareArrows className="w-4 h-4" />
              <span>Run Reconciliation</span>
            </button>
          </div>
        </div>
      )}

      {/* Charts Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-7 bg-white border border-slate-200 rounded-lg p-5">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">Monthly Reconciliation Activity & Discrepancy Trend</h3>
              <p className="text-xs text-slate-500">Matched vs unmatched transactions grouped by month</p>
            </div>
          </div>
          <div className="h-64">
            {data && data.charts.monthlyActivity.length > 0 ? (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={data.charts.monthlyActivity}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                  <XAxis dataKey="month" tick={{ fontSize: 11, fill: '#64748B' }} />
                  <YAxis tick={{ fontSize: 11, fill: '#64748B' }} />
                  <Tooltip />
                  <Bar dataKey="matched" name="Matched" fill="#0D9488" radius={[4, 4, 0, 0]} />
                  <Bar dataKey="unmatched" name="Unmatched" fill="#DC2626" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            ) : (
              <div className="h-full flex items-center justify-center text-xs text-slate-500">
                Run your first reconciliation to populate monthly activity analytics.
              </div>
            )}
          </div>
        </div>

        <div className="lg:col-span-5 bg-white border border-slate-200 rounded-lg p-5">
          <div className="mb-4">
            <h3 className="text-sm font-semibold text-slate-900">Matched vs Unmatched Distribution</h3>
            <p className="text-xs text-slate-500">Across filtered reconciliation runs</p>
          </div>
          <div className="h-64">
            {data && (s?.totalMatchedTransactions || 0) + (s?.unmatchedTransactions || 0) > 0 ? (
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie
                    data={data.charts.matchedVsUnmatched}
                    dataKey="value"
                    nameKey="name"
                    cx="50%"
                    cy="50%"
                    innerRadius={56}
                    outerRadius={88}
                    paddingAngle={2}
                  >
                    <Cell fill="#0D9488" />
                    <Cell fill="#DC2626" />
                  </Pie>
                  <Tooltip />
                </PieChart>
              </ResponsiveContainer>
            ) : (
              <div className="h-full flex items-center justify-center text-xs text-slate-500">
                No matched or unmatched transactions recorded yet.
              </div>
            )}
          </div>
        </div>

        <div className="lg:col-span-6 bg-white border border-slate-200 rounded-lg p-5">
          <h3 className="text-sm font-semibold text-slate-900 mb-1">Vendor-wise Discrepancies (INR)</h3>
          <p className="text-xs text-slate-500 mb-4">Top vendors by unresolved variance amount</p>
          <div className="h-56">
            {data && data.charts.vendorDiscrepancies.length > 0 ? (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={data.charts.vendorDiscrepancies} layout="vertical">
                  <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                  <XAxis type="number" tick={{ fontSize: 11, fill: '#64748B' }} />
                  <YAxis type="category" dataKey="vendor" width={120} tick={{ fontSize: 11, fill: '#334155' }} />
                  <Tooltip />
                  <Bar dataKey="discrepancyAmount" name="Discrepancy (₹)" fill="#0F172A" radius={[0, 4, 4, 0]} />
                </BarChart>
              </ResponsiveContainer>
            ) : (
              <div className="h-full flex items-center justify-center text-xs text-slate-500">
                Vendor discrepancy breakdown will appear after linking a vendor reconciliation.
              </div>
            )}
          </div>
        </div>

        <div className="lg:col-span-6 bg-white border border-slate-200 rounded-lg p-5">
          <h3 className="text-sm font-semibold text-slate-900 mb-1">Company-wise Reconciliation Accuracy (%)</h3>
          <p className="text-xs text-slate-500 mb-4">Performance comparison across legal entities</p>
          <div className="h-56">
            {data && data.charts.companyPerformance.some((c) => c.jobs > 0) ? (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={data.charts.companyPerformance}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                  <XAxis dataKey="company" tick={{ fontSize: 11, fill: '#64748B' }} />
                  <YAxis domain={[0, 100]} tick={{ fontSize: 11, fill: '#64748B' }} />
                  <Tooltip />
                  <Bar dataKey="accuracy" name="Accuracy %" fill="#0284C7" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            ) : (
              <div className="h-full flex items-center justify-center text-xs text-slate-500">
                Company accuracy bars populate automatically as jobs complete.
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Recent Activity: Reconciliations, Uploads, Discrepancies */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <div className="flex items-center justify-between mb-4">
            <h3 className="text-sm font-semibold text-slate-900">Recent Reconciliations</h3>
            <button
              type="button"
              onClick={() => onNavigate('reconciliations')}
              className="text-xs font-medium text-teal-700 hover:text-teal-800 cursor-pointer"
            >
              View all
            </button>
          </div>
          {data && data.recentActivity.recentReconciliations.length > 0 ? (
            <div className="divide-y divide-slate-100">
              {data.recentActivity.recentReconciliations.map((job) => (
                <button
                  key={job.id}
                  type="button"
                  onClick={() => onOpenJob(job.id)}
                  className="w-full py-2.5 flex items-center justify-between gap-2 text-left hover:bg-slate-50 px-1 rounded cursor-pointer"
                >
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-slate-900 truncate">{job.name}</p>
                    <p className="text-[11px] text-slate-500 font-mono">
                      {job.referenceCode} · {job.reconciliationType} · {job.status}
                    </p>
                  </div>
                  <div className="text-right shrink-0">
                    <p className="text-xs font-mono tabular-nums font-semibold text-teal-700">
                      {job.accuracyPercent}%
                    </p>
                    <ArrowUpRight className="w-3.5 h-3.5 text-slate-400 ml-auto" />
                  </div>
                </button>
              ))}
            </div>
          ) : (
            <p className="text-xs text-slate-500 py-6 text-center">No reconciliation jobs executed yet.</p>
          )}
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <div className="flex items-center justify-between mb-4">
            <h3 className="text-sm font-semibold text-slate-900">Recently Uploaded Files</h3>
            <button
              type="button"
              onClick={() => onNavigate('import')}
              className="text-xs font-medium text-teal-700 hover:text-teal-800 cursor-pointer"
            >
              Upload file
            </button>
          </div>
          {data && data.recentActivity.recentUploads.length > 0 ? (
            <div className="divide-y divide-slate-100">
              {data.recentActivity.recentUploads.map((u) => (
                <div key={u.id} className="py-2.5 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-xs font-medium text-slate-900 truncate">{u.originalFileName}</p>
                    <p className="text-[11px] text-slate-500">
                      {u.fileType} · {u.datasetKind === 'INTERNAL_LEDGER' ? 'Internal' : 'External'} · {u.validRowCount} rows
                    </p>
                  </div>
                  <span className="text-[11px] font-mono text-slate-500 shrink-0">
                    {formatIndianDate(u.createdAt)}
                  </span>
                </div>
              ))}
            </div>
          ) : (
            <p className="text-xs text-slate-500 py-6 text-center">No files imported yet.</p>
          )}
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <div className="flex items-center justify-between mb-4">
            <h3 className="text-sm font-semibold text-slate-900">Recent Discrepancies</h3>
            <button
              type="button"
              onClick={() => onNavigate('discrepancies')}
              className="text-xs font-medium text-teal-700 hover:text-teal-800 cursor-pointer"
            >
              Manage all
            </button>
          </div>
          {data && data.recentActivity.recentDiscrepancies.length > 0 ? (
            <div className="divide-y divide-slate-100">
              {data.recentActivity.recentDiscrepancies.slice(0, 6).map((d) => (
                <div key={d.id} className="py-2.5 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-xs font-medium text-slate-900 truncate">
                      {humanizeCategory(d.category)}
                    </p>
                    <p className="text-[11px] text-slate-500 truncate">
                      {d.referenceNo || formatIndianDate(d.txnDate)} · {d.resolutionStatus}
                    </p>
                  </div>
                  <span className="text-xs font-mono tabular-nums font-semibold text-red-700 shrink-0">
                    {formatCurrencyINR(d.differenceAmount)}
                  </span>
                </div>
              ))}
            </div>
          ) : (
            <p className="text-xs text-slate-500 py-6 text-center">No open discrepancies.</p>
          )}
        </div>
      </div>

      {/* Downloadable Realistic Sample Accounting Packs */}
      <div className="bg-white border border-slate-200 rounded-lg p-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-4">
          <div>
            <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
              <FileSpreadsheet className="w-4 h-4 text-teal-700" />
              <span>Downloadable Indian Accounting Sample Packs (.XLSX & .CSV)</span>
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Realistic test datasets with DD-MM-YYYY dates, duplicate invoices, partial payments, consolidated settlements, bank charges, and branch transfers.
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('import')}
            className="text-xs font-semibold text-teal-700 hover:text-teal-800 cursor-pointer whitespace-nowrap"
          >
            Go to Import Wizard →
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3">
          {samples.map((sample) => (
            <div
              key={sample.key}
              className="border border-slate-200 rounded-lg p-3.5 flex flex-col justify-between bg-slate-50/50"
            >
              <div>
                <p className="text-[11px] font-mono text-slate-500">
                  {sample.scope} · {sample.format} · Open {formatCurrencyINR(sample.openingBalance)}
                </p>
                <p className="text-xs font-semibold text-slate-900 mt-1">{sample.title}</p>
                <p className="text-[11px] text-slate-600 mt-1 leading-relaxed">{sample.description}</p>
              </div>
              <button
                type="button"
                onClick={() => void handleDownloadSample(sample)}
                disabled={downloadingKey === sample.key}
                className="mt-3 inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-800 bg-white border border-slate-300 hover:bg-slate-100 rounded-md cursor-pointer disabled:opacity-60"
              >
                <Download className="w-3.5 h-3.5" />
                <span>{downloadingKey === sample.key ? 'Preparing...' : `Download ${sample.format}`}</span>
              </button>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
