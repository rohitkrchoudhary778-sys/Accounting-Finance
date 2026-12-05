export function formatCurrencyINR(value: string | number | null | undefined, currency = 'INR'): string {
  const raw = String(value ?? '0').trim();
  const num = Number(raw);
  if (!Number.isFinite(num)) return currency === 'INR' ? '₹0.00' : `${currency} 0.00`;
  const negative = num < 0;
  const fixed = Math.abs(num).toFixed(2);
  const [whole, frac] = fixed.split('.');

  let grouped = whole;
  if (whole.length > 3) {
    const lastThree = whole.slice(-3);
    const rest = whole.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ',');
    grouped = `${rest},${lastThree}`;
  }
  const sym = currency === 'INR' ? '₹' : `${currency} `;
  return `${negative ? '-' : ''}${sym}${grouped}.${frac}`;
}

export function formatIndianDate(iso: string | null | undefined): string {
  if (!iso) return '—';
  const clean = iso.slice(0, 10);
  const parts = clean.split('-');
  if (parts.length !== 3) return iso;
  return `${parts[2]}-${parts[1]}-${parts[0]}`;
}

export const DISCREPANCY_CATEGORY_LABELS: Record<string, string> = {
  MISSING_IN_INTERNAL_BOOKS: 'Missing in Internal Books',
  MISSING_IN_EXTERNAL_STATEMENT: 'Missing in External Statement',
  AMOUNT_MISMATCH: 'Amount Mismatch',
  DATE_MISMATCH: 'Date Mismatch',
  DUPLICATE_TRANSACTION: 'Duplicate Transaction',
  REFERENCE_MISMATCH: 'Reference Mismatch',
  POSSIBLE_PARTIAL_PAYMENT: 'Possible Partial Payment',
  POSSIBLE_CONSOLIDATED_PAYMENT: 'Possible Consolidated Payment',
  OPENING_BALANCE_MISMATCH: 'Opening Balance Mismatch',
  UNCLASSIFIED_DISCREPANCY: 'Unclassified Discrepancy',
};

export function humanizeCategory(cat: string): string {
  return DISCREPANCY_CATEGORY_LABELS[cat] ?? cat.replace(/_/g, ' ');
}

export function humanizeRole(role: string): string {
  return role
    .split('_')
    .map((w) => w.charAt(0) + w.slice(1).toLowerCase())
    .join(' ');
}
