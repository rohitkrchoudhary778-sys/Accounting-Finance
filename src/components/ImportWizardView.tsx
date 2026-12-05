import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  Eye,
  FileSpreadsheet,
  Sparkles,
  Upload,
  X,
} from 'lucide-react';
import { apiRequest } from '../lib/api';
import { useAuth } from '../context/AuthContext';
import { formatCurrencyINR, formatIndianDate } from '../lib/format';
import type { ImportedDataset, LedgerTxn } from '../types/ledgerflow';

const STANDARD_FIELDS: { key: string; label: string; required?: boolean; hint: string }[] = [
  { key: 'date', label: 'Date', required: true, hint: 'DD-MM-YYYY, DD-MMM-YYYY, YYYY-MM-DD' },
  { key: 'txnType', label: 'Transaction Type', hint: 'Purchase, Sales, Payment, Receipt, CN/DN' },
  { key: 'voucherNo', label: 'Voucher Number', hint: 'Vch No, Doc No' },
  { key: 'invoiceNo', label: 'Invoice / Bill Number', hint: 'Inv No, Bill No' },
  { key: 'referenceNo', label: 'Reference / Chq / UTR', hint: 'Ref No, Cheque No, UTR' },
  { key: 'particulars', label: 'Particulars / Party', hint: 'Party Name, Ledger, Description' },
  { key: 'debit', label: 'Debit / Withdrawal', hint: 'Dr Amount, Withdrawal Amt' },
  { key: 'credit', label: 'Credit / Deposit', hint: 'Cr Amount, Deposit Amt' },
  { key: 'amount', label: 'Single Amount Column (Optional)', hint: 'Used only if no separate Dr/Cr columns' },
  { key: 'runningBalance', label: 'Running Balance', hint: 'Closing / Running Balance' },
  { key: 'narration', label: 'Narration / Remarks', hint: 'Memo, Narration, Remarks' },
];

interface ExtractedPayload {
  fileName: string;
  mimeType: string;
  fileSizeBytes: number;
  fileType: string;
  sha256Hash: string;
  headers: string[];
  rows: Record<string, string>[];
  suggestedMapping: Record<string, string | undefined>;
  warnings: string[];
  requiresOcr?: boolean;
}

interface ValidationPayload {
  validRows: LedgerTxn[];
  errors: { rowIndex: number; field: string; rawValue: string; reason: string }[];
  totalRows: number;
  validCount: number;
  errorCount: number;
  totalDebit: string;
  totalCredit: string;
  periodStart: string;
  periodEnd: string;
  unmappedColumnsPreserved: string[];
}

export const ImportWizardView: React.FC<{ onImportComplete?: () => void }> = ({ onImportComplete }) => {
  const { activeOrg, companies, activeCompanyId, notify } = useAuth();
  const [step, setStep] = useState<number>(1);
  const [busy, setBusy] = useState(false);

  // Step 1 file & metadata
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [datasetKind, setDatasetKind] = useState<'INTERNAL_LEDGER' | 'EXTERNAL_STATEMENT'>('INTERNAL_LEDGER');
  const [scope, setScope] = useState<'VENDOR' | 'CUSTOMER' | 'BANK' | 'BRANCH'>('VENDOR');
  const [companyId, setCompanyId] = useState<number>(activeCompanyId || companies[0]?.id || 0);
  const [datasetName, setDatasetName] = useState('');
  const [sourceSystem, setSourceSystem] = useState('Tally Prime / Excel');
  const [openingBalance, setOpeningBalance] = useState('0.00');

  // Extracted & mapped state
  const [extracted, setExtracted] = useState<ExtractedPayload | null>(null);
  const [mapping, setMapping] = useState<Record<string, string>>({});
  const [validated, setValidated] = useState<ValidationPayload | null>(null);
  const [savedDataset, setSavedDataset] = useState<ImportedDataset | null>(null);

  // Saved datasets list & inspector
  const [datasets, setDatasets] = useState<ImportedDataset[]>([]);
  const [inspectModal, setInspectModal] = useState<{ dataset: ImportedDataset; transactions: LedgerTxn[] } | null>(null);

  useEffect(() => {
    if (activeCompanyId) setCompanyId(activeCompanyId);
  }, [activeCompanyId]);

  const loadDatasets = useCallback(async () => {
    if (!activeOrg) return;
    try {
      const res = await apiRequest<{ datasets: ImportedDataset[] }>(
        `/api/organizations/${activeOrg.organizationId}/datasets`
      );
      setDatasets(res.datasets);
    } catch {
      // handled silently
    }
  }, [activeOrg]);

  useEffect(() => {
    void loadDatasets();
  }, [loadDatasets]);

  const handleExtract = async (useOcr = false) => {
    if (!activeOrg || !selectedFile) return;
    setBusy(true);
    try {
      const form = new FormData();
      form.append('file', selectedFile);
      form.append('useOcr', String(useOcr));

      const res = await apiRequest<ExtractedPayload>(
        `/api/organizations/${activeOrg.organizationId}/imports/extract`,
        { method: 'POST', body: form, isFormData: true }
      );
      setExtracted(res);
      const cleanMap: Record<string, string> = {};
      Object.entries(res.suggestedMapping || {}).forEach(([k, v]) => {
        if (v) cleanMap[k] = v;
      });
      setMapping(cleanMap);
      if (!datasetName) {
        setDatasetName(res.fileName.replace(/\.[^.]+$/, ''));
      }
      setStep(res.requiresOcr ? 2 : 4);
      notify(
        res.requiresOcr
          ? 'Scanned/irregular PDF detected — choose AI OCR Extraction to extract rows'
          : `Extracted ${res.rows.length} raw rows from ${res.fileName}`,
        res.requiresOcr ? 'info' : 'success'
      );
    } catch (err) {
      notify(err instanceof Error ? err.message : 'File extraction failed', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleValidate = async () => {
    if (!activeOrg || !extracted) return;
    setBusy(true);
    try {
      const res = await apiRequest<ValidationPayload>(
        `/api/organizations/${activeOrg.organizationId}/imports/validate`,
        {
          method: 'POST',
          body: {
            headers: extracted.headers,
            rows: extracted.rows,
            mapping,
          },
        }
      );
      setValidated(res);
      setStep(6);
      notify(
        `Validated ${res.validCount} rows (${res.errorCount} flagged in error report)`,
        res.errorCount > 0 ? 'info' : 'success'
      );
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Validation failed', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmImport = async () => {
    if (!activeOrg || !extracted || !validated) return;
    const targetCompId = companyId || companies[0]?.id;
    if (!targetCompId) {
      notify('Please select a company before importing', 'error');
      return;
    }
    setBusy(true);
    try {
      const res = await apiRequest<{ dataset: ImportedDataset }>(
        `/api/organizations/${activeOrg.organizationId}/imports/confirm`,
        {
          method: 'POST',
          body: {
            companyId: targetCompId,
            name: datasetName || extracted.fileName,
            datasetKind,
            reconciliationScope: scope,
            sourceSystem,
            openingBalance,
            fileName: extracted.fileName,
            fileType: extracted.fileType,
            mimeType: extracted.mimeType,
            fileSizeBytes: extracted.fileSizeBytes,
            sha256Hash: extracted.sha256Hash,
            headers: extracted.headers,
            rows: extracted.rows,
            mapping,
          },
        }
      );
      setSavedDataset(res.dataset);
      setStep(9);
      await loadDatasets();
      notify(`Stored ${res.dataset.rowCount} immutable transactions in PostgreSQL`, 'success');
      onImportComplete?.();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to confirm import', 'error');
    } finally {
      setBusy(false);
    }
  };

  const downloadErrorReportCsv = () => {
    if (!validated || validated.errors.length === 0) return;
    const lines = [
      'RowIndex,Field,RawValue,Reason',
      ...validated.errors.map(
        (e) =>
          `${e.rowIndex},"${e.field}","${String(e.rawValue).replace(/"/g, '""')}","${e.reason.replace(/"/g, '""')}"`
      ),
    ];
    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `import_error_report_${Date.now()}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const resetWizard = () => {
    setStep(1);
    setSelectedFile(null);
    setExtracted(null);
    setMapping({});
    setValidated(null);
    setSavedDataset(null);
    setDatasetName('');
    setOpeningBalance('0.00');
  };

  const handleInspectDataset = async (datasetId: number) => {
    if (!activeOrg) return;
    try {
      const res = await apiRequest<{ dataset: ImportedDataset; transactions: LedgerTxn[] }>(
        `/api/organizations/${activeOrg.organizationId}/datasets/${datasetId}`
      );
      setInspectModal(res);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to inspect dataset', 'error');
    }
  };

  const stepsMeta = [
    { n: 1, label: 'Upload' },
    { n: 2, label: 'Detect' },
    { n: 4, label: 'Extracted' },
    { n: 5, label: 'Map Fields' },
    { n: 6, label: 'Validate' },
    { n: 7, label: 'Preview' },
    { n: 8, label: 'Confirm' },
    { n: 9, label: 'Stored' },
  ];

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-slate-900">Statement Upload & Data Import</h1>
        <p className="text-sm text-slate-500 mt-0.5">
          9-step lossless import pipeline for XLSX, XLS, CSV, text PDF, and scanned statements. Unrecognized columns are preserved automatically.
        </p>
      </div>

      {/* Stepper */}
      <div className="bg-white border border-slate-200 rounded-lg p-4 overflow-x-auto">
        <div className="flex items-center gap-3 min-w-max text-xs">
          {stepsMeta.map((st, idx) => {
            const active = step === st.n;
            const done = step > st.n;
            return (
              <React.Fragment key={st.n}>
                <div className="flex items-center gap-2">
                  <span
                    className={`w-6 h-6 rounded-full flex items-center justify-center font-mono text-[11px] font-semibold ${
                      done
                        ? 'bg-teal-700 text-white'
                        : active
                        ? 'bg-slate-900 text-white'
                        : 'bg-slate-100 text-slate-500'
                    }`}
                  >
                    {idx + 1}
                  </span>
                  <span className={active ? 'font-semibold text-slate-900' : done ? 'text-teal-700 font-medium' : 'text-slate-500'}>
                    {st.label}
                  </span>
                </div>
                {idx < stepsMeta.length - 1 && <span className="text-slate-300">/</span>}
              </React.Fragment>
            );
          })}
        </div>
      </div>

      {/* Wizard Stage Card */}
      <div className="bg-white border border-slate-200 rounded-lg p-6">
        {step === 1 && (
          <div className="space-y-6">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Dataset Type *</label>
                <select
                  value={datasetKind}
                  onChange={(e) => setDatasetKind(e.target.value as 'INTERNAL_LEDGER' | 'EXTERNAL_STATEMENT')}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                >
                  <option value="INTERNAL_LEDGER">1. Internal Ledger (Company Books / Cash Book)</option>
                  <option value="EXTERNAL_STATEMENT">2. External Statement (Vendor / Customer / Bank / Branch)</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Reconciliation Scope *</label>
                <select
                  value={scope}
                  onChange={(e) => setScope(e.target.value as 'VENDOR' | 'CUSTOMER' | 'BANK' | 'BRANCH')}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                >
                  <option value="VENDOR">Vendor Reconciliation</option>
                  <option value="CUSTOMER">Customer Reconciliation</option>
                  <option value="BANK">Bank Reconciliation (BRS)</option>
                  <option value="BRANCH">Branch / Intercompany</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Company *</label>
                <select
                  value={companyId}
                  onChange={(e) => setCompanyId(Number(e.target.value))}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                >
                  {companies.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="border-2 border-dashed border-slate-300 rounded-lg p-8 text-center bg-slate-50/70">
              <Upload className="w-8 h-8 text-slate-400 mx-auto mb-3" />
              <p className="text-sm font-semibold text-slate-900">
                {selectedFile ? selectedFile.name : 'Select an Excel (.xlsx / .xls), CSV, PDF, or scanned statement image'}
              </p>
              <p className="text-xs text-slate-500 mt-1 mb-4">
                Max 15 MB · Supports Tally Prime, Zoho Books, Busy, bank passbook & vendor statement exports
              </p>
              <label className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-slate-800 bg-white border border-slate-300 hover:bg-slate-100 rounded-lg cursor-pointer">
                <FileSpreadsheet className="w-4 h-4" />
                <span>{selectedFile ? 'Choose Different File' : 'Browse Statement File'}</span>
                <input
                  type="file"
                  accept=".xlsx,.xls,.csv,.pdf,.png,.jpg,.jpeg,.webp"
                  onChange={(e) => setSelectedFile(e.target.files?.[0] ?? null)}
                  className="hidden"
                />
              </label>
            </div>

            <div className="flex justify-end">
              <button
                type="button"
                disabled={!selectedFile || busy}
                onClick={() => void handleExtract(false)}
                className="px-5 py-2.5 text-sm font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg cursor-pointer disabled:opacity-50"
              >
                {busy ? 'Detecting & Extracting...' : 'Detect Format & Extract Data'}
              </button>
            </div>
          </div>
        )}

        {step === 2 && extracted && (
          <div className="space-y-4">
            <div className="p-4 bg-amber-50 border border-amber-200 rounded-lg flex items-start gap-3">
              <AlertTriangle className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" />
              <div>
                <p className="text-sm font-semibold text-amber-900">Scanned or Irregular Statement Detected</p>
                <p className="text-xs text-amber-800 mt-1">
                  {extracted.warnings.join(' ')}
                </p>
              </div>
            </div>
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => void handleExtract(true)}
                disabled={busy || !activeOrg?.aiEnabled}
                className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg cursor-pointer disabled:opacity-50"
              >
                <Sparkles className="w-4 h-4" />
                <span>{busy ? 'Running AI OCR...' : 'Run AI OCR Structured Extraction'}</span>
              </button>
              <button
                type="button"
                onClick={resetWizard}
                className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-lg cursor-pointer"
              >
                Upload Another File
              </button>
            </div>
            {!activeOrg?.aiEnabled && (
              <p className="text-xs text-slate-500">
                AI OCR is currently turned off in Organization Settings. Enable it or upload a structured XLSX/CSV file.
              </p>
            )}
          </div>
        )}

        {step === 4 && extracted && (
          <div className="space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div>
                <h2 className="text-base font-semibold text-slate-900">
                  Step 4: Extracted Raw Records ({extracted.rows.length} rows)
                </h2>
                <p className="text-xs text-slate-500 font-mono mt-0.5">
                  File: {extracted.fileName} · Format: {extracted.fileType} · Columns: {extracted.headers.length}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={resetWizard}
                  className="px-3 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-lg cursor-pointer"
                >
                  Start Over
                </button>
                <button
                  type="button"
                  onClick={() => setStep(5)}
                  className="px-4 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg cursor-pointer"
                >
                  Proceed to Column Mapping →
                </button>
              </div>
            </div>

            <div className="overflow-x-auto border border-slate-200 rounded-lg">
              <table className="w-full text-xs text-left">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                  <tr>
                    <th className="px-3 py-2 font-semibold">#</th>
                    {extracted.headers.map((h) => (
                      <th key={h} className="px-3 py-2 font-semibold whitespace-nowrap">
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {extracted.rows.slice(0, 12).map((row, idx) => (
                    <tr key={idx} className="hover:bg-slate-50">
                      <td className="px-3 py-2 font-mono text-slate-400">{idx + 1}</td>
                      {extracted.headers.map((h) => (
                        <td key={h} className="px-3 py-2 text-slate-700 whitespace-nowrap max-w-[220px] truncate">
                          {row[h] || '—'}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {extracted.rows.length > 12 && (
              <p className="text-xs text-slate-500">Showing first 12 of {extracted.rows.length} extracted rows.</p>
            )}
          </div>
        )}

        {step === 5 && extracted && (
          <div className="space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div>
                <h2 className="text-base font-semibold text-slate-900">Step 5: Map Columns to Standardized Accounting Fields</h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Auto-suggested from your file headers. Any unmapped columns will be preserved intact inside transaction metadata.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setStep(4)}
                  className="px-3 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-lg cursor-pointer"
                >
                  Back
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleValidate()}
                  className="px-4 py-2 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg cursor-pointer disabled:opacity-50"
                >
                  {busy ? 'Validating Rows...' : 'Validate & Check Errors →'}
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {STANDARD_FIELDS.map((field) => (
                <div key={field.key} className="flex items-center justify-between gap-3 p-3 border border-slate-200 rounded-lg">
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-slate-900">
                      {field.label} {field.required && <span className="text-red-600">*</span>}
                    </p>
                    <p className="text-[11px] text-slate-500 truncate">{field.hint}</p>
                  </div>
                  <select
                    value={mapping[field.key] || ''}
                    onChange={(e) => setMapping({ ...mapping, [field.key]: e.target.value })}
                    className="w-48 px-2.5 py-1.5 text-xs border border-slate-300 rounded-md bg-white shrink-0"
                  >
                    <option value="">— Not Mapped —</option>
                    {extracted.headers.map((h) => (
                      <option key={h} value={h}>
                        {h}
                      </option>
                    ))}
                  </select>
                </div>
              ))}
            </div>
          </div>
        )}

        {(step === 6 || step === 7) && validated && (
          <div className="space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div>
                <h2 className="text-base font-semibold text-slate-900">
                  {step === 6 ? 'Step 6: Validation & Import Error Report' : 'Step 7: Normalized Transaction Preview'}
                </h2>
                <p className="text-xs text-slate-500 font-mono mt-0.5">
                  Valid: {validated.validCount} · Flagged Errors: {validated.errorCount} · Debit {formatCurrencyINR(validated.totalDebit)} · Credit {formatCurrencyINR(validated.totalCredit)}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setStep(5)}
                  className="px-3 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-lg cursor-pointer"
                >
                  Adjust Mapping
                </button>
                {step === 6 ? (
                  <button
                    type="button"
                    onClick={() => setStep(7)}
                    disabled={validated.validCount === 0}
                    className="px-4 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg cursor-pointer disabled:opacity-50"
                  >
                    Preview Normalized Rows →
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => setStep(8)}
                    className="px-4 py-2 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg cursor-pointer"
                  >
                    Continue to Confirm Import →
                  </button>
                )}
              </div>
            </div>

            {validated.unmappedColumnsPreserved.length > 0 && (
              <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg text-xs text-slate-700">
                <strong>Preserved extra columns (never discarded):</strong>{' '}
                {validated.unmappedColumnsPreserved.join(', ')}
              </div>
            )}

            {step === 6 && (
              <>
                {validated.errors.length > 0 ? (
                  <div className="space-y-3">
                    <div className="flex items-center justify-between">
                      <p className="text-xs font-semibold text-red-700">
                        {validated.errors.length} rows flagged with formatting or date issues
                      </p>
                      <button
                        type="button"
                        onClick={downloadErrorReportCsv}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-800 bg-white border border-slate-300 rounded-md cursor-pointer"
                      >
                        <Download className="w-3.5 h-3.5" />
                        <span>Download Error Report (CSV)</span>
                      </button>
                    </div>
                    <div className="overflow-x-auto border border-red-200 rounded-lg">
                      <table className="w-full text-xs text-left">
                        <thead className="bg-red-50 text-red-900 border-b border-red-200">
                          <tr>
                            <th className="px-3 py-2">Row #</th>
                            <th className="px-3 py-2">Field</th>
                            <th className="px-3 py-2">Raw Value</th>
                            <th className="px-3 py-2">Reason</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-red-100">
                          {validated.errors.map((e, i) => (
                            <tr key={i}>
                              <td className="px-3 py-2 font-mono">{e.rowIndex}</td>
                              <td className="px-3 py-2 font-mono">{e.field}</td>
                              <td className="px-3 py-2 font-mono text-slate-700">{e.rawValue || '(empty)'}</td>
                              <td className="px-3 py-2 text-red-800">{e.reason}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                ) : (
                  <div className="p-4 bg-emerald-50 border border-emerald-200 rounded-lg flex items-center gap-2.5 text-xs text-emerald-900">
                    <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
                    <span>All {validated.validCount} rows passed strict Indian date and exact paisa validation with zero errors.</span>
                  </div>
                )}
              </>
            )}

            {step === 7 && (
              <div className="overflow-x-auto border border-slate-200 rounded-lg">
                <table className="w-full text-xs text-left">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                    <tr>
                      <th className="px-3 py-2">Row</th>
                      <th className="px-3 py-2">Date (ISO)</th>
                      <th className="px-3 py-2">Ref / Invoice</th>
                      <th className="px-3 py-2">Particulars</th>
                      <th className="px-3 py-2 text-right">Debit</th>
                      <th className="px-3 py-2 text-right">Credit</th>
                      <th className="px-3 py-2">Flags</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {validated.validRows.slice(0, 25).map((r) => (
                      <tr key={r.rowIndex}>
                        <td className="px-3 py-2 font-mono text-slate-400">{r.rowIndex}</td>
                        <td className="px-3 py-2 font-mono tabular-nums">{formatIndianDate(r.txnDate)}</td>
                        <td className="px-3 py-2 font-mono text-slate-700">
                          {r.invoiceNo || r.referenceNo || r.voucherNo || '—'}
                        </td>
                        <td className="px-3 py-2 text-slate-800 max-w-[260px] truncate">
                          {r.particulars || r.narration || '—'}
                        </td>
                        <td className="px-3 py-2 font-mono tabular-nums text-right">
                          {formatCurrencyINR(r.debit)}
                        </td>
                        <td className="px-3 py-2 font-mono tabular-nums text-right">
                          {formatCurrencyINR(r.credit)}
                        </td>
                        <td className="px-3 py-2 text-[11px] text-amber-700 font-medium">
                          {[r.isDuplicateFlag ? 'Duplicate' : '', r.isReversalFlag ? 'Reversal' : '']
                            .filter(Boolean)
                            .join(' · ') || 'OK'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {step === 8 && validated && extracted && (
          <div className="space-y-5 max-w-2xl">
            <div>
              <h2 className="text-base font-semibold text-slate-900">Step 8: Confirm Dataset Metadata & Store Immutably</h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Once confirmed, all {validated.validCount} source transactions are stored permanently with SHA-256 verification.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Dataset Display Name *</label>
                <input
                  type="text"
                  value={datasetName}
                  onChange={(e) => setDatasetName(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Source Accounting System</label>
                <input
                  type="text"
                  value={sourceSystem}
                  onChange={(e) => setSourceSystem(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Opening Balance (INR; negative for Cr balance)
                </label>
                <input
                  type="text"
                  value={openingBalance}
                  onChange={(e) => setOpeningBalance(e.target.value)}
                  placeholder="0.00 or -45000.00"
                  className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                />
              </div>
              <div className="flex flex-col justify-end text-xs text-slate-600 font-mono">
                <span>Period: {formatIndianDate(validated.periodStart)} to {formatIndianDate(validated.periodEnd)}</span>
                <span>Total Dr: {formatCurrencyINR(validated.totalDebit)} | Cr: {formatCurrencyINR(validated.totalCredit)}</span>
              </div>
            </div>

            <div className="flex items-center gap-3 pt-2">
              <button
                type="button"
                onClick={() => setStep(7)}
                className="px-4 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-lg cursor-pointer"
              >
                Back to Preview
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleConfirmImport()}
                className="px-5 py-2.5 text-sm font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg cursor-pointer disabled:opacity-50"
              >
                {busy ? 'Storing Immutable Dataset...' : 'Confirm & Store Imported Dataset'}
              </button>
            </div>
          </div>
        )}

        {step === 9 && savedDataset && (
          <div className="space-y-4">
            <div className="p-5 bg-emerald-50 border border-emerald-200 rounded-lg">
              <p className="text-sm font-semibold text-emerald-900">
                Step 9 Complete: Dataset Stored Successfully
              </p>
              <p className="text-xs text-emerald-800 mt-1">
                &ldquo;{savedDataset.name}&rdquo; ({savedDataset.rowCount} immutable transactions · Period{' '}
                {formatIndianDate(savedDataset.periodStart)} to {formatIndianDate(savedDataset.periodEnd)}) is now ready for reconciliation.
              </p>
            </div>
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={resetWizard}
                className="px-4 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg cursor-pointer"
              >
                Upload Another Statement
              </button>
              <button
                type="button"
                onClick={() => void handleInspectDataset(savedDataset.id)}
                className="px-4 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-lg cursor-pointer"
              >
                Inspect Stored Rows
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Stored Datasets Library */}
      <div className="bg-white border border-slate-200 rounded-lg">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">Stored Immutable Datasets ({datasets.length})</h2>
            <p className="text-xs text-slate-500">Original imported internal ledgers and external statements</p>
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
              <tr>
                <th className="px-4 py-2.5 font-semibold">Dataset Name</th>
                <th className="px-4 py-2.5 font-semibold">Kind / Scope</th>
                <th className="px-4 py-2.5 font-semibold">Period</th>
                <th className="px-4 py-2.5 font-semibold text-right">Rows</th>
                <th className="px-4 py-2.5 font-semibold text-right">Total Debit</th>
                <th className="px-4 py-2.5 font-semibold text-right">Total Credit</th>
                <th className="px-4 py-2.5 font-semibold text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {datasets.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-8 text-center text-slate-500">
                    No datasets imported yet. Upload an internal ledger and external statement above.
                  </td>
                </tr>
              ) : (
                datasets.map((ds) => (
                  <tr key={ds.id} className="hover:bg-slate-50">
                    <td className="px-4 py-3">
                      <p className="font-semibold text-slate-900">{ds.name}</p>
                      <p className="text-[11px] text-slate-500 font-mono">{ds.originalFileName || ds.sourceSystem}</p>
                    </td>
                    <td className="px-4 py-3 text-slate-600">
                      {ds.datasetKind === 'INTERNAL_LEDGER' ? 'Internal Ledger' : 'External Statement'} · {ds.reconciliationScope}
                    </td>
                    <td className="px-4 py-3 font-mono tabular-nums text-slate-600">
                      {formatIndianDate(ds.periodStart)} – {formatIndianDate(ds.periodEnd)}
                    </td>
                    <td className="px-4 py-3 font-mono tabular-nums text-right text-slate-800">{ds.rowCount}</td>
                    <td className="px-4 py-3 font-mono tabular-nums text-right text-slate-800">
                      {formatCurrencyINR(ds.totalDebit)}
                    </td>
                    <td className="px-4 py-3 font-mono tabular-nums text-right text-slate-800">
                      {formatCurrencyINR(ds.totalCredit)}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <button
                        type="button"
                        onClick={() => void handleInspectDataset(ds.id)}
                        className="inline-flex items-center gap-1 text-teal-700 hover:text-teal-900 font-medium cursor-pointer"
                      >
                        <Eye className="w-3.5 h-3.5" />
                        <span>Inspect</span>
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Immutable Dataset Inspector Modal */}
      {inspectModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-5xl max-h-[85vh] flex flex-col">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">{inspectModal.dataset.name}</h3>
                <p className="text-xs text-slate-500 font-mono">
                  {inspectModal.dataset.datasetKind} · Opening {formatCurrencyINR(inspectModal.dataset.openingBalance)} · Closing {formatCurrencyINR(inspectModal.dataset.closingBalance)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setInspectModal(null)}
                className="p-1.5 text-slate-500 hover:text-slate-900 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="overflow-auto flex-1">
              <table className="w-full text-xs text-left">
                <thead className="bg-slate-50 sticky top-0 border-b border-slate-200">
                  <tr>
                    <th className="px-3 py-2">#</th>
                    <th className="px-3 py-2">Date</th>
                    <th className="px-3 py-2">Invoice / Ref</th>
                    <th className="px-3 py-2">Particulars</th>
                    <th className="px-3 py-2 text-right">Debit</th>
                    <th className="px-3 py-2 text-right">Credit</th>
                    <th className="px-3 py-2">Preserved Extra Fields</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {inspectModal.transactions.map((t) => (
                    <tr key={t.id}>
                      <td className="px-3 py-2 font-mono text-slate-400">{t.rowIndex}</td>
                      <td className="px-3 py-2 font-mono tabular-nums">{formatIndianDate(t.txnDate)}</td>
                      <td className="px-3 py-2 font-mono">{t.invoiceNo || t.referenceNo || t.voucherNo || '—'}</td>
                      <td className="px-3 py-2 max-w-[240px] truncate">{t.particulars || t.narration}</td>
                      <td className="px-3 py-2 font-mono tabular-nums text-right">{formatCurrencyINR(t.debit)}</td>
                      <td className="px-3 py-2 font-mono tabular-nums text-right">{formatCurrencyINR(t.credit)}</td>
                      <td className="px-3 py-2 font-mono text-[11px] text-slate-500">
                        {Object.keys(t.extraFieldsJson || {}).length
                          ? Object.entries(t.extraFieldsJson)
                              .map(([k, v]) => `${k}: ${v}`)
                              .join(' · ')
                          : '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
