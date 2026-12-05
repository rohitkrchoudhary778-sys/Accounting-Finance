import ExcelJS from 'exceljs';

export type SampleDatasetKey =
  | 'vendor-internal-xlsx'
  | 'vendor-external-xlsx'
  | 'customer-internal-csv'
  | 'customer-external-csv'
  | 'bank-cashbook-xlsx'
  | 'bank-statement-xlsx'
  | 'branch-ho-xlsx'
  | 'branch-unit-xlsx';

export interface SampleDatasetDescriptor {
  key: SampleDatasetKey;
  title: string;
  scope: 'VENDOR' | 'CUSTOMER' | 'BANK' | 'BRANCH';
  kind: 'INTERNAL_LEDGER' | 'EXTERNAL_STATEMENT';
  format: 'XLSX' | 'CSV';
  fileName: string;
  description: string;
  openingBalance: string;
}

export const SAMPLE_DATASET_CATALOG: SampleDatasetDescriptor[] = [
  {
    key: 'vendor-internal-xlsx',
    title: 'Vendor Internal Ledger (Tally Prime Export)',
    scope: 'VENDOR',
    kind: 'INTERNAL_LEDGER',
    format: 'XLSX',
    fileName: 'Tally_Internal_Ledger_Bharat_Castings.xlsx',
    description: 'Internal AP ledger with DD-MM-YYYY dates, purchase invoices, NEFT payments, duplicate invoice, partial payment & consolidated settlement.',
    openingBalance: '-45000.00',
  },
  {
    key: 'vendor-external-xlsx',
    title: 'Vendor Statement (Bharat Precision Castings)',
    scope: 'VENDOR',
    kind: 'EXTERNAL_STATEMENT',
    format: 'XLSX',
    fileName: 'Vendor_Statement_Bharat_Castings.xlsx',
    description: 'Counterparty statement with mirror debit/credit polarity, date-tolerance posting, unrecorded freight debit note, and consolidated receipt.',
    openingBalance: '45000.00',
  },
  {
    key: 'customer-internal-csv',
    title: 'Customer Internal Receivable Ledger (CSV)',
    scope: 'CUSTOMER',
    kind: 'INTERNAL_LEDGER',
    format: 'CSV',
    fileName: 'Internal_Customer_Ledger_Deccan_Distributors.csv',
    description: 'Internal AR ledger with GST tax invoices, NEFT receipts, and an unadjusted sales return credit note.',
    openingBalance: '120000.00',
  },
  {
    key: 'customer-external-csv',
    title: 'Customer Statement of Account (CSV)',
    scope: 'CUSTOMER',
    kind: 'EXTERNAL_STATEMENT',
    format: 'CSV',
    fileName: 'Customer_Statement_Deccan_Distributors.csv',
    description: 'Customer AP statement reflecting 2% TDS deduction on one invoice and a receipt not yet booked internally.',
    openingBalance: '-120000.00',
  },
  {
    key: 'bank-cashbook-xlsx',
    title: 'HDFC Current A/c Cash Book (Internal)',
    scope: 'BANK',
    kind: 'INTERNAL_LEDGER',
    format: 'XLSX',
    fileName: 'HDFC_Cash_Book_Internal.xlsx',
    description: 'Internal bank book with cleared cheques, an unpresented vendor cheque, and a cheque deposit in transit.',
    openingBalance: '525000.00',
  },
  {
    key: 'bank-statement-xlsx',
    title: 'HDFC Bank Statement (External)',
    scope: 'BANK',
    kind: 'EXTERNAL_STATEMENT',
    format: 'XLSX',
    fileName: 'HDFC_Bank_Statement_External.xlsx',
    description: 'External bank passbook with cleared entries, unrecorded SMS/folio bank charges, and quarterly interest credit.',
    openingBalance: '-525000.00',
  },
  {
    key: 'branch-ho-xlsx',
    title: 'Head Office Mumbai Inter-Branch Ledger',
    scope: 'BRANCH',
    kind: 'INTERNAL_LEDGER',
    format: 'XLSX',
    fileName: 'HO_Mumbai_InterBranch_Ledger.xlsx',
    description: 'Head office stock transfer and fund remittance ledger to Pune Plant branch.',
    openingBalance: '0.00',
  },
  {
    key: 'branch-unit-xlsx',
    title: 'Pune Plant Branch Intercompany Ledger',
    scope: 'BRANCH',
    kind: 'EXTERNAL_STATEMENT',
    format: 'XLSX',
    fileName: 'Pune_Plant_Branch_Ledger.xlsx',
    description: 'Branch books showing matching transfers plus one goods-in-transit dispatch not yet booked at branch.',
    openingBalance: '0.00',
  },
];

async function rowsToXlsxBuffer(sheetName: string, headers: string[], rows: (string | number)[][]): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet(sheetName);
  ws.addRow(headers);
  const headRow = ws.getRow(1);
  headRow.font = { bold: true };
  rows.forEach((r) => ws.addRow(r));
  ws.columns.forEach((col) => {
    col.width = 22;
  });
  const buf = await wb.xlsx.writeBuffer();
  return Buffer.from(buf);
}

function rowsToCsvBuffer(headers: string[], rows: (string | number)[][]): Buffer {
  const escape = (v: string | number) => {
    const s = String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const lines = [headers.map(escape).join(','), ...rows.map((r) => r.map(escape).join(','))];
  return Buffer.from(lines.join('\n'), 'utf8');
}

export async function buildSampleDatasetFile(
  key: SampleDatasetKey
): Promise<{ buffer: Buffer; mimeType: string; fileName: string }> {
  const meta = SAMPLE_DATASET_CATALOG.find((c) => c.key === key);
  if (!meta) throw new Error('Unknown sample dataset key');

  switch (key) {
    case 'vendor-internal-xlsx': {
      const headers = ['Date', 'Vch Type', 'Vch No', 'Invoice No', 'Particulars', 'Debit', 'Credit', 'Narration', 'Cost Center'];
      const rows = [
        ['03-04-2025', 'Purchase', 'PUR/25-26/001', 'BPC/25-26/101', 'Bharat Precision Castings Pvt Ltd', 0, 118000, 'CNC Castings Lot A + 18% GST', 'Plant-1'],
        ['07-04-2025', 'Purchase', 'PUR/25-26/004', 'BPC/25-26/104', 'Bharat Precision Castings Pvt Ltd', 0, 59000, 'Machined Flanges Batch 2', 'Plant-1'],
        ['10-04-2025', 'Payment', 'PAY/25-26/012', 'UTR250410981', 'HDFC Bank Current A/c', 118000, 0, 'NEFT payment against BPC/25-26/101', 'HO'],
        ['14-04-2025', 'Purchase', 'PUR/25-26/009', 'BPC/25-26/109', 'Bharat Precision Castings Pvt Ltd', 0, 42000, 'Valve Housings 40 units', 'Plant-2'],
        ['15-04-2025', 'Purchase', 'PUR/25-26/011', 'BPC/25-26/112', 'Bharat Precision Castings Pvt Ltd', 0, 33000, 'Bearing Brackets', 'Plant-2'],
        ['18-04-2025', 'Payment', 'PAY/25-26/019', 'UTR250418442', 'HDFC Bank Current A/c', 75000, 0, 'Consolidated NEFT for Inv 109 & 112', 'HO'],
        ['21-04-2025', 'Purchase', 'PUR/25-26/015', 'BPC/25-26/118', 'Bharat Precision Castings Pvt Ltd', 0, 94400, 'Gearbox Casings', 'Plant-1'],
        ['21-04-2025', 'Purchase', 'PUR/25-26/015', 'BPC/25-26/118', 'Bharat Precision Castings Pvt Ltd', 0, 94400, 'Duplicate entry posted by mistake', 'Plant-1'],
        ['24-04-2025', 'Purchase', 'PUR/25-26/021', 'BPC/25-26/125', 'Bharat Precision Castings Pvt Ltd', 0, 80000, 'Industrial Couplings', 'Plant-1'],
        ['28-04-2025', 'Payment', 'PAY/25-26/029', 'UTR250428771', 'HDFC Bank Current A/c', 59000, 0, 'RTGS payment for Inv 104', 'HO'],
      ];
      return {
        buffer: await rowsToXlsxBuffer('Internal Ledger', headers, rows),
        mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        fileName: meta.fileName,
      };
    }

    case 'vendor-external-xlsx': {
      const headers = ['Posting Date', 'Doc Type', 'Bill No', 'Reference', 'Description', 'Dr Amount', 'Cr Amount', 'Remarks'];
      const rows = [
        ['03-04-2025', 'Tax Invoice', 'BPC/25-26/101', 'BPC/25-26/101', 'Sales - CNC Castings Lot A', 118000, 0, 'GST Invoice'],
        ['07-04-2025', 'Tax Invoice', 'BPC/25-26/104', 'BPC/25-26/104', 'Sales - Machined Flanges Batch 2', 59000, 0, 'GST Invoice'],
        ['11-04-2025', 'Receipt', 'RCPT/041', 'UTR250410981', 'NEFT Received HDFC', 0, 118000, 'Cleared +1 day'],
        ['14-04-2025', 'Tax Invoice', 'BPC/25-26/109', 'BPC/25-26/109', 'Sales - Valve Housings', 42000, 0, 'Dispatched via TCI'],
        ['15-04-2025', 'Tax Invoice', 'BPC/25-26/112', 'BPC/25-26/112', 'Sales - Bearing Brackets', 33000, 0, 'Dispatched'],
        ['18-04-2025', 'Receipt', 'RCPT/055', 'UTR250418442', 'NEFT Received Combined', 0, 75000, 'Settled 109 + 112'],
        ['21-04-2025', 'Tax Invoice', 'BPC/25-26/118', 'BPC/25-26/118', 'Sales - Gearbox Casings', 94400, 0, 'Single valid invoice'],
        ['24-04-2025', 'Tax Invoice', 'BPC/25-26/125', 'BPC/25-26/125', 'Sales - Industrial Couplings', 72000, 0, 'Partial billed / short supply'],
        ['26-04-2025', 'Debit Note', 'BPC/DN/008', 'BPC/DN/008', 'Express Freight Recovery', 4500, 0, 'Not yet booked by buyer'],
        ['30-04-2025', 'Receipt', 'RCPT/079', 'UTR250428771', 'RTGS Received', 0, 59000, 'Cleared +2 days'],
      ];
      return {
        buffer: await rowsToXlsxBuffer('Vendor Statement', headers, rows),
        mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        fileName: meta.fileName,
      };
    }

    case 'customer-internal-csv': {
      const headers = ['Date', 'Voucher Type', 'Invoice No', 'Particulars', 'Debit', 'Credit', 'Narration'];
      const rows = [
        ['05-04-2025', 'Sales', 'INV/25-26/501', 'Deccan Distributors LLP', 150000, 0, 'Wholesale Dispatch Lot 1'],
        ['12-04-2025', 'Receipt', 'REC/018', 'HDFC Bank A/c', 0, 147000, 'NEFT received against INV/25-26/501 after 2% TDS'],
        ['16-04-2025', 'Sales', 'INV/25-26/519', 'Deccan Distributors LLP', 88500, 0, 'Wholesale Dispatch Lot 2'],
        ['22-04-2025', 'Credit Note', 'CN/25-26/003', 'Deccan Distributors LLP', 0, 8500, 'Damaged carton credit note'],
      ];
      return {
        buffer: rowsToCsvBuffer(headers, rows),
        mimeType: 'text/csv',
        fileName: meta.fileName,
      };
    }

    case 'customer-external-csv': {
      const headers = ['Date', 'Doc No', 'Reference', 'Particulars', 'Debit', 'Credit', 'Remarks'];
      const rows = [
        ['05-04-2025', 'PI/901', 'INV/25-26/501', 'Purchase from Supplier', 0, 150000, 'Booked full invoice'],
        ['12-04-2025', 'PV/104', 'INV/25-26/501', 'NEFT Payment Net of TDS', 147000, 0, 'TDS 3000 deducted u/s 194Q'],
        ['16-04-2025', 'PI/918', 'INV/25-26/519', 'Purchase Lot 2', 0, 88500, 'Matched invoice'],
        ['29-04-2025', 'PV/132', 'UTR250429009', 'Advance On-Account Transfer', 40000, 0, 'Payment sent not yet booked by seller'],
      ];
      return {
        buffer: rowsToCsvBuffer(headers, rows),
        mimeType: 'text/csv',
        fileName: meta.fileName,
      };
    }

    case 'bank-cashbook-xlsx': {
      const headers = ['Date', 'Vch No', 'Chq/Ref No', 'Particulars', 'Debit', 'Credit', 'Narration'];
      const rows = [
        ['02-04-2025', 'RCP/001', 'CHQ-400112', 'Receipt from Apex Trading', 240000, 0, 'Cheque deposited HDFC'],
        ['06-04-2025', 'PAY/004', 'CHQ-882101', 'Payment to Maharashtra Steel', 0, 165000, 'Vendor cheque issued'],
        ['14-04-2025', 'PAY/011', 'NEFT-99021', 'Office Rent April 2025', 0, 85000, 'NEFT transfer'],
        ['27-04-2025', 'PAY/025', 'CHQ-882119', 'Payment to Shree Packaging', 0, 42500, 'Cheque issued - unpresented at month end'],
        ['29-04-2025', 'RCP/019', 'CHQ-551902', 'Receipt from Western Retail', 68000, 0, 'Cheque deposited - clearing in transit'],
      ];
      return {
        buffer: await rowsToXlsxBuffer('Cash Book', headers, rows),
        mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        fileName: meta.fileName,
      };
    }

    case 'bank-statement-xlsx': {
      const headers = ['Txn Date', 'Ref No', 'Narration', 'Withdrawal Amt', 'Deposit Amt'];
      const rows = [
        ['03-04-2025', 'CHQ-400112', 'CLG CHQ DEP APEX TRADING', 0, 240000],
        ['08-04-2025', 'CHQ-882101', 'CLG CHQ PAID MAHARASHTRA STEEL', 165000, 0],
        ['14-04-2025', 'NEFT-99021', 'NEFT DR OFFICE RENT APRIL', 85000, 0],
        ['25-04-2025', 'BNK-CHG-04', 'SMS ALERT & FOLIO BANK CHARGES + GST', 590, 0],
        ['30-04-2025', 'INT-Q1-25', 'SWEEP FD INTEREST CREDITED', 0, 3450],
      ];
      return {
        buffer: await rowsToXlsxBuffer('Bank Statement', headers, rows),
        mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        fileName: meta.fileName,
      };
    }

    case 'branch-ho-xlsx': {
      const headers = ['Date', 'Voucher No', 'Reference No', 'Particulars', 'Debit', 'Credit', 'Narration'];
      const rows = [
        ['04-04-2025', 'HO/TRF/01', 'IBT-2025-001', 'Pune Plant Branch A/c', 350000, 0, 'Working capital fund transfer'],
        ['12-04-2025', 'HO/STK/08', 'IBT-2025-008', 'Pune Plant Branch A/c', 182500, 0, 'Raw material stock transfer'],
        ['25-04-2025', 'HO/STK/19', 'IBT-2025-019', 'Pune Plant Branch A/c', 96000, 0, 'Spares dispatch - in transit'],
      ];
      return {
        buffer: await rowsToXlsxBuffer('HO Inter-Branch', headers, rows),
        mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        fileName: meta.fileName,
      };
    }

    case 'branch-unit-xlsx': {
      const headers = ['Date', 'Voucher No', 'Reference No', 'Particulars', 'Debit', 'Credit', 'Narration'];
      const rows = [
        ['04-04-2025', 'PN/REC/01', 'IBT-2025-001', 'Head Office Mumbai A/c', 0, 350000, 'Funds received from HO'],
        ['13-04-2025', 'PN/GRN/04', 'IBT-2025-008', 'Head Office Mumbai A/c', 0, 182500, 'Stock received from HO'],
      ];
      return {
        buffer: await rowsToXlsxBuffer('Pune Branch', headers, rows),
        mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        fileName: meta.fileName,
      };
    }
  }
}
