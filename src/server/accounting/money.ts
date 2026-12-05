/**
 * Exact integer-paisa (1 INR = 100 paisa) monetary arithmetic.
 * Never uses IEEE-754 floating-point math for accounting balances or sums.
 */

export function parseToPaisa(value: unknown): bigint {
  if (value === null || value === undefined) return 0n;
  if (typeof value === 'bigint') return value;

  let raw = String(value).trim();
  if (!raw || raw === '-' || raw === '--' || raw.toLowerCase() === 'nil' || raw.toLowerCase() === 'n/a') {
    return 0n;
  }

  let negative = false;

  // Accounting parentheses: (12,500.50) => negative
  if (raw.startsWith('(') && raw.endsWith(')')) {
    negative = true;
    raw = raw.slice(1, -1).trim();
  }

  // Trailing Dr/Cr markers are stripped by callers when needed; strip currency symbols and commas
  raw = raw.replace(/[₹$,\s]/g, '').replace(/^(INR|RS\.?)/i, '').trim();

  if (raw.startsWith('-')) {
    negative = !negative;
    raw = raw.slice(1);
  } else if (raw.startsWith('+')) {
    raw = raw.slice(1);
  }

  if (!raw) return 0n;

  // Strictly match digits with optional decimal part
  const match = raw.match(/^(\d+)(?:\.(\d+))?$/);
  if (!match) {
    throw new Error(`Invalid monetary amount: "${String(value)}"`);
  }

  const wholePart = BigInt(match[1]);
  const fracRaw = match[2] ?? '';

  // Round half-up strictly at 3rd decimal digit using integer math
  let paisaPart: bigint;
  if (fracRaw.length === 0) {
    paisaPart = 0n;
  } else if (fracRaw.length === 1) {
    paisaPart = BigInt(fracRaw) * 10n;
  } else if (fracRaw.length === 2) {
    paisaPart = BigInt(fracRaw);
  } else {
    const firstTwo = BigInt(fracRaw.slice(0, 2));
    const thirdDigit = Number(fracRaw[2]);
    paisaPart = thirdDigit >= 5 ? firstTwo + 1n : firstTwo;
  }

  const total = wholePart * 100n + paisaPart;
  return negative ? -total : total;
}

export function tryParseToPaisa(value: unknown): { ok: true; paisa: bigint } | { ok: false; error: string } {
  try {
    return { ok: true, paisa: parseToPaisa(value) };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Invalid numeric value' };
  }
}

export function paisaToNumericString(paisa: bigint): string {
  const negative = paisa < 0n;
  const abs = negative ? -paisa : paisa;
  const whole = abs / 100n;
  const frac = (abs % 100n).toString().padStart(2, '0');
  return `${negative ? '-' : ''}${whole.toString()}.${frac}`;
}

export function formatINR(paisa: bigint, currency = 'INR'): string {
  const negative = paisa < 0n;
  const abs = negative ? -paisa : paisa;
  const wholeStr = (abs / 100n).toString();
  const fracStr = (abs % 100n).toString().padStart(2, '0');

  // Indian numbering system: last 3 digits, then groups of 2 (e.g. 12,34,567.89)
  let formattedWhole = wholeStr;
  if (wholeStr.length > 3) {
    const lastThree = wholeStr.slice(-3);
    const remaining = wholeStr.slice(0, -3);
    const grouped = remaining.replace(/\B(?=(\d{2})+(?!\d))/g, ',');
    formattedWhole = `${grouped},${lastThree}`;
  }

  const symbol = currency === 'INR' ? '₹' : `${currency} `;
  return `${negative ? '-' : ''}${symbol}${formattedWhole}.${fracStr}`;
}

export function absPaisa(val: bigint): bigint {
  return val < 0n ? -val : val;
}

export function sumPaisa(values: bigint[]): bigint {
  return values.reduce((acc, v) => acc + v, 0n);
}

export function computeAccuracyPercent(matchedItems: number, totalItems: number): string {
  if (totalItems <= 0) return '0.00';
  // Integer basis points (100.00% = 10000)
  const bp = Math.round((matchedItems * 10000) / totalItems);
  const whole = Math.floor(bp / 100);
  const frac = (bp % 100).toString().padStart(2, '0');
  return `${whole}.${frac}`;
}
