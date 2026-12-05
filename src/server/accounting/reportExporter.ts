import ExcelJS from 'exceljs';
import PDFDocument from 'pdfkit';
import { formatINR, parseToPaisa } from './money.ts';
import type { BrsSummary } from './reconciliationEngine.ts';

export type ReportType =
  | 'COMPLETE_RECONCILIATION'
  | 'MATCHED_TRANSACTIONS'
  | 'UNMATCHED_TRANSACTIONS'
  | 'DISCREPANCY_REPORT'
  | 'VENDOR_RECONCILIATION'
  | 'CUSTOMER_RECONCILIATION'
  | 'BANK_RECONCILIATION_STATEMENT'
  | 'BRANCH_RECONCILIATION'
  | 'AUDIT_TRAIL'
  | 'RECONCILIATION_SUMMARY';

export interface ReportPayload {
  reportType: ReportType;
  reportTitle: string;
  companyName: string;
  companyGstin: string;
  financialYear: string;
  reportingPeriod: string;
  reconciliationRef: string;
  reconciliationName: string;
  reconciliationType: string;
  generatedAtIso: string;
  openingBalanceInternal: string;
  openingBalanceExternal: string;
  closingBalanceInternal: string;
  closingBalanceExternal: string;
  totalDebit: string;
  totalCredit: string;
  matchedAmount: string;
  unmatchedAmount: string;
  discrepancyAmount: string;
  accuracyPercent: string;
  brsSummary?: BrsSummary | null;
  matchedRows: {
    groupId: number;
    status: string;
    matchType: string;
    ruleTier: string;
    confidence: string;
    basis: string;
    internalTotal: string;
    externalTotal: string;
    difference: string;
  }[];
  unmatchedRows: {
    side: 'INTERNAL' | 'EXTERNAL';
    txnDate: string;
    referenceNo: string;
    particulars: string;
    debit: string;
    credit: string;
  }[];
  discrepancyRows: {
    txnDate: string;
    referenceNo: string;
    particulars: string;
    category: string;
    internalAmount: string;
    externalAmount: string;
    differenceAmount: string;
    resolutionStatus: string;
    suggestedAction: string;
  }[];
  auditRows: {
    timestamp: string;
    actorEmail: string;
    action: string;
    entityType: string;
    summary: string;
  }[];
}

const INR_FORMAT = '"₹"#,##0.00';

export async function generateExcelReport(payload: ReportPayload): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'LedgerFlow';
  wb.created = new Date();

  const summary = wb.addWorksheet('Summary');
  summary.columns = [
    { width: 32 },
    { width: 38 },
    { width: 24 },
    { width: 24 },
  ];

  // Institutional Title Banner
  summary.mergeCells('A1:D1');
  const titleCell = summary.getCell('A1');
  titleCell.value = `LEDGERFLOW — ${payload.reportTitle.toUpperCase()}`;
  titleCell.font = { name: 'Calibri', size: 14, bold: true, color: { argb: 'FFFFFFFF' } };
  titleCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F172A' } };
  titleCell.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
  summary.getRow(1).height = 28;

  const metaRows: [string, string, string, string][] = [
    ['Company Name', payload.companyName, 'GSTIN', payload.companyGstin || 'N/A'],
    ['Financial Year', payload.financialYear, 'Reporting Period', payload.reportingPeriod || 'Full Period'],
    ['Reconciliation Reference', payload.reconciliationRef, 'Generated On (UTC)', payload.generatedAtIso],
    ['Reconciliation Scope', payload.reconciliationType, 'Accuracy %', `${payload.accuracyPercent}%`],
  ];

  metaRows.forEach((r, idx) => {
    const row = summary.addRow(r);
    row.getCell(1).font = { bold: true, color: { argb: 'FF334155' } };
    row.getCell(3).font = { bold: true, color: { argb: 'FF334155' } };
    if (idx % 2 === 0) {
      row.eachCell((c) => {
        c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF8FAFC' } };
      });
    }
  });

  summary.addRow([]);
  const balHeader = summary.addRow(['Financial Summary Metric', 'Amount (INR)', '', '']);
  balHeader.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  balHeader.getCell(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0D9488' } };
  balHeader.getCell(2).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0D9488' } };

  const numericMetrics: [string, string][] = [
    ['Opening Balance (Internal Books)', payload.openingBalanceInternal],
    ['Opening Balance (External Statement)', payload.openingBalanceExternal],
    ['Total Debit', payload.totalDebit],
    ['Total Credit', payload.totalCredit],
    ['Matched Amount', payload.matchedAmount],
    ['Unmatched Amount', payload.unmatchedAmount],
    ['Total Discrepancy Difference', payload.discrepancyAmount],
    ['Closing Balance (Internal Books)', payload.closingBalanceInternal],
    ['Closing Balance (External Statement)', payload.closingBalanceExternal],
  ];

  numericMetrics.forEach(([label, val]) => {
    const r = summary.addRow([label, Number(val)]);
    r.getCell(2).numFmt = INR_FORMAT;
    r.getCell(2).alignment = { horizontal: 'right' };
  });

  if (payload.brsSummary) {
    summary.addRow([]);
    const brsHead = summary.addRow(['Bank Reconciliation Statement (BRS)', 'Amount (INR)', 'Count', 'Effect']);
    brsHead.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    brsHead.eachCell((c) => {
      c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F172A' } };
    });

    const brsLines: [string, number, number | string, string][] = [
      ['Balance as per Cash Book', Number(payload.brsSummary.cashBookClosingBalance), '', 'Base'],
      ['Add: Cheques Issued but Not Presented', Number(payload.brsSummary.unpresentedChequesTotal), payload.brsSummary.unpresentedChequesCount, 'Add (+)'],
      ['Add: Interest Credited by Bank', Number(payload.brsSummary.interestCreditedTotal), payload.brsSummary.interestCreditedCount, 'Add (+)'],
      ['Add: Other Unrecorded Bank Credits', Number(payload.brsSummary.otherUnrecordedBankCreditsTotal), '', 'Add (+)'],
      ['Less: Deposits Not Yet Credited by Bank', Number(payload.brsSummary.depositsNotCreditedTotal), payload.brsSummary.depositsNotCreditedCount, 'Less (-)'],
      ['Less: Bank Charges Not in Cash Book', Number(payload.brsSummary.bankChargesTotal), payload.brsSummary.bankChargesCount, 'Less (-)'],
      ['Less: Other Unrecorded Bank Debits', Number(payload.brsSummary.otherUnrecordedBankDebitsTotal), '', 'Less (-)'],
      ['Reconciled Balance as per Passbook', Number(payload.brsSummary.reconciledBankBalance), '', 'Derived'],
      ['Actual Bank Statement Closing Balance', Number(payload.brsSummary.bankStatementClosingBalance), '', 'Statement'],
      ['Unexplained Residual Variance', Number(payload.brsSummary.unexplainedDifference), '', 'Variance'],
    ];

    brsLines.forEach((line) => {
      const r = summary.addRow(line);
      r.getCell(2).numFmt = INR_FORMAT;
      r.getCell(2).alignment = { horizontal: 'right' };
    });
  }

  // Matched Sheet
  if (
    ['COMPLETE_RECONCILIATION', 'MATCHED_TRANSACTIONS', 'VENDOR_RECONCILIATION', 'CUSTOMER_RECONCILIATION', 'BANK_RECONCILIATION_STATEMENT', 'BRANCH_RECONCILIATION'].includes(payload.reportType)
  ) {
    const ws = wb.addWorksheet('Matched Transactions');
    ws.columns = [
      { header: 'Group ID', key: 'groupId', width: 12 },
      { header: 'Status', key: 'status', width: 14 },
      { header: 'Match Type', key: 'matchType', width: 16 },
      { header: 'Rule Tier', key: 'ruleTier', width: 28 },
      { header: 'Confidence %', key: 'confidence', width: 14 },
      { header: 'Internal Amount', key: 'internalTotal', width: 18 },
      { header: 'External Amount', key: 'externalTotal', width: 18 },
      { header: 'Difference', key: 'difference', width: 16 },
      { header: 'Matching Basis', key: 'basis', width: 48 },
    ];
    styleTableHeader(ws);
    payload.matchedRows.forEach((m) => {
      const r = ws.addRow({
        ...m,
        internalTotal: Number(m.internalTotal),
        externalTotal: Number(m.externalTotal),
        difference: Number(m.difference),
      });
      r.getCell('internalTotal').numFmt = INR_FORMAT;
      r.getCell('externalTotal').numFmt = INR_FORMAT;
      r.getCell('difference').numFmt = INR_FORMAT;
    });
    ws.autoFilter = 'A1:I1';
    ws.views = [{ state: 'frozen', ySplit: 1 }];
  }

  // Unmatched Sheet
  if (
    ['COMPLETE_RECONCILIATION', 'UNMATCHED_TRANSACTIONS', 'VENDOR_RECONCILIATION', 'CUSTOMER_RECONCILIATION', 'BANK_RECONCILIATION_STATEMENT', 'BRANCH_RECONCILIATION'].includes(payload.reportType)
  ) {
    const ws = wb.addWorksheet('Unmatched Transactions');
    ws.columns = [
      { header: 'Source Side', key: 'side', width: 16 },
      { header: 'Date', key: 'txnDate', width: 14 },
      { header: 'Reference / Invoice', key: 'referenceNo', width: 22 },
      { header: 'Particulars', key: 'particulars', width: 42 },
      { header: 'Debit', key: 'debit', width: 18 },
      { header: 'Credit', key: 'credit', width: 18 },
    ];
    styleTableHeader(ws);
    payload.unmatchedRows.forEach((u) => {
      const r = ws.addRow({
        ...u,
        debit: Number(u.debit),
        credit: Number(u.credit),
      });
      r.getCell('debit').numFmt = INR_FORMAT;
      r.getCell('credit').numFmt = INR_FORMAT;
    });
    ws.autoFilter = 'A1:F1';
    ws.views = [{ state: 'frozen', ySplit: 1 }];
  }

  // Discrepancies Sheet
  if (payload.reportType !== 'MATCHED_TRANSACTIONS' && payload.reportType !== 'AUDIT_TRAIL') {
    const ws = wb.addWorksheet('Discrepancies');
    ws.columns = [
      { header: 'Date', key: 'txnDate', width: 14 },
      { header: 'Reference', key: 'referenceNo', width: 20 },
      { header: 'Particulars', key: 'particulars', width: 34 },
      { header: 'Category', key: 'category', width: 28 },
      { header: 'Internal Amount', key: 'internalAmount', width: 18 },
      { header: 'External Amount', key: 'externalAmount', width: 18 },
      { header: 'Difference', key: 'differenceAmount', width: 18 },
      { header: 'Status', key: 'resolutionStatus', width: 14 },
      { header: 'Suggested Action', key: 'suggestedAction', width: 44 },
    ];
    styleTableHeader(ws);
    payload.discrepancyRows.forEach((d) => {
      const r = ws.addRow({
        ...d,
        internalAmount: Number(d.internalAmount),
        externalAmount: Number(d.externalAmount),
        differenceAmount: Number(d.differenceAmount),
      });
      r.getCell('internalAmount').numFmt = INR_FORMAT;
      r.getCell('externalAmount').numFmt = INR_FORMAT;
      r.getCell('differenceAmount').numFmt = INR_FORMAT;
    });
    ws.autoFilter = 'A1:I1';
    ws.views = [{ state: 'frozen', ySplit: 1 }];
  }

  // Audit Trail Sheet
  if (payload.reportType === 'COMPLETE_RECONCILIATION' || payload.reportType === 'AUDIT_TRAIL') {
    const ws = wb.addWorksheet('Audit Trail');
    ws.columns = [
      { header: 'Timestamp (UTC)', key: 'timestamp', width: 24 },
      { header: 'Actor', key: 'actorEmail', width: 28 },
      { header: 'Action', key: 'action', width: 26 },
      { header: 'Entity', key: 'entityType', width: 18 },
      { header: 'Summary', key: 'summary', width: 52 },
    ];
    styleTableHeader(ws);
    payload.auditRows.forEach((a) => ws.addRow(a));
    ws.autoFilter = 'A1:E1';
    ws.views = [{ state: 'frozen', ySplit: 1 }];
  }

  const out = await wb.xlsx.writeBuffer();
  return Buffer.from(out);
}

function styleTableHeader(ws: ExcelJS.Worksheet) {
  const row = ws.getRow(1);
  row.height = 24;
  row.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  row.eachCell((cell) => {
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F172A' } };
    cell.alignment = { vertical: 'middle' };
  });
}

export async function generatePdfReport(payload: ReportPayload): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 40, bufferPages: true });
    const chunks: Buffer[] = [];
    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    // Header Banner
    doc.rect(0, 0, doc.page.width, 74).fill('#0F172A');
    doc.fillColor('#FFFFFF').font('Helvetica-Bold').fontSize(16).text('LEDGERFLOW', 40, 20);
    doc.font('Helvetica').fontSize(10).fillColor('#CBD5E1').text(payload.reportTitle, 40, 42);
    doc.fontSize(9).fillColor('#94A3B8').text(`Ref: ${payload.reconciliationRef}`, doc.page.width - 200, 24, { width: 160, align: 'right' });
    doc.text(`Generated: ${payload.generatedAtIso.slice(0, 10)}`, doc.page.width - 200, 38, { width: 160, align: 'right' });

    doc.moveDown(2.5);
    doc.fillColor('#0F172A');

    // Entity Metadata Box
    const yMeta = 90;
    doc.rect(40, yMeta, 515, 62).strokeColor('#E2E8F0').lineWidth(1).stroke();
    doc.font('Helvetica-Bold').fontSize(9).text('Company:', 52, yMeta + 10);
    doc.font('Helvetica').text(payload.companyName, 115, yMeta + 10);
    doc.font('Helvetica-Bold').text('GSTIN:', 320, yMeta + 10);
    doc.font('Helvetica').text(payload.companyGstin || 'N/A', 370, yMeta + 10);

    doc.font('Helvetica-Bold').text('Financial Year:', 52, yMeta + 28);
    doc.font('Helvetica').text(payload.financialYear, 125, yMeta + 28);
    doc.font('Helvetica-Bold').text('Period:', 320, yMeta + 28);
    doc.font('Helvetica').text(payload.reportingPeriod || 'Full Period', 370, yMeta + 28);

    doc.font('Helvetica-Bold').text('Reconciliation:', 52, yMeta + 46);
    doc.font('Helvetica').text(`${payload.reconciliationName} (${payload.reconciliationType})`, 125, yMeta + 46);

    // Financial Totals Grid
    let cursorY = yMeta + 78;
    doc.font('Helvetica-Bold').fontSize(11).fillColor('#0F172A').text('Reconciliation Financial Summary', 40, cursorY);
    cursorY += 18;

    const summaryPairs: [string, string][] = [
      ['Opening Balance (Internal)', formatINR(parseToPaisa(payload.openingBalanceInternal))],
      ['Opening Balance (External)', formatINR(parseToPaisa(payload.openingBalanceExternal))],
      ['Total Debit', formatINR(parseToPaisa(payload.totalDebit))],
      ['Total Credit', formatINR(parseToPaisa(payload.totalCredit))],
      ['Matched Amount', formatINR(parseToPaisa(payload.matchedAmount))],
      ['Unmatched Amount', formatINR(parseToPaisa(payload.unmatchedAmount))],
      ['Discrepancy Difference', formatINR(parseToPaisa(payload.discrepancyAmount))],
      ['Closing Balance (Internal)', formatINR(parseToPaisa(payload.closingBalanceInternal))],
      ['Closing Balance (External)', formatINR(parseToPaisa(payload.closingBalanceExternal))],
      ['Reconciliation Accuracy', `${payload.accuracyPercent}%`],
    ];

    summaryPairs.forEach(([label, val], idx) => {
      const colX = idx % 2 === 0 ? 40 : 305;
      const rowY = cursorY + Math.floor(idx / 2) * 18;
      doc.font('Helvetica').fontSize(9).fillColor('#475569').text(label, colX, rowY, { width: 150 });
      doc.font('Helvetica-Bold').fillColor('#0F172A').text(val, colX + 145, rowY, { width: 105, align: 'right' });
    });

    cursorY += Math.ceil(summaryPairs.length / 2) * 18 + 16;

    // Optional BRS Schedule
    if (payload.brsSummary) {
      doc.font('Helvetica-Bold').fontSize(11).fillColor('#0F172A').text('Bank Reconciliation Statement (BRS)', 40, cursorY);
      cursorY += 16;
      const brsRows: [string, string][] = [
        ['Balance as per Cash Book', formatINR(parseToPaisa(payload.brsSummary.cashBookClosingBalance))],
        [`Add: Unpresented Cheques (${payload.brsSummary.unpresentedChequesCount})`, formatINR(parseToPaisa(payload.brsSummary.unpresentedChequesTotal))],
        [`Add: Interest Credited by Bank (${payload.brsSummary.interestCreditedCount})`, formatINR(parseToPaisa(payload.brsSummary.interestCreditedTotal))],
        [`Less: Deposits Not Credited (${payload.brsSummary.depositsNotCreditedCount})`, formatINR(parseToPaisa(payload.brsSummary.depositsNotCreditedTotal))],
        [`Less: Bank Charges Unrecorded (${payload.brsSummary.bankChargesCount})`, formatINR(parseToPaisa(payload.brsSummary.bankChargesTotal))],
        ['Derived Balance as per Bank Statement', formatINR(parseToPaisa(payload.brsSummary.reconciledBankBalance))],
        ['Actual Bank Statement Closing Balance', formatINR(parseToPaisa(payload.brsSummary.bankStatementClosingBalance))],
        ['Residual Variance', formatINR(parseToPaisa(payload.brsSummary.unexplainedDifference))],
      ];
      brsRows.forEach(([k, v]) => {
        if (cursorY > 750) {
          doc.addPage();
          cursorY = 48;
        }
        doc.font('Helvetica').fontSize(9).fillColor('#334155').text(k, 44, cursorY, { width: 350 });
        doc.font('Helvetica-Bold').fillColor('#0F172A').text(v, 400, cursorY, { width: 150, align: 'right' });
        cursorY += 15;
      });
      cursorY += 12;
    }

    // Discrepancies Table
    if (payload.discrepancyRows.length > 0 && payload.reportType !== 'MATCHED_TRANSACTIONS' && payload.reportType !== 'AUDIT_TRAIL') {
      if (cursorY > 680) {
        doc.addPage();
        cursorY = 48;
      }
      doc.font('Helvetica-Bold').fontSize(11).fillColor('#0F172A').text(`Discrepancy Register (${payload.discrepancyRows.length})`, 40, cursorY);
      cursorY += 18;

      doc.rect(40, cursorY, 515, 18).fill('#F1F5F9');
      doc.fillColor('#0F172A').font('Helvetica-Bold').fontSize(8);
      doc.text('Date', 44, cursorY + 5, { width: 55 });
      doc.text('Ref', 102, cursorY + 5, { width: 70 });
      doc.text('Category', 175, cursorY + 5, { width: 130 });
      doc.text('Internal', 310, cursorY + 5, { width: 75, align: 'right' });
      doc.text('External', 390, cursorY + 5, { width: 75, align: 'right' });
      doc.text('Diff', 470, cursorY + 5, { width: 80, align: 'right' });
      cursorY += 22;

      payload.discrepancyRows.slice(0, 60).forEach((d) => {
        if (cursorY > 760) {
          doc.addPage();
          cursorY = 48;
        }
        doc.font('Helvetica').fontSize(8).fillColor('#1E293B');
        doc.text(d.txnDate || '-', 44, cursorY, { width: 55 });
        doc.text((d.referenceNo || '-').slice(0, 14), 102, cursorY, { width: 70 });
        doc.text(d.category.replace(/_/g, ' '), 175, cursorY, { width: 130 });
        doc.text(formatINR(parseToPaisa(d.internalAmount)), 310, cursorY, { width: 75, align: 'right' });
        doc.text(formatINR(parseToPaisa(d.externalAmount)), 390, cursorY, { width: 75, align: 'right' });
        doc.font('Helvetica-Bold').text(formatINR(parseToPaisa(d.differenceAmount)), 470, cursorY, { width: 80, align: 'right' });
        cursorY += 16;
      });
      cursorY += 10;
    }

    // Matched Summary Table
    if (payload.matchedRows.length > 0 && (payload.reportType === 'COMPLETE_RECONCILIATION' || payload.reportType === 'MATCHED_TRANSACTIONS')) {
      if (cursorY > 680) {
        doc.addPage();
        cursorY = 48;
      }
      doc.font('Helvetica-Bold').fontSize(11).fillColor('#0F172A').text(`Matched Groups (${payload.matchedRows.length})`, 40, cursorY);
      cursorY += 18;

      payload.matchedRows.slice(0, 50).forEach((m) => {
        if (cursorY > 760) {
          doc.addPage();
          cursorY = 48;
        }
        doc.font('Helvetica-Bold').fontSize(8).fillColor('#0F172A').text(`#${m.groupId} [${m.status}] ${m.matchType} (${m.confidence}%)`, 44, cursorY);
        doc.font('Helvetica').fontSize(8).fillColor('#475569').text(
          `${m.basis}  |  Int: ${formatINR(parseToPaisa(m.internalTotal))}  Ext: ${formatINR(parseToPaisa(m.externalTotal))}`,
          44,
          cursorY + 10,
          { width: 510 }
        );
        cursorY += 26;
      });
    }

    // Audit Trail
    if (payload.auditRows.length > 0 && payload.reportType === 'AUDIT_TRAIL') {
      if (cursorY > 680) {
        doc.addPage();
        cursorY = 48;
      }
      doc.font('Helvetica-Bold').fontSize(11).fillColor('#0F172A').text(`Audit Trail (${payload.auditRows.length})`, 40, cursorY);
      cursorY += 18;
      payload.auditRows.slice(0, 80).forEach((a) => {
        if (cursorY > 760) {
          doc.addPage();
          cursorY = 48;
        }
        doc.font('Helvetica-Bold').fontSize(8).fillColor('#0F172A').text(`${a.timestamp.slice(0, 19)} — ${a.actorEmail} — ${a.action}`, 44, cursorY);
        doc.font('Helvetica').fontSize(8).fillColor('#475569').text(a.summary, 44, cursorY + 10, { width: 510 });
        cursorY += 24;
      });
    }

    // Footer on every page
    const range = doc.bufferedPageRange();
    for (let i = range.start; i < range.start + range.count; i++) {
      doc.switchToPage(i);
      doc.font('Helvetica').fontSize(8).fillColor('#94A3B8').text(
        `LedgerFlow Audit Report • ${payload.companyName} • Page ${i + 1} of ${range.count}`,
        40,
        doc.page.height - 32,
        { align: 'center', width: doc.page.width - 80 }
      );
    }

    doc.end();
  });
}
