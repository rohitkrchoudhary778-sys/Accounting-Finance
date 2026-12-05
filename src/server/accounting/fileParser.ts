import crypto from 'crypto';
import ExcelJS from 'exceljs';
import * as XLSX from '@e965/xlsx';
import { parse as parseCsv } from 'csv-parse/sync';
import { extractText } from 'unpdf';
import { parseAccountingDate } from './dateParser.ts';
import { tryParseToPaisa, paisaToNumericString, sumPaisa } from './money.ts';

export type StandardFieldKey =
  | 'date'
  | 'txnType'
  | 'voucherNo'
  | 'invoiceNo'
  | 'referenceNo'
  | 'particulars'
  | 'debit'
  | 'credit'
  | 'amount'
  | 'runningBalance'
  | 'narration';

export type ColumnMapping = Partial<Record<StandardFieldKey, string>>;

export interface ExtractedRawDataset {
  fileType: 'XLSX' | 'XLS' | 'CSV' | 'PDF' | 'SCANNED_PDF';
  sha256Hash: string;
  headers: string[];
  rows: Record<string, string>[];
  suggestedMapping: ColumnMapping;
  warnings: string[];
  requiresOcr?: boolean;
}

export interface ValidationErrorItem {
  rowIndex: number;
  field: string;
  rawValue: string;
  reason: string;
}

export interface NormalizedTransactionRow {
  rowIndex: number;
  txnDate: string;
  originalDateRaw: string;
  txnType: string;
  voucherNo: string;
  invoiceNo: string;
  referenceNo: string;
  particulars: string;
  narration: string;
  debit: string;
  credit: string;
  debitPaisa: bigint;
  creditPaisa: bigint;
  runningBalance: string | null;
  extraFieldsJson: Record<string, string>;
  fingerprint: string;
  isDuplicateFlag: boolean;
  isReversalFlag: boolean;
}

export interface ValidatedImportResult {
  validRows: NormalizedTransactionRow[];
  errors: ValidationErrorItem[];
  totalRows: number;
  totalDebit: string;
  totalCredit: string;
  periodStart: string;
  periodEnd: string;
  unmappedColumnsPreserved: string[];
}

const HEADER_ALIASES: Record<StandardFieldKey, RegExp[]> = {
  date: [/^date$/i, /txn\s*date/i, /voucher\s*date/i, /posting\s*date/i, /value\s*date/i, /bill\s*date/i, /doc\s*date/i],
  txnType: [/vch\s*type/i, /voucher\s*type/i, /txn\s*type/i, /transaction\s*type/i, /^type$/i, /entry\s*type/i],
  voucherNo: [/vch\s*no/i, /voucher\s*no/i, /voucher\s*number/i, /doc\s*no/i, /document\s*number/i],
  invoiceNo: [/inv\s*no/i, /invoice\s*no/i, /invoice\s*number/i, /bill\s*no/i, /bill\s*number/i],
  referenceNo: [/ref\s*no/i, /reference/i, /chq/i, /cheque/i, /utr/i, /instrument/i],
  particulars: [/particulars/i, /party/i, /ledger/i, /account\s*name/i, /description/i, /details/i],
  debit: [/^debit$/i, /^dr\.?$/i, /debit\s*amt/i, /debit\s*amount/i, /withdrawal/i, /dr\s*amount/i],
  credit: [/^credit$/i, /^cr\.?$/i, /credit\s*amt/i, /credit\s*amount/i, /deposit/i, /cr\s*amount/i],
  amount: [/^amount$/i, /net\s*amount/i, /txn\s*amount/i],
  runningBalance: [/balance/i, /running\s*bal/i, /closing\s*bal/i],
  narration: [/narration/i, /remarks/i, /memo/i, /note/i],
};

export function autoSuggestMapping(headers: string[]): ColumnMapping {
  const mapping: ColumnMapping = {};
  const used = new Set<string>();

  for (const field of Object.keys(HEADER_ALIASES) as StandardFieldKey[]) {
    const patterns = HEADER_ALIASES[field];
    for (const h of headers) {
      if (used.has(h)) continue;
      if (patterns.some((p) => p.test(h.trim()))) {
        mapping[field] = h;
        used.add(h);
        break;
      }
    }
  }

  return mapping;
}

function normalizeCellValue(val: unknown): string {
  if (val === null || val === undefined) return '';
  if (val instanceof Date) {
    // Guard against SheetJS/Excel floating-point sub-minute rounding (e.g. 23:59:17Z -> next day 00:00:00Z)
    const adjusted = new Date(val.getTime() + 120_000);
    const y = adjusted.getUTCFullYear();
    const m = String(adjusted.getUTCMonth() + 1).padStart(2, '0');
    const d = String(adjusted.getUTCDate()).padStart(2, '0');
    return `${d}-${m}-${y}`;
  }
  if (typeof val === 'object') {
    const obj = val as Record<string, unknown>;
    if ('result' in obj && obj.result !== undefined) return normalizeCellValue(obj.result);
    if ('text' in obj && typeof obj.text === 'string') return obj.text.trim();
    if ('richText' in obj && Array.isArray(obj.richText)) {
      return obj.richText.map((rt: { text?: string }) => rt.text ?? '').join('').trim();
    }
  }
  return String(val).trim();
}

function isDecorativeSeparatorRow(cells: string[]): boolean {
  const nonEmpty = cells.map((c) => c.trim()).filter(Boolean);
  if (nonEmpty.length === 0) return true;
  return nonEmpty.every((c) => /^[*=\-_~.\s]+$/.test(c));
}

function scoreHeaderRow(cells: string[]): number {
  const nonEmpty = cells.map((c) => c.trim()).filter(Boolean);
  if (nonEmpty.length < 2) return 0;
  const joined = nonEmpty.join(' ').toLowerCase();

  let score = 0;
  if (/\b(date|dt|txn\s*date|posting\s*date|value\s*dt|value\s*date|voucher\s*date)\b/i.test(joined)) score += 4;
  if (/\b(particulars|narration|description|details|party|ledger)\b/i.test(joined)) score += 3;
  if (/\b(debit|dr\.?|withdrawal|withdrawals)\b/i.test(joined)) score += 3;
  if (/\b(credit|cr\.?|deposit|deposits)\b/i.test(joined)) score += 3;
  if (/\b(amount|amt|balance|closing\s*bal)\b/i.test(joined)) score += 2;
  if (/\b(vch|voucher|invoice|inv|bill|ref|reference|chq|cheque|utr)\b/i.test(joined)) score += 2;

  // Penalize rows that look like actual transaction data (starting with a date or currency number)
  if (/^\d{1,2}[-/.]\d{1,2}[-/.]\d{2,4}$/.test(nonEmpty[0])) score -= 6;
  return score;
}

function matrixToHeadersAndRows(matrix: string[][]): { headers: string[]; rows: Record<string, string>[] } {
  const cleaned = matrix.filter((r) => !isDecorativeSeparatorRow(r));
  if (cleaned.length < 2) {
    throw new Error('Spreadsheet must contain a header row and at least one transaction row.');
  }

  let headerIdx = 0;
  let bestScore = -1;
  const scanLimit = Math.min(cleaned.length, 50);

  for (let i = 0; i < scanLimit; i++) {
    const score = scoreHeaderRow(cleaned[i]);
    if (score > bestScore) {
      bestScore = score;
      headerIdx = i;
    }
  }

  // Fallback if no accounting header keywords were detected
  if (bestScore < 4) {
    const fallbackIdx = cleaned.findIndex((r) => r.filter(Boolean).length >= 3);
    if (fallbackIdx >= 0) headerIdx = fallbackIdx;
  }

  const rawHeaders = cleaned[headerIdx].map((h, i) => (h ? h : `Column_${i + 1}`));
  const headers = deduplicateHeaders(rawHeaders);
  const rows: Record<string, string>[] = [];

  for (let i = headerIdx + 1; i < cleaned.length; i++) {
    const r = cleaned[i];
    if (isDecorativeSeparatorRow(r)) continue;
    const obj: Record<string, string> = {};
    headers.forEach((h, idx) => {
      obj[h] = r[idx] ?? '';
    });
    rows.push(obj);
  }

  return { headers, rows };
}

function extractSpreadsheetViaSheetJs(
  buffer: Buffer,
  fileType: 'XLS' | 'XLSX',
  sha256Hash: string,
  warnings: string[]
): ExtractedRawDataset {
  const workbook = XLSX.read(buffer, {
    type: 'buffer',
    cellDates: true,
    cellText: false,
  });

  if (!workbook.SheetNames || workbook.SheetNames.length === 0) {
    throw new Error('The Excel workbook contains no worksheets.');
  }

  // Pick the first worksheet that has non-empty cells
  let chosenMatrix: string[][] = [];
  for (const name of workbook.SheetNames) {
    const ws = workbook.Sheets[name];
    if (!ws) continue;
    const aoa = XLSX.utils.sheet_to_json<unknown[]>(ws, {
      header: 1,
      raw: true,
      defval: '',
    });
    const normalized = aoa
      .map((row) => (Array.isArray(row) ? row.map((cell) => normalizeCellValue(cell)) : []))
      .filter((row) => row.some((v) => v !== ''));
    if (normalized.length >= 2) {
      chosenMatrix = normalized;
      break;
    }
  }

  if (chosenMatrix.length < 2) {
    throw new Error('Excel sheet must contain a header row and at least one transaction row.');
  }

  const { headers, rows } = matrixToHeadersAndRows(chosenMatrix);
  return {
    fileType,
    sha256Hash,
    headers,
    rows,
    suggestedMapping: autoSuggestMapping(headers),
    warnings,
  };
}

export async function extractFileToRawRows(
  buffer: Buffer,
  fileName: string,
  mimeType: string
): Promise<ExtractedRawDataset> {
  const sha256Hash = crypto.createHash('sha256').update(buffer).digest('hex');
  const ext = fileName.toLowerCase().split('.').pop() || '';
  const warnings: string[] = [];

  if (ext === 'csv' || mimeType === 'text/csv') {
    const content = buffer.toString('utf8').replace(/^\uFEFF/, '');
    const records = parseCsv(content, {
      columns: false,
      skip_empty_lines: true,
      relax_column_count: true,
      trim: true,
    }) as string[][];

    if (records.length === 0) {
      throw new Error('The uploaded CSV file contains no rows.');
    }

    // Locate header row (first row with >= 2 non-empty cells)
    let headerIdx = records.findIndex((r) => r.filter((c) => c && c.trim()).length >= 2);
    if (headerIdx < 0) headerIdx = 0;

    const rawHeaders = records[headerIdx].map((h, i) => (h?.trim() ? h.trim() : `Column_${i + 1}`));
    const headers = deduplicateHeaders(rawHeaders);

    const rows: Record<string, string>[] = [];
    for (let i = headerIdx + 1; i < records.length; i++) {
      const rec = records[i];
      if (!rec || rec.every((c) => !c || !c.trim())) continue;
      const obj: Record<string, string> = {};
      headers.forEach((h, idx) => {
        obj[h] = (rec[idx] ?? '').trim();
      });
      rows.push(obj);
    }

    return {
      fileType: 'CSV',
      sha256Hash,
      headers,
      rows,
      suggestedMapping: autoSuggestMapping(headers),
      warnings,
    };
  }

  if (ext === 'xlsx' || mimeType.includes('spreadsheetml')) {
    try {
      const workbook = new ExcelJS.Workbook();
      await workbook.xlsx.load(buffer as unknown as ExcelJS.Buffer);
      const sheet = workbook.worksheets[0];
      if (!sheet) {
        throw new Error('The Excel workbook has no worksheets.');
      }

      const matrix: string[][] = [];
      sheet.eachRow({ includeEmpty: false }, (row) => {
        const vals: string[] = [];
        for (let col = 1; col <= row.cellCount; col++) {
          vals.push(normalizeCellValue(row.getCell(col).value));
        }
        if (vals.some((v) => v !== '')) {
          matrix.push(vals);
        }
      });

      const { headers, rows } = matrixToHeadersAndRows(matrix);
      return {
        fileType: 'XLSX',
        sha256Hash,
        headers,
        rows,
        suggestedMapping: autoSuggestMapping(headers),
        warnings,
      };
    } catch {
      // Some ERP/bank tools save BIFF .xls or HTML/XML spreadsheets with a .xlsx extension
      return extractSpreadsheetViaSheetJs(buffer, 'XLSX', sha256Hash, warnings);
    }
  }

  if (ext === 'xls' || mimeType === 'application/vnd.ms-excel') {
    return extractSpreadsheetViaSheetJs(buffer, 'XLS', sha256Hash, warnings);
  }

  if (ext === 'pdf' || mimeType === 'application/pdf') {
    try {
      const parsed = await extractText(new Uint8Array(buffer));
      const fullText = Array.isArray(parsed.text) ? parsed.text.join('\n') : String(parsed.text ?? '');
      const lines = fullText
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter((l) => l.length > 0);

      if (lines.length < 2 || fullText.trim().length < 30) {
        return {
          fileType: 'SCANNED_PDF',
          sha256Hash,
          headers: [],
          rows: [],
          suggestedMapping: {},
          warnings: [
            'No selectable text layer detected in this PDF. Use AI OCR Extraction to extract structured rows.',
          ],
          requiresOcr: true,
        };
      }

      const extracted = parseTextLinesIntoTable(lines);
      if (extracted.rows.length === 0) {
        return {
          fileType: 'SCANNED_PDF',
          sha256Hash,
          headers: [],
          rows: [],
          suggestedMapping: {},
          warnings: [
            'PDF text layout is irregular. Trigger AI Structured Statement Extraction to parse rows accurately.',
          ],
          requiresOcr: true,
        };
      }

      return {
        fileType: 'PDF',
        sha256Hash,
        headers: extracted.headers,
        rows: extracted.rows,
        suggestedMapping: autoSuggestMapping(extracted.headers),
        warnings,
      };
    } catch {
      return {
        fileType: 'SCANNED_PDF',
        sha256Hash,
        headers: [],
        rows: [],
        suggestedMapping: {},
        warnings: ['Standard PDF parser could not decode this layout. AI OCR Extraction is recommended.'],
        requiresOcr: true,
      };
    }
  }

  if (['png', 'jpg', 'jpeg', 'webp'].includes(ext) || mimeType.startsWith('image/')) {
    return {
      fileType: 'SCANNED_PDF',
      sha256Hash,
      headers: [],
      rows: [],
      suggestedMapping: {},
      warnings: ['Scanned statement image detected. Run AI OCR Extraction to structure accounting entries.'],
      requiresOcr: true,
    };
  }

  throw new Error(`Unsupported file type ".${ext}". Supported formats: XLSX, XLS, CSV, PDF, and scanned statement images.`);
}

function deduplicateHeaders(rawHeaders: string[]): string[] {
  const counts = new Map<string, number>();
  return rawHeaders.map((h) => {
    const clean = h.replace(/\s+/g, ' ').trim();
    const c = counts.get(clean) ?? 0;
    counts.set(clean, c + 1);
    return c === 0 ? clean : `${clean}_${c + 1}`;
  });
}

function parseTextLinesIntoTable(lines: string[]): { headers: string[]; rows: Record<string, string>[] } {
  const datePrefixRegex = /^(\d{1,2}[-/.]\d{1,2}[-/.]\d{2,4}|\d{1,2}[-\s][A-Za-z]{3}[-\s]\d{2,4}|\d{4}-\d{2}-\d{2})\b/;
  const headers = ['Date', 'Reference', 'Particulars', 'Debit', 'Credit', 'Balance'];
  const rows: Record<string, string>[] = [];

  for (const line of lines) {
    const dateMatch = line.match(datePrefixRegex);
    if (!dateMatch) continue;
    const dateStr = dateMatch[1];
    const rest = line.slice(dateMatch[0].length).trim();

    // Split by multi-space or tab first
    const tokens = rest.split(/\s{2,}|\t+/).map((t) => t.trim()).filter(Boolean);
    if (tokens.length >= 2) {
      const numericTokens = tokens.filter((t) => /^[\d,]+(?:\.\d{1,2})?(?:\s*(?:Dr|Cr))?$/i.test(t));
      const textTokens = tokens.filter((t) => !numericTokens.includes(t));
      rows.push({
        Date: dateStr,
        Reference: textTokens.length > 1 ? textTokens[0] : '',
        Particulars: textTokens.length > 1 ? textTokens.slice(1).join(' ') : (textTokens[0] ?? ''),
        Debit: numericTokens[0] ?? '0.00',
        Credit: numericTokens[1] ?? '0.00',
        Balance: numericTokens[2] ?? '',
      });
    }
  }

  return { headers, rows };
}

function isSummaryOrTotalRow(row: Record<string, string>, mapping: ColumnMapping): boolean {
  const dateVal = mapping.date ? (row[mapping.date] ?? '').trim().toLowerCase() : '';
  const partVal = mapping.particulars ? (row[mapping.particulars] ?? '').trim().toLowerCase() : '';
  const summaryKeywords = ['opening balance', 'closing balance', 'grand total', 'total', 'carried forward', 'brought forward'];
  if (!dateVal && summaryKeywords.some((k) => partVal.includes(k))) return true;
  if (summaryKeywords.some((k) => dateVal === k)) return true;
  return false;
}

export function validateAndNormalizeRows(
  headers: string[],
  rawRows: Record<string, string>[],
  mapping: ColumnMapping
): ValidatedImportResult {
  const errors: ValidationErrorItem[] = [];
  const validRows: NormalizedTransactionRow[] = [];

  if (!mapping.date) {
    throw new Error('Column mapping requires a "Date" column.');
  }
  if (!mapping.debit && !mapping.credit && !mapping.amount) {
    throw new Error('Column mapping requires at least "Debit", "Credit", or "Amount" columns.');
  }

  const mappedColumns = new Set(Object.values(mapping).filter(Boolean) as string[]);
  const unmappedColumnsPreserved = headers.filter((h) => !mappedColumns.has(h));

  const fingerprintCounts = new Map<string, number>();

  rawRows.forEach((raw, idx) => {
    const rowIndex = idx + 1;

    // Preserve summary rows notice? Wait: skip pure empty rows, flag summary rows cleanly without silently crashing
    if (Object.values(raw).every((v) => !v || !v.trim())) {
      return;
    }

    if (isSummaryOrTotalRow(raw, mapping)) {
      errors.push({
        rowIndex,
        field: 'row',
        rawValue: raw[mapping.particulars || mapping.date || headers[0]] || 'Summary Row',
        reason: 'Detected ledger summary/balance row (enter Opening/Closing balance in dataset metadata instead of transaction rows).',
      });
      return;
    }

    const originalDateRaw = mapping.date ? (raw[mapping.date] ?? '').trim() : '';
    const parsedDate = parseAccountingDate(originalDateRaw);
    if (!parsedDate.ok) {
      errors.push({
        rowIndex,
        field: 'date',
        rawValue: originalDateRaw,
        reason: parsedDate.error,
      });
      return;
    }

    let debitPaisa = 0n;
    let creditPaisa = 0n;

    if (mapping.debit || mapping.credit) {
      const rawDr = mapping.debit ? (raw[mapping.debit] ?? '').trim() : '';
      const rawCr = mapping.credit ? (raw[mapping.credit] ?? '').trim() : '';

      const drParsed = tryParseToPaisa(rawDr.replace(/\s*(dr|cr)\.?$/i, ''));
      const crParsed = tryParseToPaisa(rawCr.replace(/\s*(dr|cr)\.?$/i, ''));

      if (!drParsed.ok) {
        errors.push({ rowIndex, field: 'debit', rawValue: rawDr, reason: drParsed.error });
        return;
      }
      if (!crParsed.ok) {
        errors.push({ rowIndex, field: 'credit', rawValue: rawCr, reason: crParsed.error });
        return;
      }

      debitPaisa = drParsed.paisa;
      creditPaisa = crParsed.paisa;

      // Handle negative entries cleanly (reversals in Debit/Credit columns)
      if (debitPaisa < 0n && creditPaisa === 0n) {
        // Keep negative sign detectable for reversal flagging, or move polarity carefully
      }
    } else if (mapping.amount) {
      const rawAmt = (raw[mapping.amount] ?? '').trim();
      const isCrSuffix = /\bcr\.?$/i.test(rawAmt);
      const isDrSuffix = /\bdr\.?$/i.test(rawAmt);
      const cleanAmt = rawAmt.replace(/\s*(dr|cr)\.?$/i, '');
      const parsed = tryParseToPaisa(cleanAmt);
      if (!parsed.ok) {
        errors.push({ rowIndex, field: 'amount', rawValue: rawAmt, reason: parsed.error });
        return;
      }
      if (isCrSuffix) {
        creditPaisa = parsed.paisa >= 0n ? parsed.paisa : -parsed.paisa;
      } else if (isDrSuffix) {
        debitPaisa = parsed.paisa >= 0n ? parsed.paisa : -parsed.paisa;
      } else if (parsed.paisa >= 0n) {
        debitPaisa = parsed.paisa;
      } else {
        creditPaisa = -parsed.paisa;
      }
    }

    if (debitPaisa === 0n && creditPaisa === 0n) {
      errors.push({
        rowIndex,
        field: 'amount',
        rawValue: '0.00',
        reason: 'Both Debit and Credit are zero. Zero-value rows cannot be reconciled.',
      });
      return;
    }

    let runningBalance: string | null = null;
    if (mapping.runningBalance) {
      const rawBal = (raw[mapping.runningBalance] ?? '').trim();
      if (rawBal) {
        const isCr = /\bcr\.?$/i.test(rawBal);
        const balParsed = tryParseToPaisa(rawBal.replace(/\s*(dr|cr)\.?$/i, ''));
        if (balParsed.ok) {
          runningBalance = paisaToNumericString(isCr && balParsed.paisa > 0n ? -balParsed.paisa : balParsed.paisa);
        }
      }
    }

    // Preserve EVERY unmapped column as extraFieldsJson — never discard!
    const extraFieldsJson: Record<string, string> = {};
    for (const col of unmappedColumnsPreserved) {
      if (raw[col] !== undefined && raw[col] !== '') {
        extraFieldsJson[col] = raw[col];
      }
    }

    const txnType = mapping.txnType ? (raw[mapping.txnType] ?? '').trim() : '';
    const voucherNo = mapping.voucherNo ? (raw[mapping.voucherNo] ?? '').trim() : '';
    const invoiceNo = mapping.invoiceNo ? (raw[mapping.invoiceNo] ?? '').trim() : '';
    const referenceNo = mapping.referenceNo ? (raw[mapping.referenceNo] ?? '').trim() : '';
    const particulars = mapping.particulars ? (raw[mapping.particulars] ?? '').trim() : '';
    const narration = mapping.narration ? (raw[mapping.narration] ?? '').trim() : '';

    const normalizedRef = (invoiceNo || referenceNo || voucherNo).toLowerCase().replace(/[^a-z0-9]/g, '');
    const fingerprint = `${parsedDate.isoDate}|${normalizedRef}|${debitPaisa.toString()}|${creditPaisa.toString()}`;
    const seenCount = fingerprintCounts.get(fingerprint) ?? 0;
    fingerprintCounts.set(fingerprint, seenCount + 1);

    const isReversalFlag =
      debitPaisa < 0n ||
      creditPaisa < 0n ||
      /\b(rev|reversal|cancelled|credit note|debit note|cn|dn)\b/i.test(`${txnType} ${particulars} ${narration}`);

    validRows.push({
      rowIndex,
      txnDate: parsedDate.isoDate,
      originalDateRaw,
      txnType,
      voucherNo,
      invoiceNo,
      referenceNo,
      particulars,
      narration,
      debit: paisaToNumericString(debitPaisa),
      credit: paisaToNumericString(creditPaisa),
      debitPaisa,
      creditPaisa,
      runningBalance,
      extraFieldsJson,
      fingerprint,
      isDuplicateFlag: seenCount > 0,
      isReversalFlag,
    });
  });

  // Mark exact reversal pairs (same ref/amount opposite Dr/Cr within dataset)
  for (let i = 0; i < validRows.length; i++) {
    for (let j = i + 1; j < validRows.length; j++) {
      const a = validRows[i];
      const b = validRows[j];
      const refA = (a.invoiceNo || a.referenceNo || a.voucherNo).toLowerCase().replace(/[^a-z0-9]/g, '');
      const refB = (b.invoiceNo || b.referenceNo || b.voucherNo).toLowerCase().replace(/[^a-z0-9]/g, '');
      if (refA && refA === refB) {
        if ((a.debitPaisa > 0n && a.debitPaisa === b.creditPaisa) || (a.creditPaisa > 0n && a.creditPaisa === b.debitPaisa)) {
          a.isReversalFlag = true;
          b.isReversalFlag = true;
        }
      }
    }
  }

  const dates = validRows.map((r) => r.txnDate).sort();
  const totalDebit = paisaToNumericString(sumPaisa(validRows.map((r) => r.debitPaisa)));
  const totalCredit = paisaToNumericString(sumPaisa(validRows.map((r) => r.creditPaisa)));

  return {
    validRows,
    errors,
    totalRows: rawRows.length,
    totalDebit,
    totalCredit,
    periodStart: dates[0] ?? '',
    periodEnd: dates[dates.length - 1] ?? '',
    unmappedColumnsPreserved,
  };
}
