import React, { useCallback, useEffect, useState } from 'react';
import {
  ArrowLeft,
  Check,
  CheckCircle2,
  Download,
  GitCompareArrows,
  Link2,
  Play,
  Sparkles,
  X,
} from 'lucide-react';
import { apiDownloadFile, apiRequest } from '../lib/api';
import { useAuth } from '../context/AuthContext';
import { formatCurrencyINR, formatIndianDate, humanizeCategory } from '../lib/format';
import type {
  DiscrepancyItem,
  ImportedDataset,
  LedgerTxn,
  MatchGroupItem,
  ReconciliationJob,
} from '../types/ledgerflow';

interface WorkbenchPayload {
  job: ReconciliationJob;
  matchGroups: MatchGroupItem[];
  unmatchedInternal: LedgerTxn[];
  unmatchedExternal: LedgerTxn[];
  discrepancies: DiscrepancyItem[];
  auditLogs: {
    id: number;
    actorEmail: string;
    action: string;
    summary: string;
    createdAt: string;
  }[];
}

interface EntitiesSummary {
  vendors: { id: number; name: string; vendorCode: string }[];
  customers: { id: number; name: string; customerCode: string }[];
  bankAccounts: { id: number; bankName: string; accountNumberMasked: string }[];
  branches: { id: number; name: string; code: string }[];
}

interface ReconciliationViewProps {
  initialJobId?: number | null;
  defaultScope?: 'VENDOR' | 'CUSTOMER' | 'BANK' | 'BRANCH';
  onClearInitialJob?: () => void;
}

export const ReconciliationView: React.FC<ReconciliationViewProps> = ({
  initialJobId,
  defaultScope,
  onClearInitialJob,
}) => {
  const { activeOrg, companies, activeCompanyId, notify } = useAuth();
  const [jobs, setJobs] = useState<ReconciliationJob[]>([]);
  const [datasets, setDatasets] = useState<ImportedDataset[]>([]);
  const [entities, setEntities] = useState<EntitiesSummary>({
    vendors: [],
    customers: [],
    bankAccounts: [],
    branches: [],
  });
  const [loading, setLoading] = useState(true);
  const [showNewModal, setShowNewModal] = useState(false);

  // Active opened reconciliation workbench
  const [selectedJobId, setSelectedJobId] = useState<number | null>(initialJobId ?? null);
  const [workbench, setWorkbench] = useState<WorkbenchPayload | null>(null);
  const [wbTab, setWbTab] = useState<'matched' | 'proposed' | 'unmatched' | 'discrepancies' | 'brs' | 'audit'>('proposed');
  const [wbBusy, setWbBusy] = useState(false);

  // Manual Link state
  const [selectedIntIds, setSelectedIntIds] = useState<number[]>([]);
  const [selectedExtIds, setSelectedExtIds] = useState<number[]>([]);
  const [manualNote, setManualNote] = useState('');

  // New Job form
  const [runForm, setRunForm] = useState({
    companyId: activeCompanyId || companies[0]?.id || 0,
    name: '',
    reconciliationType: (defaultScope || 'VENDOR') as 'VENDOR' | 'CUSTOMER' | 'BANK' | 'BRANCH',
    vendorId: '',
    customerId: '',
    bankAccountId: '',
    branchId: '',
    internalDatasetId: '',
    externalDatasetId: '',
    financialYear: '2025-26',
    dateToleranceDays: 3,
    amountTolerance: '1.00',
    allowPartialPayments: true,
    allowConsolidatedPayments: true,
    allowSplitTransactions: true,
    useNarrationSimilarity: true,
    invertCounterpartySides: true,
  });

  useEffect(() => {
    if (initialJobId) {
      setSelectedJobId(initialJobId);
    }
  }, [initialJobId]);

  useEffect(() => {
    if (activeCompanyId) {
      setRunForm((prev) => ({ ...prev, companyId: activeCompanyId }));
    }
  }, [activeCompanyId]);

  const loadList = useCallback(async () => {
    if (!activeOrg) return;
    setLoading(true);
    try {
      const [jobsRes, dsRes, entRes] = await Promise.all([
        apiRequest<{ jobs: ReconciliationJob[] }>(`/api/organizations/${activeOrg.organizationId}/reconciliations`),
        apiRequest<{ datasets: ImportedDataset[] }>(`/api/organizations/${activeOrg.organizationId}/datasets`),
        apiRequest<EntitiesSummary>(`/api/organizations/${activeOrg.organizationId}/entities-summary`),
      ]);
      setJobs(jobsRes.jobs);
      setDatasets(dsRes.datasets);
      setEntities(entRes);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to load reconciliations', 'error');
    } finally {
      setLoading(false);
    }
  }, [activeOrg, notify]);

  const loadWorkbench = useCallback(
    async (jobId: number) => {
      if (!activeOrg) return;
      setWbBusy(true);
      try {
        const res = await apiRequest<WorkbenchPayload>(
          `/api/organizations/${activeOrg.organizationId}/reconciliations/${jobId}`
        );
        setWorkbench(res);
        setSelectedIntIds([]);
        setSelectedExtIds([]);
        if (res.job.reconciliationType === 'BANK' && res.job.brsSummaryJson) {
          setWbTab('brs');
        } else if (res.job.proposedCount > 0) {
          setWbTab('proposed');
        } else {
          setWbTab('matched');
        }
      } catch (err) {
        notify(err instanceof Error ? err.message : 'Failed to open reconciliation', 'error');
      } finally {
        setWbBusy(false);
      }
    },
    [activeOrg, notify]
  );

  useEffect(() => {
    void loadList();
  }, [loadList]);

  useEffect(() => {
    if (selectedJobId) {
      void loadWorkbench(selectedJobId);
    }
  }, [selectedJobId, loadWorkbench]);

  const handleExecuteRun = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeOrg) return;
    setWbBusy(true);
    try {
      const res = await apiRequest<{ job: ReconciliationJob }>(
        `/api/organizations/${activeOrg.organizationId}/reconciliations/run`,
        {
          method: 'POST',
          body: {
            companyId: Number(runForm.companyId || companies[0]?.id),
            name: runForm.name,
            reconciliationType: runForm.reconciliationType,
            vendorId: runForm.vendorId ? Number(runForm.vendorId) : null,
            customerId: runForm.customerId ? Number(runForm.customerId) : null,
            bankAccountId: runForm.bankAccountId ? Number(runForm.bankAccountId) : null,
            branchId: runForm.branchId ? Number(runForm.branchId) : null,
            internalDatasetId: Number(runForm.internalDatasetId),
            externalDatasetId: Number(runForm.externalDatasetId),
            financialYear: runForm.financialYear,
            dateToleranceDays: Number(runForm.dateToleranceDays),
            amountTolerance: runForm.amountTolerance,
            allowPartialPayments: runForm.allowPartialPayments,
            allowConsolidatedPayments: runForm.allowConsolidatedPayments,
            allowSplitTransactions: runForm.allowSplitTransactions,
            useNarrationSimilarity: runForm.useNarrationSimilarity,
            invertCounterpartySides: runForm.invertCounterpartySides,
          },
        }
      );
      setShowNewModal(false);
      await loadList();
      setSelectedJobId(res.job.id);
      notify(`Reconciliation "${res.job.name}" completed (${res.job.accuracyPercent}% matched)`, 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Reconciliation execution failed', 'error');
    } finally {
      setWbBusy(false);
    }
  };

  const handleMatchDecision = async (groupId: number, decision: 'CONFIRMED' | 'REJECTED') => {
    if (!activeOrg || !selectedJobId) return;
    setWbBusy(true);
    try {
      await apiRequest(
        `/api/organizations/${activeOrg.organizationId}/reconciliations/${selectedJobId}/matches/${groupId}/decision`,
        {
          method: 'POST',
          body: {
            decision,
            reviewNote: decision === 'CONFIRMED' ? 'Reviewed and confirmed in workbench' : 'Rejected after ledger verification',
          },
        }
      );
      await loadWorkbench(selectedJobId);
      await loadList();
      notify(`Match group #${groupId} marked as ${decision}`, 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Decision failed', 'error');
    } finally {
      setWbBusy(false);
    }
  };

  const handleManualLink = async () => {
    if (!activeOrg || !selectedJobId || selectedIntIds.length === 0 || selectedExtIds.length === 0) return;
    setWbBusy(true);
    try {
      await apiRequest(
        `/api/organizations/${activeOrg.organizationId}/reconciliations/${selectedJobId}/matches/manual`,
        {
          method: 'POST',
          body: {
            internalIds: selectedIntIds,
            externalIds: selectedExtIds,
            reviewNote: manualNote || 'Manually matched by accountant',
          },
        }
      );
      setManualNote('');
      await loadWorkbench(selectedJobId);
      await loadList();
      notify('Manual match created and logged to audit trail', 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Manual link failed', 'error');
    } finally {
      setWbBusy(false);
    }
  };

  const handleToggleJobStatus = async (nextStatus: 'COMPLETED' | 'IN_REVIEW') => {
    if (!activeOrg || !selectedJobId) return;
    setWbBusy(true);
    try {
      await apiRequest(
        `/api/organizations/${activeOrg.organizationId}/reconciliations/${selectedJobId}/status`,
        { method: 'POST', body: { status: nextStatus } }
      );
      await loadWorkbench(selectedJobId);
      await loadList();
      notify(`Reconciliation marked ${nextStatus}`, 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Status update failed', 'error');
    } finally {
      setWbBusy(false);
    }
  };

  const handleAiSummary = async () => {
    if (!activeOrg || !selectedJobId) return;
    setWbBusy(true);
    try {
      await apiRequest(
        `/api/organizations/${activeOrg.organizationId}/reconciliations/${selectedJobId}/ai-summary`,
        { method: 'POST' }
      );
      await loadWorkbench(selectedJobId);
      notify('Executive summary generated', 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'AI summary failed', 'error');
    } finally {
      setWbBusy(false);
    }
  };

  const handleQuickExport = async (format: 'xlsx' | 'pdf') => {
    if (!activeOrg || !workbench) return;
    const reportType =
      workbench.job.reconciliationType === 'BANK'
        ? 'BANK_RECONCILIATION_STATEMENT'
        : 'COMPLETE_RECONCILIATION';
    try {
      await apiDownloadFile(
        `/api/organizations/${activeOrg.organizationId}/reconciliations/${workbench.job.id}/export?reportType=${reportType}&format=${format}`,
        `${workbench.job.referenceCode}.${format}`
      );
      notify(`Downloaded ${format.toUpperCase()} reconciliation report`, 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Export failed', 'error');
    }
  };

  // RENDER WORKBENCH IF A SAVED JOB IS OPEN
  if (selectedJobId && workbench) {
    const { job, matchGroups, unmatchedInternal, unmatchedExternal, discrepancies, auditLogs } = workbench;
    const confirmedGroups = matchGroups.filter((g) => g.status === 'CONFIRMED');
    const proposedGroups = matchGroups.filter((g) => g.status === 'PROPOSED');

    return (
      <div className="space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => {
                setSelectedJobId(null);
                setWorkbench(null);
                onClearInitialJob?.();
              }}
              className="p-2 text-slate-600 hover:text-slate-900 bg-white border border-slate-300 rounded-lg cursor-pointer"
            >
              <ArrowLeft className="w-4 h-4" />
            </button>
            <div>
              <h1 className="text-xl font-bold text-slate-900">{job.name}</h1>
              <p className="text-xs text-slate-500 font-mono">
                {job.referenceCode} · {job.reconciliationType} · FY {job.financialYear} ·{' '}
                {formatIndianDate(job.periodStart)} to {formatIndianDate(job.periodEnd)} · Status: {job.status}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {activeOrg?.aiEnabled && (
              <button
                type="button"
                disabled={wbBusy}
                onClick={() => void handleAiSummary()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-800 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg cursor-pointer"
              >
                <Sparkles className="w-3.5 h-3.5 text-teal-700" />
                <span>AI Summary</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => void handleQuickExport('xlsx')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-800 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Excel (.xlsx)</span>
            </button>
            <button
              type="button"
              onClick={() => void handleQuickExport('pdf')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-800 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>PDF Report</span>
            </button>
            <button
              type="button"
              disabled={wbBusy}
              onClick={() => void handleToggleJobStatus(job.status === 'COMPLETED' ? 'IN_REVIEW' : 'COMPLETED')}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg cursor-pointer"
            >
              <CheckCircle2 className="w-3.5 h-3.5" />
              <span>{job.status === 'COMPLETED' ? 'Reopen Review' : 'Sign Off & Complete'}</span>
            </button>
          </div>
        </div>

        {/* Balance & Accuracy Summary Strip */}
        <div className="grid grid-cols-2 md:grid-cols-6 gap-3">
          {[
            { label: 'Internal Closing', val: formatCurrencyINR(job.internalClosingBalance), cls: 'text-slate-900' },
            { label: 'External Closing', val: formatCurrencyINR(job.externalClosingBalance), cls: 'text-slate-900' },
            { label: 'Matched Amount', val: formatCurrencyINR(job.matchedAmount), cls: 'text-emerald-700' },
            { label: 'Open Variance', val: formatCurrencyINR(job.discrepancyAmount), cls: 'text-red-700' },
            { label: 'Proposed Review', val: `${job.proposedCount} groups`, cls: 'text-amber-700' },
            { label: 'Accuracy', val: `${job.accuracyPercent}%`, cls: 'text-teal-700' },
          ].map((k) => (
            <div key={k.label} className="bg-white border border-slate-200 rounded-lg p-3.5">
              <p className="text-[11px] text-slate-500">{k.label}</p>
              <p className={`text-sm font-bold font-mono tabular-nums mt-1 ${k.cls}`}>{k.val}</p>
            </div>
          ))}
        </div>

        {job.aiSummaryText && (
          <div className="bg-white border border-slate-200 rounded-lg p-4">
            <p className="text-xs font-semibold text-teal-800 mb-1">AI Executive Reconciliation Summary (Read-Only)</p>
            <p className="text-xs text-slate-700 leading-relaxed">{job.aiSummaryText}</p>
          </div>
        )}

        {/* Segmented Tabs */}
        <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-200/70 rounded-lg w-fit">
          {job.reconciliationType === 'BANK' && job.brsSummaryJson && (
            <button
              type="button"
              onClick={() => setWbTab('brs')}
              className={`px-3 py-1.5 text-xs font-semibold rounded-md cursor-pointer ${
                wbTab === 'brs' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
              }`}
            >
              Bank BRS Schedule
            </button>
          )}
          {[
            { id: 'proposed', label: `Needs Review (${proposedGroups.length})` },
            { id: 'matched', label: `Confirmed Matches (${confirmedGroups.length})` },
            { id: 'unmatched', label: `Unmatched & Manual Link (${unmatchedInternal.length + unmatchedExternal.length})` },
            { id: 'discrepancies', label: `Discrepancies (${discrepancies.length})` },
            { id: 'audit', label: `Audit Trail (${auditLogs.length})` },
          ].map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setWbTab(t.id as typeof wbTab)}
              className={`px-3 py-1.5 text-xs font-semibold rounded-md cursor-pointer ${
                wbTab === t.id ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        {/* Dedicated Bank BRS Schedule Tab */}
        {wbTab === 'brs' && job.brsSummaryJson && (
          <div className="bg-white border border-slate-200 rounded-lg p-6 space-y-5">
            <div>
              <h2 className="text-base font-semibold text-slate-900">Bank Reconciliation Statement (BRS)</h2>
              <p className="text-xs text-slate-500">
                Reconciles Cash Book closing balance with Bank Statement passbook balance via timing and unrecorded bank entries.
              </p>
            </div>
            <div className="border border-slate-200 rounded-lg overflow-hidden max-w-3xl">
              <table className="w-full text-xs">
                <thead className="bg-slate-900 text-white">
                  <tr>
                    <th className="px-4 py-2.5 text-left">Particulars</th>
                    <th className="px-4 py-2.5 text-right">Count</th>
                    <th className="px-4 py-2.5 text-right">Amount (INR)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  <tr className="bg-slate-50 font-semibold">
                    <td className="px-4 py-2.5">Balance as per Internal Cash Book</td>
                    <td className="px-4 py-2.5 text-right">—</td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums">
                      {formatCurrencyINR(job.brsSummaryJson.cashBookClosingBalance)}
                    </td>
                  </tr>
                  <tr>
                    <td className="px-4 py-2.5 text-emerald-800">Add: Cheques issued but not yet presented at bank</td>
                    <td className="px-4 py-2.5 text-right font-mono">{job.brsSummaryJson.unpresentedChequesCount}</td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums text-emerald-700">
                      + {formatCurrencyINR(job.brsSummaryJson.unpresentedChequesTotal)}
                    </td>
                  </tr>
                  <tr>
                    <td className="px-4 py-2.5 text-emerald-800">Add: Interest credited by bank (unrecorded in Cash Book)</td>
                    <td className="px-4 py-2.5 text-right font-mono">{job.brsSummaryJson.interestCreditedCount}</td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums text-emerald-700">
                      + {formatCurrencyINR(job.brsSummaryJson.interestCreditedTotal)}
                    </td>
                  </tr>
                  <tr>
                    <td className="px-4 py-2.5 text-red-800">Less: Deposits recorded in Cash Book not yet credited by bank</td>
                    <td className="px-4 py-2.5 text-right font-mono">{job.brsSummaryJson.depositsNotCreditedCount}</td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums text-red-700">
                      - {formatCurrencyINR(job.brsSummaryJson.depositsNotCreditedTotal)}
                    </td>
                  </tr>
                  <tr>
                    <td className="px-4 py-2.5 text-red-800">Less: Bank charges & fees not booked in Cash Book</td>
                    <td className="px-4 py-2.5 text-right font-mono">{job.brsSummaryJson.bankChargesCount}</td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums text-red-700">
                      - {formatCurrencyINR(job.brsSummaryJson.bankChargesTotal)}
                    </td>
                  </tr>
                  <tr className="bg-slate-50 font-semibold">
                    <td className="px-4 py-2.5">Derived Balance as per Bank Passbook</td>
                    <td className="px-4 py-2.5 text-right">—</td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums">
                      {formatCurrencyINR(job.brsSummaryJson.reconciledBankBalance)}
                    </td>
                  </tr>
                  <tr className="font-semibold">
                    <td className="px-4 py-2.5">Actual Bank Statement Closing Balance</td>
                    <td className="px-4 py-2.5 text-right">—</td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums">
                      {formatCurrencyINR(job.brsSummaryJson.bankStatementClosingBalance)}
                    </td>
                  </tr>
                  <tr className="bg-teal-50/70 font-bold">
                    <td className="px-4 py-2.5 text-slate-900">Unexplained Residual Difference</td>
                    <td className="px-4 py-2.5 text-right">—</td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums text-teal-800">
                      {formatCurrencyINR(job.brsSummaryJson.unexplainedDifference)}
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* Proposed or Confirmed Match Groups */}
        {(wbTab === 'proposed' || wbTab === 'matched') && (
          <div className="bg-white border border-slate-200 rounded-lg divide-y divide-slate-200">
            {(wbTab === 'proposed' ? proposedGroups : confirmedGroups).length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500">
                {wbTab === 'proposed'
                  ? 'No proposed matches awaiting manual review.'
                  : 'No confirmed matches yet.'}
              </div>
            ) : (
              (wbTab === 'proposed' ? proposedGroups : confirmedGroups).map((mg) => (
                <div key={mg.id} className="p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <p className="text-xs font-semibold text-slate-900">
                        Group #{mg.id} · {mg.matchType} · Confidence{' '}
                        <span className="font-mono text-teal-700">{mg.confidenceScore}%</span> ·{' '}
                        <span className={mg.status === 'CONFIRMED' ? 'text-emerald-700' : 'text-amber-700'}>
                          {mg.status}
                        </span>
                      </p>
                      <p className="text-xs text-slate-600 mt-0.5">{mg.matchBasis}</p>
                    </div>

                    <div className="flex items-center gap-2">
                      {mg.status === 'PROPOSED' && (
                        <button
                          type="button"
                          disabled={wbBusy}
                          onClick={() => void handleMatchDecision(mg.id, 'CONFIRMED')}
                          className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-md cursor-pointer"
                        >
                          <Check className="w-3.5 h-3.5" />
                          <span>Confirm Match</span>
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={wbBusy}
                        onClick={() => void handleMatchDecision(mg.id, 'REJECTED')}
                        className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-red-700 bg-white border border-red-200 hover:bg-red-50 rounded-md cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" />
                        <span>Reject</span>
                      </button>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 text-xs">
                    <div className="bg-slate-50 border border-slate-200 rounded-md p-3">
                      <p className="text-[11px] font-semibold text-slate-500 mb-1.5">
                        Internal Ledger ({mg.internalTransactions.length}) · {formatCurrencyINR(mg.internalTotal)}
                      </p>
                      {mg.internalTransactions.map((t) => (
                        <div key={t.id} className="flex justify-between gap-2 py-1 border-t border-slate-200/70 first:border-t-0">
                          <span className="truncate">
                            <span className="font-mono text-slate-500">{formatIndianDate(t.txnDate)}</span> ·{' '}
                            {t.invoiceNo || t.referenceNo || t.voucherNo} · {t.particulars}
                          </span>
                          <span className="font-mono tabular-nums font-medium shrink-0">
                            {Number(t.debit) > 0 ? `${formatCurrencyINR(t.debit)} Dr` : `${formatCurrencyINR(t.credit)} Cr`}
                          </span>
                        </div>
                      ))}
                    </div>

                    <div className="bg-slate-50 border border-slate-200 rounded-md p-3">
                      <p className="text-[11px] font-semibold text-slate-500 mb-1.5">
                        External Statement ({mg.externalTransactions.length}) · {formatCurrencyINR(mg.externalTotal)}
                      </p>
                      {mg.externalTransactions.map((t) => (
                        <div key={t.id} className="flex justify-between gap-2 py-1 border-t border-slate-200/70 first:border-t-0">
                          <span className="truncate">
                            <span className="font-mono text-slate-500">{formatIndianDate(t.txnDate)}</span> ·{' '}
                            {t.invoiceNo || t.referenceNo || t.voucherNo} · {t.particulars}
                          </span>
                          <span className="font-mono tabular-nums font-medium shrink-0">
                            {Number(t.debit) > 0 ? `${formatCurrencyINR(t.debit)} Dr` : `${formatCurrencyINR(t.credit)} Cr`}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              ))
            )}
          </div>
        )}

        {/* Unmatched & Side-by-Side Manual Link */}
        {wbTab === 'unmatched' && (
          <div className="space-y-4">
            <div className="bg-white border border-slate-200 rounded-lg p-4 flex flex-wrap items-center justify-between gap-3">
              <div className="text-xs text-slate-700">
                Select unmatched transactions from both sides to create a manually verified 1:1, 1:N, or N:1 match.
                <span className="font-mono ml-2 text-slate-900">
                  Selected: {selectedIntIds.length} Internal · {selectedExtIds.length} External
                </span>
              </div>
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={manualNote}
                  onChange={(e) => setManualNote(e.target.value)}
                  placeholder="Optional audit note (e.g., TDS net settlement)"
                  className="px-3 py-1.5 text-xs border border-slate-300 rounded-lg w-60"
                />
                <button
                  type="button"
                  disabled={wbBusy || selectedIntIds.length === 0 || selectedExtIds.length === 0}
                  onClick={() => void handleManualLink()}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg cursor-pointer disabled:opacity-40"
                >
                  <Link2 className="w-3.5 h-3.5" />
                  <span>Link Selected</span>
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
                <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-900">
                  Unmatched Internal Ledger ({unmatchedInternal.length})
                </div>
                <div className="divide-y divide-slate-100 max-h-96 overflow-y-auto">
                  {unmatchedInternal.length === 0 ? (
                    <p className="p-6 text-xs text-center text-slate-500">All internal entries matched.</p>
                  ) : (
                    unmatchedInternal.map((t) => (
                      <label key={t.id} className="flex items-start gap-3 px-4 py-2.5 hover:bg-slate-50 cursor-pointer text-xs">
                        <input
                          type="checkbox"
                          checked={selectedIntIds.includes(t.id)}
                          onChange={(e) =>
                            setSelectedIntIds((prev) =>
                              e.target.checked ? [...prev, t.id] : prev.filter((id) => id !== t.id)
                            )
                          }
                          className="mt-1 accent-teal-700"
                        />
                        <div className="flex-1 min-w-0">
                          <p className="font-medium text-slate-900 truncate">{t.particulars || t.narration}</p>
                          <p className="text-[11px] font-mono text-slate-500">
                            {formatIndianDate(t.txnDate)} · {t.invoiceNo || t.referenceNo || t.voucherNo || 'No Ref'}
                          </p>
                        </div>
                        <div className="font-mono tabular-nums font-semibold text-right shrink-0">
                          {Number(t.debit) > 0 ? `${formatCurrencyINR(t.debit)} Dr` : `${formatCurrencyINR(t.credit)} Cr`}
                        </div>
                      </label>
                    ))
                  )}
                </div>
              </div>

              <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
                <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-900">
                  Unmatched External Statement ({unmatchedExternal.length})
                </div>
                <div className="divide-y divide-slate-100 max-h-96 overflow-y-auto">
                  {unmatchedExternal.length === 0 ? (
                    <p className="p-6 text-xs text-center text-slate-500">All external entries matched.</p>
                  ) : (
                    unmatchedExternal.map((t) => (
                      <label key={t.id} className="flex items-start gap-3 px-4 py-2.5 hover:bg-slate-50 cursor-pointer text-xs">
                        <input
                          type="checkbox"
                          checked={selectedExtIds.includes(t.id)}
                          onChange={(e) =>
                            setSelectedExtIds((prev) =>
                              e.target.checked ? [...prev, t.id] : prev.filter((id) => id !== t.id)
                            )
                          }
                          className="mt-1 accent-teal-700"
                        />
                        <div className="flex-1 min-w-0">
                          <p className="font-medium text-slate-900 truncate">{t.particulars || t.narration}</p>
                          <p className="text-[11px] font-mono text-slate-500">
                            {formatIndianDate(t.txnDate)} · {t.invoiceNo || t.referenceNo || t.voucherNo || 'No Ref'}
                          </p>
                        </div>
                        <div className="font-mono tabular-nums font-semibold text-right shrink-0">
                          {Number(t.debit) > 0 ? `${formatCurrencyINR(t.debit)} Dr` : `${formatCurrencyINR(t.credit)} Cr`}
                        </div>
                      </label>
                    ))
                  )}
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Discrepancies inside Workbench */}
        {wbTab === 'discrepancies' && (
          <div className="bg-white border border-slate-200 rounded-lg overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="px-4 py-2.5">Date</th>
                  <th className="px-4 py-2.5">Reference</th>
                  <th className="px-4 py-2.5">Category</th>
                  <th className="px-4 py-2.5">Particulars</th>
                  <th className="px-4 py-2.5 text-right">Internal</th>
                  <th className="px-4 py-2.5 text-right">External</th>
                  <th className="px-4 py-2.5 text-right">Difference</th>
                  <th className="px-4 py-2.5">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {discrepancies.map((d) => (
                  <tr key={d.id} className="hover:bg-slate-50">
                    <td className="px-4 py-2.5 font-mono tabular-nums">{formatIndianDate(d.txnDate)}</td>
                    <td className="px-4 py-2.5 font-mono">{d.referenceNo || '—'}</td>
                    <td className="px-4 py-2.5 font-medium text-slate-900">{humanizeCategory(d.category)}</td>
                    <td className="px-4 py-2.5 max-w-[240px] truncate text-slate-600">{d.particulars}</td>
                    <td className="px-4 py-2.5 font-mono tabular-nums text-right">{formatCurrencyINR(d.internalAmount)}</td>
                    <td className="px-4 py-2.5 font-mono tabular-nums text-right">{formatCurrencyINR(d.externalAmount)}</td>
                    <td className="px-4 py-2.5 font-mono tabular-nums text-right font-semibold text-red-700">
                      {formatCurrencyINR(d.differenceAmount)}
                    </td>
                    <td className="px-4 py-2.5 font-mono text-[11px]">{d.resolutionStatus}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {/* Audit Trail Tab */}
        {wbTab === 'audit' && (
          <div className="bg-white border border-slate-200 rounded-lg divide-y divide-slate-100">
            {auditLogs.map((a) => (
              <div key={a.id} className="px-4 py-3 flex items-start justify-between gap-4 text-xs">
                <div>
                  <p className="font-semibold text-slate-900">{a.action.replace(/_/g, ' ')}</p>
                  <p className="text-slate-600 mt-0.5">{a.summary}</p>
                </div>
                <div className="text-right font-mono text-[11px] text-slate-500 shrink-0">
                  <p>{a.actorEmail}</p>
                  <p>{a.createdAt.slice(0, 19).replace('T', ' ')}</p>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    );
  }

  // SAVED RECONCILIATIONS LIST + LAUNCHER
  const internalDatasets = datasets.filter((d) => d.datasetKind === 'INTERNAL_LEDGER');
  const externalDatasets = datasets.filter((d) => d.datasetKind === 'EXTERNAL_STATEMENT');

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">Reconciliation Engine & Saved Runs</h1>
          <p className="text-sm text-slate-500 mt-0.5">
            Run deterministic weighted matching across Vendor, Customer, Bank (BRS), and Branch datasets or reopen any historical reconciliation.
          </p>
        </div>

        <button
          type="button"
          onClick={() => setShowNewModal(true)}
          className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg cursor-pointer whitespace-nowrap"
        >
          <Play className="w-4 h-4" />
          <span>New Reconciliation Run</span>
        </button>
      </div>

      <div className="bg-white border border-slate-200 rounded-lg overflow-x-auto">
        <table className="w-full text-xs text-left">
          <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
            <tr>
              <th className="px-4 py-3 font-semibold">Reference / Name</th>
              <th className="px-4 py-3 font-semibold">Type & FY</th>
              <th className="px-4 py-3 font-semibold">Status</th>
              <th className="px-4 py-3 font-semibold text-right">Confirmed / Proposed</th>
              <th className="px-4 py-3 font-semibold text-right">Unmatched</th>
              <th className="px-4 py-3 font-semibold text-right">Discrepancy</th>
              <th className="px-4 py-3 font-semibold text-right">Accuracy</th>
              <th className="px-4 py-3 font-semibold text-right">Action</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {loading ? (
              <tr>
                <td colSpan={8} className="px-4 py-8 text-center text-slate-500">Loading saved reconciliations...</td>
              </tr>
            ) : jobs.length === 0 ? (
              <tr>
                <td colSpan={8} className="px-4 py-10 text-center text-slate-500">
                  No reconciliation jobs yet. Import an internal ledger and external statement, then click &ldquo;New Reconciliation Run&rdquo;.
                </td>
              </tr>
            ) : (
              jobs.map((job) => (
                <tr key={job.id} className="hover:bg-slate-50">
                  <td className="px-4 py-3">
                    <p className="font-semibold text-slate-900">{job.name}</p>
                    <p className="text-[11px] font-mono text-slate-500">{job.referenceCode}</p>
                  </td>
                  <td className="px-4 py-3 text-slate-600">
                    {job.reconciliationType} · FY {job.financialYear}
                  </td>
                  <td className="px-4 py-3">
                    <span
                      className={`font-medium ${
                        job.status === 'COMPLETED' ? 'text-emerald-700' : 'text-amber-700'
                      }`}
                    >
                      {job.status === 'COMPLETED' ? 'Completed' : 'In Review'}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-right font-mono tabular-nums">
                    {job.matchedCount} / <span className="text-amber-700">{job.proposedCount}</span>
                  </td>
                  <td className="px-4 py-3 text-right font-mono tabular-nums">
                    {job.unmatchedInternalCount + job.unmatchedExternalCount}
                  </td>
                  <td className="px-4 py-3 text-right font-mono tabular-nums text-red-700 font-medium">
                    {formatCurrencyINR(job.discrepancyAmount)}
                  </td>
                  <td className="px-4 py-3 text-right font-mono tabular-nums font-semibold text-teal-700">
                    {job.accuracyPercent}%
                  </td>
                  <td className="px-4 py-3 text-right">
                    <button
                      type="button"
                      onClick={() => setSelectedJobId(job.id)}
                      className="inline-flex items-center gap-1 px-3 py-1 text-xs font-semibold text-slate-800 bg-white border border-slate-300 hover:bg-slate-100 rounded-md cursor-pointer"
                    >
                      <GitCompareArrows className="w-3.5 h-3.5" />
                      <span>Open</span>
                    </button>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {/* Execute Reconciliation Modal */}
      {showNewModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
          <form
            onSubmit={handleExecuteRun}
            className="bg-white border border-slate-200 rounded-xl w-full max-w-2xl max-h-[90vh] overflow-y-auto p-6 space-y-5"
          >
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-base font-bold text-slate-900">Execute Reconciliation Run</h2>
                <p className="text-xs text-slate-500">
                  Deterministic 6-tier weighted engine with configurable tolerances and audit logging.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowNewModal(false)}
                className="p-1 text-slate-500 hover:text-slate-900 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Reconciliation Name *</label>
                <input
                  type="text"
                  required
                  value={runForm.name}
                  onChange={(e) => setRunForm({ ...runForm, name: e.target.value })}
                  placeholder="e.g., Bharat Castings — April 2025 AP"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Reconciliation Type *</label>
                <select
                  value={runForm.reconciliationType}
                  onChange={(e) =>
                    setRunForm({
                      ...runForm,
                      reconciliationType: e.target.value as 'VENDOR' | 'CUSTOMER' | 'BANK' | 'BRANCH',
                    })
                  }
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                >
                  <option value="VENDOR">Vendor Reconciliation</option>
                  <option value="CUSTOMER">Customer Reconciliation</option>
                  <option value="BANK">Bank Reconciliation (BRS)</option>
                  <option value="BRANCH">Branch & Intercompany</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Company *</label>
                <select
                  value={runForm.companyId}
                  onChange={(e) => setRunForm({ ...runForm, companyId: Number(e.target.value) })}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                >
                  {companies.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Linked {runForm.reconciliationType} Master (Optional)
                </label>
                {runForm.reconciliationType === 'VENDOR' && (
                  <select
                    value={runForm.vendorId}
                    onChange={(e) => setRunForm({ ...runForm, vendorId: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="">— Select Vendor —</option>
                    {entities.vendors.map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.vendorCode} — {v.name}
                      </option>
                    ))}
                  </select>
                )}
                {runForm.reconciliationType === 'CUSTOMER' && (
                  <select
                    value={runForm.customerId}
                    onChange={(e) => setRunForm({ ...runForm, customerId: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="">— Select Customer —</option>
                    {entities.customers.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.customerCode} — {c.name}
                      </option>
                    ))}
                  </select>
                )}
                {runForm.reconciliationType === 'BANK' && (
                  <select
                    value={runForm.bankAccountId}
                    onChange={(e) => setRunForm({ ...runForm, bankAccountId: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="">— Select Bank Account —</option>
                    {entities.bankAccounts.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.bankName} ({b.accountNumberMasked})
                      </option>
                    ))}
                  </select>
                )}
                {runForm.reconciliationType === 'BRANCH' && (
                  <select
                    value={runForm.branchId}
                    onChange={(e) => setRunForm({ ...runForm, branchId: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="">— Select Branch —</option>
                    {entities.branches.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.code} — {b.name}
                      </option>
                    ))}
                  </select>
                )}
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Internal Ledger Dataset *</label>
                <select
                  required
                  value={runForm.internalDatasetId}
                  onChange={(e) => setRunForm({ ...runForm, internalDatasetId: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                >
                  <option value="">Select Internal Ledger...</option>
                  {internalDatasets.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name} ({d.rowCount} rows)
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">External Statement Dataset *</label>
                <select
                  required
                  value={runForm.externalDatasetId}
                  onChange={(e) => setRunForm({ ...runForm, externalDatasetId: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                >
                  <option value="">Select External Statement...</option>
                  {externalDatasets.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name} ({d.rowCount} rows)
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="border-t border-slate-200 pt-4">
              <p className="text-xs font-semibold text-slate-900 mb-3">Matching Rules & Tolerances</p>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 mb-3">
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">Date Tolerance (Days)</label>
                  <input
                    type="number"
                    min={0}
                    max={60}
                    value={runForm.dateToleranceDays}
                    onChange={(e) => setRunForm({ ...runForm, dateToleranceDays: Number(e.target.value) })}
                    className="w-full px-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded-md"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">Amount Tolerance (₹)</label>
                  <input
                    type="text"
                    value={runForm.amountTolerance}
                    onChange={(e) => setRunForm({ ...runForm, amountTolerance: e.target.value })}
                    className="w-full px-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded-md"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">Financial Year</label>
                  <input
                    type="text"
                    value={runForm.financialYear}
                    onChange={(e) => setRunForm({ ...runForm, financialYear: e.target.value })}
                    className="w-full px-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded-md"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs text-slate-700">
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={runForm.invertCounterpartySides}
                    onChange={(e) => setRunForm({ ...runForm, invertCounterpartySides: e.target.checked })}
                    className="accent-teal-700"
                  />
                  <span>Mirror Dr/Cr sides (Standard Vendor/Bank)</span>
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={runForm.allowConsolidatedPayments}
                    onChange={(e) => setRunForm({ ...runForm, allowConsolidatedPayments: e.target.checked })}
                    className="accent-teal-700"
                  />
                  <span>Detect consolidated / multi-invoice payments</span>
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={runForm.allowPartialPayments}
                    onChange={(e) => setRunForm({ ...runForm, allowPartialPayments: e.target.checked })}
                    className="accent-teal-700"
                  />
                  <span>Detect partial payments & TDS short-pays</span>
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={runForm.useNarrationSimilarity}
                    onChange={(e) => setRunForm({ ...runForm, useNarrationSimilarity: e.target.checked })}
                    className="accent-teal-700"
                  />
                  <span>Propose narration similarity matches</span>
                </label>
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowNewModal(false)}
                className="px-4 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-lg cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={wbBusy}
                className="px-5 py-2 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg cursor-pointer disabled:opacity-50"
              >
                {wbBusy ? 'Running Engine...' : 'Execute Reconciliation'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
