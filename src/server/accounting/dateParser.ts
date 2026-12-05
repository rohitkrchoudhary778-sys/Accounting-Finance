/**
 * Strict Indian-first accounting date parser.
 * Supports DD-MM-YYYY, DD/MM/YYYY, DD.MM.YYYY, DD-MMM-YYYY (Tally Prime),
 * YYYY-MM-DD, and Excel serial dates without ambiguous MM/DD auto-swaps.
 */

const MONTHS: Record<string, number> = {
  jan: 1, january: 1,
  feb: 2, february: 2,
  mar: 3, march: 3,
  apr: 4, april: 4,
  may: 5,
  jun: 6, june: 6,
  jul: 7, july: 7,
  aug: 8, august: 8,
  sep: 9, sept: 9, september: 9,
  oct: 10, october: 10,
  nov: 11, november: 11,
  dec: 12, december: 12,
};

function isValidCalendarDate(year: number, month: number, day: number): boolean {
  if (year < 1900 || year > 2100) return false;
  if (month < 1 || month > 12) return false;
  if (day < 1 || day > 31) return false;
  const d = new Date(Date.UTC(year, month - 1, day));
  return (
    d.getUTCFullYear() === year &&
    d.getUTCMonth() === month - 1 &&
    d.getUTCDate() === day
  );
}

function toIsoDate(year: number, month: number, day: number): string {
  const y = String(year).padStart(4, '0');
  const m = String(month).padStart(2, '0');
  const d = String(day).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function expandTwoDigitYear(yy: number): number {
  return yy >= 70 ? 1900 + yy : 2000 + yy;
}

export function parseAccountingDate(
  input: unknown
): { ok: true; isoDate: string } | { ok: false; error: string } {
  if (input === null || input === undefined) {
    return { ok: false, error: 'Date is empty' };
  }

  // Native Date (e.g. from ExcelJS cell value)
  if (input instanceof Date) {
    if (Number.isNaN(input.getTime())) {
      return { ok: false, error: 'Invalid Excel Date object' };
    }
    const y = input.getUTCFullYear();
    const m = input.getUTCMonth() + 1;
    const d = input.getUTCDate();
    if (!isValidCalendarDate(y, m, d)) {
      return { ok: false, error: 'Date out of valid accounting range' };
    }
    return { ok: true, isoDate: toIsoDate(y, m, d) };
  }

  // Excel numeric serial date (days since 1899-12-30)
  if (typeof input === 'number' && Number.isFinite(input) && input > 25000 && input < 80000) {
    const utcMs = Date.UTC(1899, 11, 30) + Math.floor(input) * 86400000;
    const dt = new Date(utcMs);
    return {
      ok: true,
      isoDate: toIsoDate(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate()),
    };
  }

  const raw = String(input).trim();
  if (!raw) {
    return { ok: false, error: 'Date is empty' };
  }

  // 1. ISO YYYY-MM-DD (optionally with timestamp)
  const isoMatch = raw.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[T\s].*)?$/);
  if (isoMatch) {
    const y = Number(isoMatch[1]);
    const m = Number(isoMatch[2]);
    const d = Number(isoMatch[3]);
    if (!isValidCalendarDate(y, m, d)) {
      return { ok: false, error: `Invalid calendar date "${raw}"` };
    }
    return { ok: true, isoDate: toIsoDate(y, m, d) };
  }

  // 2. Indian DD-MM-YYYY, DD/MM/YYYY, DD.MM.YYYY (or 2-digit year)
  const dmyMatch = raw.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2}|\d{4})$/);
  if (dmyMatch) {
    const d = Number(dmyMatch[1]);
    const m = Number(dmyMatch[2]);
    let y = Number(dmyMatch[3]);
    if (dmyMatch[3].length === 2) y = expandTwoDigitYear(y);

    // Reject impossible months instead of silently flipping DD/MM <-> MM/DD
    if (m < 1 || m > 12) {
      return {
        ok: false,
        error: `Ambiguous or invalid month in "${raw}". Expected DD-MM-YYYY format.`,
      };
    }
    if (!isValidCalendarDate(y, m, d)) {
      return { ok: false, error: `Invalid calendar date "${raw}"` };
    }
    return { ok: true, isoDate: toIsoDate(y, m, d) };
  }

  // 3. Tally Prime / Bank Statement DD-MMM-YYYY or DD MMM YYYY (e.g., 14-Apr-2025, 05-May-25)
  const dMonYMatch = raw.match(/^(\d{1,2})[-\s/.]([A-Za-z]{3,9})[-\s/.,]+(\d{2}|\d{4})$/);
  if (dMonYMatch) {
    const d = Number(dMonYMatch[1]);
    const monKey = dMonYMatch[2].toLowerCase();
    const m = MONTHS[monKey];
    let y = Number(dMonYMatch[3]);
    if (dMonYMatch[3].length === 2) y = expandTwoDigitYear(y);
    if (!m || !isValidCalendarDate(y, m, d)) {
      return { ok: false, error: `Invalid date "${raw}"` };
    }
    return { ok: true, isoDate: toIsoDate(y, m, d) };
  }

  // 4. MMM DD, YYYY (e.g., Apr 14, 2025)
  const monDYMatch = raw.match(/^([A-Za-z]{3,9})\s+(\d{1,2}),?\s+(\d{4})$/);
  if (monDYMatch) {
    const m = MONTHS[monDYMatch[1].toLowerCase()];
    const d = Number(monDYMatch[2]);
    const y = Number(monDYMatch[3]);
    if (!m || !isValidCalendarDate(y, m, d)) {
      return { ok: false, error: `Invalid date "${raw}"` };
    }
    return { ok: true, isoDate: toIsoDate(y, m, d) };
  }

  return {
    ok: false,
    error: `Unrecognized date format "${raw}". Supported: DD-MM-YYYY, DD/MM/YYYY, DD-MMM-YYYY, YYYY-MM-DD.`,
  };
}

export function daysBetweenIso(isoA: string, isoB: string): number {
  const [ya, ma, da] = isoA.split('-').map(Number);
  const [yb, mb, db] = isoB.split('-').map(Number);
  const tA = Date.UTC(ya, ma - 1, da);
  const tB = Date.UTC(yb, mb - 1, db);
  return Math.round(Math.abs(tA - tB) / 86400000);
}

export function formatIsoToIndian(iso: string): string {
  const parts = iso.split('-');
  if (parts.length !== 3) return iso;
  return `${parts[2]}-${parts[1]}-${parts[0]}`;
}
