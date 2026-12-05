import React, { useCallback, useEffect, useState } from 'react';
import { Download, FileSpreadsheet, FileText } from 'lucide-react';
import { apiDownloadFile, apiRequest } from '../lib/api';
import { useAuth } from '../context/AuthContext';
import { formatCurrencyINR, formatIndianDate } from '../lib/format';
import type { ReconciliationJob } from '../types/ledgerflow';

const REPORT_TYPES = [
  {
    code: 'COMPLETE_RECONCILIATION',
    title: '01. Complete Reconciliation Report',
    desc: 'Summary balances, all matched groups, unmatched entries, discrepancy register, and audit trail.',
  },
  {
    code: 'MATCHED_TRANSACTIONS',
    title: '02. Matched Transactions Report',
    desc: 'Confirmed and proposed matches with confidence scores, matching rules, and allocated amounts.',
  },
  {
    code: 'UNMATCHED_TRANSACTIONS',
    title: '03. Unmatched Transactions Report',
    desc: 'Open internal ledger and external statement entries awaiting settlement or booking.',
  },
  {
    code: 'DISCREPANCY_REPORT',
    title: '04. Discrepancy Report',
    desc: 'All 10 variance categories with internal vs external amounts, difference, status, and suggested actions.',
  },
  {
    code: 'VENDOR_RECONCILIATION',
    title: '05. Vendor-wise Reconciliation Report',
    desc: 'Accounts payable schedule formatted for vendor confirmation and statutory audit.',
  },
  {
    code: 'CUSTOMER_RECONCILIATION',
    title: '06. Customer-wise Reconciliation Report',
    desc: 'Receivable ledger statement highlighting missing receipts, TDS deductions, and unadjusted credit notes.',
  },
  {
    code: 'BANK_RECONCILIATION_STATEMENT',
    title: '07. Bank Reconciliation Statement (BRS)',
    desc: 'Formal Cash Book to Passbook reconciliation showing unpresented cheques, deposits in transit, bank charges & interest.',
  },
  {
    code: 'BRANCH_RECONCILIATION',
    title: '08. Branch-wise Reconciliation Report',
    desc: 'Head Office vs Branch intercompany transfer matching and in-transit dispatch variance schedule.',
  },
  {
    code: 'AUDIT_TRAIL',
    title: '09. Audit Trail Report',
    desc: 'Chronological record of imports, automated matches, manual confirmations, rejections, and sign-offs.',
  },
  {
    code: 'RECONCILIATION_SUMMARY',
    title: '10. Reconciliation Summary',
    desc: 'Executive management summary with opening/closing balances, debit/credit totals, and accuracy %.',
  },
] as const;

export const ReportsView: React.FC = () => {
  const { activeOrg, notify } = useAuth();
  const [jobs, setJobs] = useState<ReconciliationJob[]>([]);
  const [selectedJobId, setSelectedJobId] = useState<string>('');
  const [busyKey, setBusyKey] = useState<string | null>(null);

  const loadJobs = useCallback(async () => {
    if (!activeOrg) return;
    try {
      const res = await apiRequest<{ jobs: ReconciliationJob[] }>(
        `/api/organizations/${activeOrg.organizationId}/reconciliations`
      );
      setJobs(res.jobs);
      if (res.jobs.length > 0) {
        setSelectedJobId((prev) => prev || String(res.jobs[0].id));
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to load reconciliation jobs', 'error');
    }
  }, [activeOrg, notify]);

  useEffect(() => {
    void loadJobs();
  }, [loadJobs]);

  const selectedJob = jobs.find((j) => String(j.id) === selectedJobId) ?? null;

  const handleExport = async (reportCode: string, format: 'xlsx' | 'pdf') => {
    if (!activeOrg || !selectedJob) {
      notify('Select a reconciliation run first', 'error');
      return;
    }
    const key = `${reportCode}_${format}`;
    setBusyKey(key);
    try {
      await apiDownloadFile(
        `/api/organizations/${activeOrg.organizationId}/reconciliations/${selectedJob.id}/export?reportType=${reportCode}&format=${format}`,
        `${selectedJob.referenceCode}_${reportCode.toLowerCase()}.${format}`
      );
      notify(`Exported ${reportCode.replace(/_/g, ' ')} (${format.toUpperCase()})`, 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Report export failed', 'error');
    } finally {
      setBusyKey(null);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-slate-900">Reports & Audit Exports</h1>
        <p className="text-sm text-slate-500 mt-0.5">
          Generate formatted Excel (.xlsx with Indian currency formats & filters) and printable PDF reports stamped with company GSTIN, FY, and balances.
        </p>
      </div>

      {/* Job Selector */}
      <div className="bg-white border border-slate-200 rounded-lg p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex-1 max-w-xl">
          <label className="block text-xs font-semibold text-slate-700 mb-1.5">
            Select Reconciliation Run for Reporting
          </label>
          <select
            value={selectedJobId}
            onChange={(e) => setSelectedJobId(e.target.value)}
            className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
          >
            {jobs.length === 0 && <option value="">No reconciliation runs available yet</option>}
            {jobs.map((j) => (
              <option key={j.id} value={j.id}>
                {j.referenceCode} — {j.name} ({j.reconciliationType} · FY {j.financialYear} · {j.accuracyPercent}%)
              </option>
            ))}
          </select>
        </div>

        {selectedJob && (
          <div className="flex flex-wrap gap-6 text-xs font-mono tabular-nums text-slate-700">
            <div>
              <p className="text-[11px] font-sans text-slate-500">Period</p>
              <p className="font-semibold">
                {formatIndianDate(selectedJob.periodStart)} – {formatIndianDate(selectedJob.periodEnd)}
              </p>
            </div>
            <div>
              <p className="text-[11px] font-sans text-slate-500">Matched</p>
              <p className="font-semibold text-emerald-700">{formatCurrencyINR(selectedJob.matchedAmount)}</p>
            </div>
            <div>
              <p className="text-[11px] font-sans text-slate-500">Discrepancy</p>
              <p className="font-semibold text-red-700">{formatCurrencyINR(selectedJob.discrepancyAmount)}</p>
            </div>
          </div>
        )}
      </div>

      {/* 10 Official Reports Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {REPORT_TYPES.map((rep) => (
          <div
            key={rep.code}
            className="bg-white border border-slate-200 rounded-lg p-5 flex flex-col justify-between gap-4"
          >
            <div>
              <h3 className="text-sm font-semibold text-slate-900">{rep.title}</h3>
              <p className="text-xs text-slate-600 mt-1 leading-relaxed">{rep.desc}</p>
            </div>
            <div className="flex items-center gap-2 pt-3 border-t border-slate-100">
              <button
                type="button"
                disabled={!selectedJob || busyKey === `${rep.code}_xlsx`}
                onClick={() => void handleExport(rep.code, 'xlsx')}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-slate-800 bg-white border border-slate-300 hover:bg-slate-50 rounded-md cursor-pointer disabled:opacity-40"
              >
                <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-700" />
                <span>{busyKey === `${rep.code}_xlsx` ? 'Generating...' : 'Download Excel (.xlsx)'}</span>
              </button>
              <button
                type="button"
                disabled={!selectedJob || busyKey === `${rep.code}_pdf`}
                onClick={() => void handleExport(rep.code, 'pdf')}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-md cursor-pointer disabled:opacity-40"
              >
                <FileText className="w-3.5 h-3.5" />
                <Download className="w-3 h-3" />
                <span>{busyKey === `${rep.code}_pdf` ? 'Generating...' : 'Download PDF'}</span>
              </button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
};
