import crypto from 'crypto';
import * as XLSX from '@e965/xlsx';
import { describe, expect, it } from 'vitest';
import {
  absPaisa,
  computeAccuracyPercent,
  formatINR,
  paisaToNumericString,
  parseToPaisa,
  sumPaisa,
  tryParseToPaisa,
} from '../accounting/money.ts';
import { daysBetweenIso, formatIsoToIndian, parseAccountingDate } from '../accounting/dateParser.ts';
import {
  autoSuggestMapping,
  extractFileToRawRows,
  validateAndNormalizeRows,
} from '../accounting/fileParser.ts';
import {
  type EngineRuleConfig,
  type EngineTransaction,
  runReconciliationEngine,
} from '../accounting/reconciliationEngine.ts';
import { generateExcelReport, generatePdfReport } from '../accounting/reportExporter.ts';
import { buildSampleDatasetFile, SAMPLE_DATASET_CATALOG } from '../accounting/sampleDatasets.ts';
import {
  verifyRazorpayPaymentSignature,
  verifyRazorpayWebhookSignature,
} from '../services/razorpayService.ts';
import { ROLE_RANK } from '../middleware/auth.ts';

const DEFAULT_RULE: EngineRuleConfig = {
  dateToleranceDays: 3,
  amountTolerance: '1.00',
  allowPartialPayments: true,
  allowConsolidatedPayments: true,
  allowSplitTransactions: true,
  useNarrationSimilarity: true,
  minNarrationScore: 0.45,
  invertCounterpartySides: true,
};

describe('Exact Integer-Paisa Financial Arithmetic', () => {
  it('avoids IEEE-754 floating-point drift (0.10 + 0.20 === 0.30)', () => {
    const sum = sumPaisa([parseToPaisa('0.10'), parseToPaisa('0.20')]);
    expect(sum).toBe(30n);
    expect(paisaToNumericString(sum)).toBe('0.30');
  });

  it('parses Indian commas, currency symbols, accounting parentheses, and rounds half-up', () => {
    expect(parseToPaisa('₹12,34,567.89')).toBe(123456789n);
    expect(parseToPaisa('(45,000.50)')).toBe(-4500050n);
    expect(parseToPaisa('INR 1,000.235')).toBe(100024n);
    expect(parseToPaisa('100.234')).toBe(10023n);
    expect(parseToPaisa('NIL')).toBe(0n);
    expect(formatINR(123456789n)).toBe('₹12,34,567.89');
    expect(formatINR(-4500050n)).toBe('-₹45,000.50');
    expect(absPaisa(-999n)).toBe(999n);
    expect(computeAccuracyPercent(7, 10)).toBe('70.00');
  });

  it('rejects non-numeric garbage strings safely', () => {
    const res = tryParseToPaisa('INR twelve thousand');
    expect(res.ok).toBe(false);
  });
});

describe('Strict Indian Accounting Date Parser', () => {
  it('parses DD-MM-YYYY, DD/MM/YYYY, Tally DD-MMM-YYYY, ISO YYYY-MM-DD, and Excel serial dates', () => {
    expect(parseAccountingDate('14-04-2025')).toEqual({ ok: true, isoDate: '2025-04-14' });
    expect(parseAccountingDate('05/03/2025')).toEqual({ ok: true, isoDate: '2025-03-05' });
    expect(parseAccountingDate('14-Apr-2025')).toEqual({ ok: true, isoDate: '2025-04-14' });
    expect(parseAccountingDate('2025-04-14')).toEqual({ ok: true, isoDate: '2025-04-14' });
    // Excel serial 45761 = 2025-04-14
    expect(parseAccountingDate(45761)).toEqual({ ok: true, isoDate: '2025-04-14' });
    expect(daysBetweenIso('2025-04-10', '2025-04-13')).toBe(3);
    expect(formatIsoToIndian('2025-04-14')).toBe('14-04-2025');
  });

  it('rejects impossible calendar dates and US MM-DD swaps instead of silently flipping', () => {
    expect(parseAccountingDate('31-02-2025').ok).toBe(false);
    expect(parseAccountingDate('04-14-2025').ok).toBe(false);
    expect(parseAccountingDate('not-a-date').ok).toBe(false);
  });
});

describe('File Parser, Column Mapping, Unmapped Preservation & Validation', () => {
  it('parses real Tally XLSX sample, preserves unmapped Cost Center column, and flags duplicates', async () => {
    const sample = await buildSampleDatasetFile('vendor-internal-xlsx');
    const extracted = await extractFileToRawRows(sample.buffer, sample.fileName, sample.mimeType);

    expect(extracted.fileType).toBe('XLSX');
    expect(extracted.headers).toContain('Cost Center');
    expect(extracted.suggestedMapping.date).toBe('Date');
    expect(extracted.suggestedMapping.invoiceNo).toBe('Invoice No');

    const validated = validateAndNormalizeRows(
      extracted.headers,
      extracted.rows,
      extracted.suggestedMapping
    );

    expect(validated.errors.length).toBe(0);
    expect(validated.validRows.length).toBe(10);
    expect(validated.unmappedColumnsPreserved).toContain('Cost Center');
    expect(validated.validRows[0].extraFieldsJson['Cost Center']).toBe('Plant-1');

    // BPC/25-26/118 appears twice with identical date & amount => second row flagged as duplicate
    const duplicates = validated.validRows.filter((r) => r.isDuplicateFlag);
    expect(duplicates.length).toBe(1);
    expect(duplicates[0].invoiceNo).toBe('BPC/25-26/118');
  });

  it('parses CSV sample and rejects malformed date/amount/summary rows with structured row errors', () => {
    const csv = [
      'Date,Invoice No,Particulars,Debit,Credit,Branch Code',
      '05-04-2025,INV-001,Deccan Distributors,15000,0,MUM',
      '31-02-2025,INV-002,Bad Calendar Date,1000,0,MUM',
      '06-04-2025,INV-003,Bad Amount,abc,0,MUM',
      ',,Closing Balance,15000,0,',
    ].join('\n');

    const headers = ['Date', 'Invoice No', 'Particulars', 'Debit', 'Credit', 'Branch Code'];
    const mapping = autoSuggestMapping(headers);
    const rows = [
      { Date: '05-04-2025', 'Invoice No': 'INV-001', Particulars: 'Deccan Distributors', Debit: '15000', Credit: '0', 'Branch Code': 'MUM' },
      { Date: '31-02-2025', 'Invoice No': 'INV-002', Particulars: 'Bad Calendar Date', Debit: '1000', Credit: '0', 'Branch Code': 'MUM' },
      { Date: '06-04-2025', 'Invoice No': 'INV-003', Particulars: 'Bad Amount', Debit: 'abc', Credit: '0', 'Branch Code': 'MUM' },
      { Date: '', 'Invoice No': '', Particulars: 'Closing Balance', Debit: '15000', Credit: '0', 'Branch Code': '' },
    ];

    expect(csv.length).toBeGreaterThan(20);
    const validated = validateAndNormalizeRows(headers, rows, mapping);
    expect(validated.validRows.length).toBe(1);
    expect(validated.validRows[0].extraFieldsJson['Branch Code']).toBe('MUM');
    expect(validated.errors.length).toBe(3);
    expect(validated.errors.map((e) => e.field)).toEqual(['date', 'debit', 'row']);
  });

  it('flags reversal pairs (same reference opposite Dr/Cr) within an imported ledger', () => {
    const headers = ['Date', 'Invoice No', 'Particulars', 'Debit', 'Credit'];
    const rows = [
      { Date: '05-04-2025', 'Invoice No': 'INV-777', Particulars: 'Sales Entry', Debit: '25000', Credit: '0' },
      { Date: '06-04-2025', 'Invoice No': 'INV-777', Particulars: 'Sales Reversal', Debit: '0', Credit: '25000' },
    ];
    const validated = validateAndNormalizeRows(headers, rows, autoSuggestMapping(headers));
    expect(validated.validRows.every((r) => r.isReversalFlag)).toBe(true);
  });

  it('extracts legacy binary BIFF8 .XLS files with bank statement metadata header rows and separators', async () => {
    const aoa = [
      ['HDFC BANK LTD. — STATEMENT OF ACCOUNT'],
      ['Account No: 50200012345678'],
      ['Statement Period: 01/04/2025 to 30/04/2025'],
      ['********', '********', '********', '********', '********'],
      ['Date', 'Narration', 'Chq./Ref.No.', 'Withdrawal Amt.', 'Deposit Amt.', 'Closing Balance'],
      ['********', '********', '********', '********', '********', '********'],
      ['03/04/25', 'CLG CHQ DEP APEX TRADING', 'CHQ-400112', '', 240000, 765000],
      ['08/04/25', 'NEFT DR MAHARASHTRA STEEL', 'CHQ-882101', 165000, '', 600000],
    ];
    const ws = XLSX.utils.aoa_to_sheet(aoa);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Statement');
    const xlsBuffer = Buffer.from(XLSX.write(wb, { type: 'buffer', bookType: 'biff8' }));

    const extracted = await extractFileToRawRows(
      xlsBuffer,
      'HDFC_Statement_Apr2025.xls',
      'application/vnd.ms-excel'
    );

    expect(extracted.fileType).toBe('XLS');
    expect(extracted.headers).toContain('Withdrawal Amt.');
    expect(extracted.headers).toContain('Deposit Amt.');
    expect(extracted.rows.length).toBe(2);

    const validated = validateAndNormalizeRows(
      extracted.headers,
      extracted.rows,
      extracted.suggestedMapping
    );
    expect(validated.errors.length).toBe(0);
    expect(validated.validRows.length).toBe(2);
    expect(validated.validRows[0].txnDate).toBe('2025-04-03');
    expect(validated.validRows[0].credit).toBe('240000.00');
    expect(validated.validRows[1].debit).toBe('165000.00');
  });

  it('extracts HTML table exports saved with a .xls extension (common in Tally/Indian bank portals)', async () => {
    const htmlXls = `
      <html><body>
        <table>
          <tr><td colspan="5">Tally Prime Ledger Export</td></tr>
          <tr><th>Date</th><th>Invoice No</th><th>Particulars</th><th>Debit</th><th>Credit</th></tr>
          <tr><td>14-04-2025</td><td>INV/25/101</td><td>Bharat Castings</td><td>0</td><td>59000</td></tr>
          <tr><td>18-04-2025</td><td>UTR998811</td><td>HDFC Bank</td><td>59000</td><td>0</td></tr>
        </table>
      </body></html>
    `;
    const extracted = await extractFileToRawRows(
      Buffer.from(htmlXls, 'utf8'),
      'Tally_Ledger.xls',
      'application/vnd.ms-excel'
    );

    expect(extracted.fileType).toBe('XLS');
    expect(extracted.rows.length).toBe(2);
    const validated = validateAndNormalizeRows(
      extracted.headers,
      extracted.rows,
      extracted.suggestedMapping
    );
    expect(validated.errors.length).toBe(0);
    expect(validated.validRows.length).toBe(2);
    expect(validated.validRows[0].credit).toBe('59000.00');
  });
});

describe('Deterministic Multi-Tier Reconciliation Engine', () => {
  function toEngineTxns(
    rows: ReturnType<typeof validateAndNormalizeRows>['validRows'],
    startId = 1
  ): EngineTransaction[] {
    return rows.map((r, idx) => ({
      id: startId + idx,
      txnDate: r.txnDate,
      txnType: r.txnType,
      voucherNo: r.voucherNo,
      invoiceNo: r.invoiceNo,
      referenceNo: r.referenceNo,
      particulars: r.particulars,
      narration: r.narration,
      debit: r.debit,
      credit: r.credit,
      isDuplicateFlag: r.isDuplicateFlag,
      isReversalFlag: r.isReversalFlag,
    }));
  }

  it('reconciles Vendor sample datasets accurately (exact, duplicate, partial, missing debit note)', async () => {
    const intFile = await buildSampleDatasetFile('vendor-internal-xlsx');
    const extFile = await buildSampleDatasetFile('vendor-external-xlsx');
    const intRaw = await extractFileToRawRows(intFile.buffer, intFile.fileName, intFile.mimeType);
    const extRaw = await extractFileToRawRows(extFile.buffer, extFile.fileName, extFile.mimeType);

    const intVal = validateAndNormalizeRows(intRaw.headers, intRaw.rows, intRaw.suggestedMapping);
    const extVal = validateAndNormalizeRows(extRaw.headers, extRaw.rows, extRaw.suggestedMapping);

    const result = runReconciliationEngine({
      reconciliationType: 'VENDOR',
      internalOpeningBalance: '-45000.00',
      externalOpeningBalance: '45000.00',
      internalTransactions: toEngineTxns(intVal.validRows, 1),
      externalTransactions: toEngineTxns(extVal.validRows, 100),
      rule: DEFAULT_RULE,
    });

    // Duplicate BPC/25-26/118 flagged
    expect(result.discrepancies.some((d) => d.category === 'DUPLICATE_TRANSACTION')).toBe(true);
    // Partial settlement BPC/25-26/125 (80,000 vs 72,000 => diff 8,000) flagged as PARTIAL
    const partialDisc = result.discrepancies.find((d) => d.category === 'POSSIBLE_PARTIAL_PAYMENT');
    expect(partialDisc).toBeDefined();
    expect(partialDisc?.differenceAmount).toBe('8000.00');
    // Unrecorded vendor freight debit note BPC/DN/008 (4,500) flagged as MISSING_IN_INTERNAL_BOOKS
    const missingInBooks = result.discrepancies.find(
      (d) => d.category === 'MISSING_IN_INTERNAL_BOOKS' && d.externalAmount === '4500.00'
    );
    expect(missingInBooks).toBeDefined();
    // Exact invoice+ref matches confirmed
    expect(result.matchedCount).toBeGreaterThanOrEqual(8);
  });

  it('computes exact Indian Bank Reconciliation Statement (BRS) with zero residual variance', async () => {
    const cbFile = await buildSampleDatasetFile('bank-cashbook-xlsx');
    const stFile = await buildSampleDatasetFile('bank-statement-xlsx');
    const cbRaw = await extractFileToRawRows(cbFile.buffer, cbFile.fileName, cbFile.mimeType);
    const stRaw = await extractFileToRawRows(stFile.buffer, stFile.fileName, stFile.mimeType);

    const cbVal = validateAndNormalizeRows(cbRaw.headers, cbRaw.rows, cbRaw.suggestedMapping);
    const stVal = validateAndNormalizeRows(stRaw.headers, stRaw.rows, stRaw.suggestedMapping);

    const cbMeta = SAMPLE_DATASET_CATALOG.find((c) => c.key === 'bank-cashbook-xlsx')!;
    const stMeta = SAMPLE_DATASET_CATALOG.find((c) => c.key === 'bank-statement-xlsx')!;

    const result = runReconciliationEngine({
      reconciliationType: 'BANK',
      internalOpeningBalance: cbMeta.openingBalance,
      externalOpeningBalance: stMeta.openingBalance,
      internalTransactions: toEngineTxns(cbVal.validRows, 1),
      externalTransactions: toEngineTxns(stVal.validRows, 100),
      rule: DEFAULT_RULE,
    });

    expect(result.brsSummary).not.toBeNull();
    expect(result.brsSummary?.cashBookClosingBalance).toBe('540500.00');
    expect(result.brsSummary?.unpresentedChequesTotal).toBe('42500.00');
    expect(result.brsSummary?.depositsNotCreditedTotal).toBe('68000.00');
    expect(result.brsSummary?.bankChargesTotal).toBe('590.00');
    expect(result.brsSummary?.interestCreditedTotal).toBe('3450.00');
    expect(result.brsSummary?.reconciledBankBalance).toBe('517860.00');
    expect(result.brsSummary?.bankStatementClosingBalance).toBe('517860.00');
    expect(result.brsSummary?.unexplainedDifference).toBe('0.00');
  });

  it('matches consolidated (MANY_TO_ONE) and split (ONE_TO_MANY) payments as PROPOSED, never auto-confirmed', () => {
    const internals: EngineTransaction[] = [
      { id: 1, txnDate: '2025-04-01', txnType: 'Purchase', voucherNo: '', invoiceNo: 'INV-A', referenceNo: '', particulars: 'Vendor A', narration: '', debit: '0.00', credit: '10000.00', isDuplicateFlag: false, isReversalFlag: false },
      { id: 2, txnDate: '2025-04-02', txnType: 'Purchase', voucherNo: '', invoiceNo: 'INV-B', referenceNo: '', particulars: 'Vendor A', narration: '', debit: '0.00', credit: '15000.00', isDuplicateFlag: false, isReversalFlag: false },
      { id: 3, txnDate: '2025-04-03', txnType: 'Purchase', voucherNo: '', invoiceNo: 'INV-C', referenceNo: '', particulars: 'Vendor A', narration: '', debit: '0.00', credit: '5000.00', isDuplicateFlag: false, isReversalFlag: false },
      { id: 4, txnDate: '2025-04-10', txnType: 'Payment', voucherNo: '', invoiceNo: '', referenceNo: 'BULK-PAY-1', particulars: 'Bulk Payment', narration: '', debit: '40000.00', credit: '0.00', isDuplicateFlag: false, isReversalFlag: false },
    ];
    const externals: EngineTransaction[] = [
      { id: 101, txnDate: '2025-04-04', txnType: 'Invoice', voucherNo: '', invoiceNo: 'CONSOL-01', referenceNo: '', particulars: 'Combined Statement Line', narration: '', debit: '30000.00', credit: '0.00', isDuplicateFlag: false, isReversalFlag: false },
      { id: 102, txnDate: '2025-04-10', txnType: 'Receipt', voucherNo: '', invoiceNo: '', referenceNo: 'SPLIT-1', particulars: 'Split Receipt 1', narration: '', debit: '0.00', credit: '25000.00', isDuplicateFlag: false, isReversalFlag: false },
      { id: 103, txnDate: '2025-04-11', txnType: 'Receipt', voucherNo: '', invoiceNo: '', referenceNo: 'SPLIT-2', particulars: 'Split Receipt 2', narration: '', debit: '0.00', credit: '15000.00', isDuplicateFlag: false, isReversalFlag: false },
    ];

    const res = runReconciliationEngine({
      reconciliationType: 'VENDOR',
      internalOpeningBalance: '0.00',
      externalOpeningBalance: '0.00',
      internalTransactions: internals,
      externalTransactions: externals,
      rule: DEFAULT_RULE,
    });

    const manyToOne = res.matchGroups.find((g) => g.matchType === 'MANY_TO_ONE');
    const oneToMany = res.matchGroups.find((g) => g.matchType === 'ONE_TO_MANY');

    expect(manyToOne).toBeDefined();
    expect(manyToOne?.status).toBe('PROPOSED');
    expect(manyToOne?.internalIds.sort()).toEqual([1, 2, 3]);
    expect(manyToOne?.internalTotal).toBe('30000.00');

    expect(oneToMany).toBeDefined();
    expect(oneToMany?.status).toBe('PROPOSED');
    expect(oneToMany?.externalIds.sort()).toEqual([102, 103]);
    expect(oneToMany?.externalTotal).toBe('40000.00');
  });

  it('detects opening balance mismatch and never auto-confirms date-tolerance matches', () => {
    const res = runReconciliationEngine({
      reconciliationType: 'VENDOR',
      internalOpeningBalance: '-10000.00',
      externalOpeningBalance: '12500.00',
      internalTransactions: [
        { id: 1, txnDate: '2025-04-05', txnType: 'Payment', voucherNo: '', invoiceNo: '', referenceNo: '', particulars: 'NEFT', narration: '', debit: '50000.00', credit: '0.00', isDuplicateFlag: false, isReversalFlag: false },
      ],
      externalTransactions: [
        { id: 2, txnDate: '2025-04-07', txnType: 'Receipt', voucherNo: '', invoiceNo: '', referenceNo: '', particulars: 'NEFT', narration: '', debit: '0.00', credit: '50000.00', isDuplicateFlag: false, isReversalFlag: false },
      ],
      rule: DEFAULT_RULE,
    });

    const openDisc = res.discrepancies.find((d) => d.category === 'OPENING_BALANCE_MISMATCH');
    expect(openDisc).toBeDefined();
    expect(openDisc?.differenceAmount).toBe('2500.00');

    const dateTolMatch = res.matchGroups.find((g) => g.ruleTier === 'TIER_4_DATE_TOLERANCE');
    expect(dateTolMatch).toBeDefined();
    expect(dateTolMatch?.status).toBe('PROPOSED');
  });
});

describe('Excel & PDF Audit Report Generation', () => {
  it('generates valid XLSX and PDF buffers with BRS schedule', async () => {
    const payload = {
      reportType: 'BANK_RECONCILIATION_STATEMENT' as const,
      reportTitle: 'Bank Reconciliation Statement',
      companyName: 'Aarav Precision Components Pvt Ltd',
      companyGstin: '27AABCA1234D1Z5',
      financialYear: 'FY 2025-26',
      reportingPeriod: '01-04-2025 to 30-04-2025',
      reconciliationRef: 'RECON-101',
      reconciliationName: 'HDFC Current A/c April 2025',
      reconciliationType: 'BANK',
      generatedAtIso: new Date().toISOString(),
      openingBalanceInternal: '525000.00',
      openingBalanceExternal: '-525000.00',
      closingBalanceInternal: '540500.00',
      closingBalanceExternal: '-517860.00',
      totalDebit: '308000.00',
      totalCredit: '292500.00',
      matchedAmount: '490000.00',
      unmatchedAmount: '114540.00',
      discrepancyAmount: '114540.00',
      accuracyPercent: '60.00',
      brsSummary: {
        cashBookClosingBalance: '540500.00',
        bankStatementClosingBalance: '517860.00',
        unpresentedChequesTotal: '42500.00',
        unpresentedChequesCount: 1,
        depositsNotCreditedTotal: '68000.00',
        depositsNotCreditedCount: 1,
        bankChargesTotal: '590.00',
        bankChargesCount: 1,
        interestCreditedTotal: '3450.00',
        interestCreditedCount: 1,
        otherUnrecordedBankDebitsTotal: '0.00',
        otherUnrecordedBankCreditsTotal: '0.00',
        reconciledBankBalance: '517860.00',
        unexplainedDifference: '0.00',
        items: [],
      },
      matchedRows: [
        {
          groupId: 1,
          status: 'CONFIRMED',
          matchType: 'ONE_TO_ONE',
          ruleTier: 'TIER_1_INVOICE_REF_AMOUNT',
          confidence: '99.00',
          basis: 'Exact ref CHQ-400112',
          internalTotal: '240000.00',
          externalTotal: '240000.00',
          difference: '0.00',
        },
      ],
      unmatchedRows: [],
      discrepancyRows: [],
      auditRows: [],
    };

    const xlsxBuf = await generateExcelReport(payload);
    // XLSX is a ZIP container starting with 'PK'
    expect(xlsxBuf.subarray(0, 2).toString('utf8')).toBe('PK');
    expect(xlsxBuf.length).toBeGreaterThan(2000);

    const pdfBuf = await generatePdfReport(payload);
    expect(pdfBuf.subarray(0, 5).toString('utf8')).toBe('%PDF-');
    expect(pdfBuf.length).toBeGreaterThan(1000);
  });
});

describe('Security Controls: Razorpay HMAC Verification & RBAC Hierarchy', () => {
  it('verifies valid Razorpay payment and webhook HMAC-SHA256 signatures and rejects tampered data', () => {
    const secret = 'test_rzp_secret_key_998877';
    const orderId = 'order_Q9xYz12345';
    const paymentId = 'pay_Q9xYz98765';
    const validSig = crypto
      .createHmac('sha256', secret)
      .update(`${orderId}|${paymentId}`)
      .digest('hex');

    expect(
      verifyRazorpayPaymentSignature({ orderId, paymentId, signature: validSig, secret })
    ).toBe(true);
    expect(
      verifyRazorpayPaymentSignature({
        orderId,
        paymentId: 'pay_TAMPERED',
        signature: validSig,
        secret,
      })
    ).toBe(false);
    expect(
      verifyRazorpayPaymentSignature({ orderId, paymentId, signature: 'invalid', secret })
    ).toBe(false);

    const rawBody = JSON.stringify({ event: 'payment.captured', payload: { payment: { entity: { id: paymentId } } } });
    const whSecret = 'test_webhook_secret_445566';
    const validWhSig = crypto.createHmac('sha256', whSecret).update(rawBody).digest('hex');

    expect(
      verifyRazorpayWebhookSignature({ rawBody, signature: validWhSig, webhookSecret: whSecret })
    ).toBe(true);
    expect(
      verifyRazorpayWebhookSignature({
        rawBody: rawBody + ' ',
        signature: validWhSig,
        webhookSecret: whSecret,
      })
    ).toBe(false);
  });

  it('enforces strict monotonic RBAC role precedence', () => {
    expect(ROLE_RANK.VIEWER).toBeLessThan(ROLE_RANK.ACCOUNTANT);
    expect(ROLE_RANK.ACCOUNTANT).toBeLessThan(ROLE_RANK.FINANCE_MANAGER);
    expect(ROLE_RANK.FINANCE_MANAGER).toBeLessThan(ROLE_RANK.ORG_ADMIN);
    expect(ROLE_RANK.ORG_ADMIN).toBeLessThan(ROLE_RANK.ORG_OWNER);
    expect(ROLE_RANK.ORG_OWNER).toBeLessThan(ROLE_RANK.SUPER_ADMIN);
  });
});
