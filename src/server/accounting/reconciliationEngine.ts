import { absPaisa, computeAccuracyPercent, paisaToNumericString, parseToPaisa, sumPaisa } from './money.ts';
import { daysBetweenIso } from './dateParser.ts';

export interface EngineTransaction {
  id: number;
  txnDate: string; // YYYY-MM-DD
  txnType: string;
  voucherNo: string;
  invoiceNo: string;
  referenceNo: string;
  particulars: string;
  narration: string;
  debit: string;
  credit: string;
  isDuplicateFlag: boolean;
  isReversalFlag: boolean;
}

export interface EngineRuleConfig {
  dateToleranceDays: number;
  amountTolerance: string; // e.g., "1.00"
  allowPartialPayments: boolean;
  allowConsolidatedPayments: boolean;
  allowSplitTransactions: boolean;
  useNarrationSimilarity: boolean;
  minNarrationScore: number; // 0..1
  invertCounterpartySides: boolean;
}

export interface EngineMatchGroup {
  matchType: 'ONE_TO_ONE' | 'ONE_TO_MANY' | 'MANY_TO_ONE' | 'PARTIAL';
  status: 'CONFIRMED' | 'PROPOSED';
  ruleTier: string;
  confidenceScore: string;
  matchBasis: string;
  internalIds: number[];
  externalIds: number[];
  internalTotal: string;
  externalTotal: string;
  differenceAmount: string;
}

export type DiscrepancyCategory =
  | 'MISSING_IN_INTERNAL_BOOKS'
  | 'MISSING_IN_EXTERNAL_STATEMENT'
  | 'AMOUNT_MISMATCH'
  | 'DATE_MISMATCH'
  | 'DUPLICATE_TRANSACTION'
  | 'REFERENCE_MISMATCH'
  | 'POSSIBLE_PARTIAL_PAYMENT'
  | 'POSSIBLE_CONSOLIDATED_PAYMENT'
  | 'OPENING_BALANCE_MISMATCH'
  | 'UNCLASSIFIED_DISCREPANCY';

export interface EngineDiscrepancy {
  category: DiscrepancyCategory;
  ledgerTransactionId: number | null;
  externalTransactionId: number | null;
  txnDate: string;
  referenceNo: string;
  particulars: string;
  internalAmount: string;
  externalAmount: string;
  differenceAmount: string;
  suggestedAction: string;
}

export interface BrsSummary {
  cashBookClosingBalance: string;
  bankStatementClosingBalance: string;
  unpresentedChequesTotal: string;
  unpresentedChequesCount: number;
  depositsNotCreditedTotal: string;
  depositsNotCreditedCount: number;
  bankChargesTotal: string;
  bankChargesCount: number;
  interestCreditedTotal: string;
  interestCreditedCount: number;
  otherUnrecordedBankDebitsTotal: string;
  otherUnrecordedBankCreditsTotal: string;
  reconciledBankBalance: string;
  unexplainedDifference: string;
  items: {
    group: 'UNPRESENTED_CHEQUE' | 'DEPOSIT_NOT_CREDITED' | 'BANK_CHARGES' | 'INTEREST_CREDITED' | 'UNRECORDED_BANK_DEBIT' | 'UNRECORDED_BANK_CREDIT';
    txnDate: string;
    referenceNo: string;
    particulars: string;
    amount: string;
  }[];
}

export interface ReconciliationEngineResult {
  matchGroups: EngineMatchGroup[];
  discrepancies: EngineDiscrepancy[];
  internalClosingBalance: string;
  externalClosingBalance: string;
  totalInternalDebit: string;
  totalInternalCredit: string;
  totalExternalDebit: string;
  totalExternalCredit: string;
  matchedCount: number;
  proposedCount: number;
  unmatchedInternalCount: number;
  unmatchedExternalCount: number;
  matchedAmount: string;
  unmatchedAmount: string;
  discrepancyAmount: string;
  accuracyPercent: string;
  brsSummary: BrsSummary | null;
}

interface NormalizedEntry {
  raw: EngineTransaction;
  debitPaisa: bigint;
  creditPaisa: bigint;
  netPaisa: bigint; // debit - credit
  absAmountPaisa: bigint;
  polarity: 'DR' | 'CR';
  normInvoice: string;
  normRef: string;
  normVoucher: string;
  tokens: Set<string>;
}

function normalizeCode(val: string): string {
  return val.trim().toLowerCase().replace(/[^a-z0-9]/g, '');
}

const STOP_WORDS = new Set([
  'to', 'by', 'being', 'payment', 'paid', 'received', 'against', 'inv', 'invoice', 'bill',
  'no', 'dt', 'dated', 'neft', 'rtgs', 'imps', 'upi', 'chq', 'cheque', 'transfer', 'from',
  'for', 'the', 'and', 'ltd', 'pvt', 'private', 'limited', 'account', 'a/c', 'ac', 'trf',
]);

function tokenize(text: string): Set<string> {
  const words = text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 3 && !STOP_WORDS.has(w));
  return new Set(words);
}

function jaccardSimilarity(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let inter = 0;
  for (const w of a) {
    if (b.has(w)) inter++;
  }
  const union = a.size + b.size - inter;
  return union === 0 ? 0 : inter / union;
}

function prepareEntry(raw: EngineTransaction): NormalizedEntry {
  const debitPaisa = parseToPaisa(raw.debit);
  const creditPaisa = parseToPaisa(raw.credit);
  const netPaisa = debitPaisa - creditPaisa;
  const absAmountPaisa = absPaisa(netPaisa);
  const polarity: 'DR' | 'CR' = netPaisa >= 0n ? 'DR' : 'CR';
  return {
    raw,
    debitPaisa,
    creditPaisa,
    netPaisa,
    absAmountPaisa,
    polarity,
    normInvoice: normalizeCode(raw.invoiceNo),
    normRef: normalizeCode(raw.referenceNo),
    normVoucher: normalizeCode(raw.voucherNo),
    tokens: tokenize(`${raw.particulars} ${raw.narration} ${raw.invoiceNo} ${raw.referenceNo}`),
  };
}

function sidesCompatible(a: NormalizedEntry, b: NormalizedEntry, invertCounterpartySides: boolean): boolean {
  if (invertCounterpartySides) {
    return a.polarity !== b.polarity;
  }
  return a.polarity === b.polarity;
}

function shareStrongRef(a: NormalizedEntry, b: NormalizedEntry): { matched: boolean; label: string } {
  const aCodes = [a.normInvoice, a.normRef].filter((c) => c.length >= 3);
  const bCodes = [b.normInvoice, b.normRef].filter((c) => c.length >= 3);
  for (const ca of aCodes) {
    for (const cb of bCodes) {
      if (ca === cb) return { matched: true, label: a.raw.invoiceNo || a.raw.referenceNo };
    }
  }
  return { matched: false, label: '' };
}

function findSubsetSum(
  candidates: NormalizedEntry[],
  targetPaisa: bigint,
  tolerancePaisa: bigint,
  maxItems = 5
): NormalizedEntry[] | null {
  // Deterministic bounded DFS over sorted candidates (capped to first 24 unmatched on matching polarity)
  const pool = candidates.slice(0, 24);
  let best: NormalizedEntry[] | null = null;
  let bestDiff = tolerancePaisa + 1n;

  function dfs(startIdx: number, chosen: NormalizedEntry[], runningSum: bigint) {
    if (chosen.length >= 2) {
      const diff = absPaisa(runningSum - targetPaisa);
      if (diff <= tolerancePaisa && diff < bestDiff) {
        bestDiff = diff;
        best = [...chosen];
      }
    }
    if (chosen.length >= maxItems) return;
    if (runningSum > targetPaisa + tolerancePaisa) return;

    for (let i = startIdx; i < pool.length; i++) {
      const next = pool[i];
      dfs(i + 1, [...chosen, next], runningSum + next.absAmountPaisa);
      if (bestDiff === 0n) return;
    }
  }

  dfs(0, [], 0n);
  return best;
}

export function runReconciliationEngine(params: {
  reconciliationType: 'VENDOR' | 'CUSTOMER' | 'BANK' | 'BRANCH';
  internalOpeningBalance: string;
  externalOpeningBalance: string;
  internalTransactions: EngineTransaction[];
  externalTransactions: EngineTransaction[];
  rule: EngineRuleConfig;
}): ReconciliationEngineResult {
  const { reconciliationType, rule } = params;
  const amountTolPaisa = absPaisa(parseToPaisa(rule.amountTolerance));
  const intOpenPaisa = parseToPaisa(params.internalOpeningBalance);
  const extOpenPaisa = parseToPaisa(params.externalOpeningBalance);

  const internals = params.internalTransactions.map(prepareEntry);
  const externals = params.externalTransactions.map(prepareEntry);

  const usedInternal = new Set<number>();
  const usedExternal = new Set<number>();
  const matchGroups: EngineMatchGroup[] = [];
  const discrepancies: EngineDiscrepancy[] = [];

  // Opening Balance Check (account for mirror polarity on counterparty/bank statements)
  const expectedExtOpen = rule.invertCounterpartySides ? -intOpenPaisa : intOpenPaisa;
  const openDiff = absPaisa(extOpenPaisa - expectedExtOpen);
  if (openDiff > amountTolPaisa && (intOpenPaisa !== 0n || extOpenPaisa !== 0n)) {
    discrepancies.push({
      category: 'OPENING_BALANCE_MISMATCH',
      ledgerTransactionId: null,
      externalTransactionId: null,
      txnDate: internals[0]?.raw.txnDate || externals[0]?.raw.txnDate || '',
      referenceNo: 'OPENING-BAL',
      particulars: 'Opening Balance Variance between Internal Books and External Statement',
      internalAmount: paisaToNumericString(intOpenPaisa),
      externalAmount: paisaToNumericString(extOpenPaisa),
      differenceAmount: paisaToNumericString(openDiff),
      suggestedAction: 'Reconcile prior period closing balance and confirm unadjusted carry-forward entries.',
    });
  }

  // Flag duplicates immediately in discrepancy list while letting unique instances still reconcile cleanly
  for (const item of internals) {
    if (item.raw.isDuplicateFlag) {
      discrepancies.push({
        category: 'DUPLICATE_TRANSACTION',
        ledgerTransactionId: item.raw.id,
        externalTransactionId: null,
        txnDate: item.raw.txnDate,
        referenceNo: item.raw.invoiceNo || item.raw.referenceNo || item.raw.voucherNo,
        particulars: item.raw.particulars || item.raw.narration || 'Duplicate internal ledger entry',
        internalAmount: paisaToNumericString(item.absAmountPaisa),
        externalAmount: '0.00',
        differenceAmount: paisaToNumericString(item.absAmountPaisa),
        suggestedAction: 'Verify duplicate posting in internal accounting books and pass reversal entry if posted twice.',
      });
    }
  }
  for (const item of externals) {
    if (item.raw.isDuplicateFlag) {
      discrepancies.push({
        category: 'DUPLICATE_TRANSACTION',
        ledgerTransactionId: null,
        externalTransactionId: item.raw.id,
        txnDate: item.raw.txnDate,
        referenceNo: item.raw.invoiceNo || item.raw.referenceNo || item.raw.voucherNo,
        particulars: item.raw.particulars || item.raw.narration || 'Duplicate external statement entry',
        internalAmount: '0.00',
        externalAmount: paisaToNumericString(item.absAmountPaisa),
        differenceAmount: paisaToNumericString(item.absAmountPaisa),
        suggestedAction: 'Confirm with counterparty whether this invoice/entry was billed twice on their statement.',
      });
    }
  }

  // TIER 1: Exact Invoice/Reference Number + Amount (auto-confirmed only if exact amount and unique)
  for (const intItem of internals) {
    if (usedInternal.has(intItem.raw.id) || intItem.raw.isDuplicateFlag) continue;
    const candidates = externals.filter((extItem) => {
      if (usedExternal.has(extItem.raw.id) || extItem.raw.isDuplicateFlag) return false;
      if (!sidesCompatible(intItem, extItem, rule.invertCounterpartySides)) return false;
      const refCheck = shareStrongRef(intItem, extItem);
      if (!refCheck.matched) return false;
      return absPaisa(intItem.absAmountPaisa - extItem.absAmountPaisa) <= amountTolPaisa;
    });

    if (candidates.length === 1) {
      const extItem = candidates[0];
      const diff = absPaisa(intItem.absAmountPaisa - extItem.absAmountPaisa);
      const dayDiff = daysBetweenIso(intItem.raw.txnDate, extItem.raw.txnDate);
      const exactAmountAndDate = diff === 0n && dayDiff <= rule.dateToleranceDays;
      usedInternal.add(intItem.raw.id);
      usedExternal.add(extItem.raw.id);
      const refLabel = shareStrongRef(intItem, extItem).label;
      matchGroups.push({
        matchType: 'ONE_TO_ONE',
        status: exactAmountAndDate ? 'CONFIRMED' : 'PROPOSED',
        ruleTier: 'TIER_1_INVOICE_REF_AMOUNT',
        confidenceScore: exactAmountAndDate ? '99.00' : '91.00',
        matchBasis:
          diff === 0n
            ? `Exact reference (${refLabel}) and exact amount matched (${dayDiff === 0 ? 'same date' : `${dayDiff}d apart`}).`
            : `Reference (${refLabel}) matched within rounding tolerance (diff ₹${paisaToNumericString(diff)}).`,
        internalIds: [intItem.raw.id],
        externalIds: [extItem.raw.id],
        internalTotal: paisaToNumericString(intItem.absAmountPaisa),
        externalTotal: paisaToNumericString(extItem.absAmountPaisa),
        differenceAmount: paisaToNumericString(diff),
      });
    } else if (candidates.length > 1) {
      // Ambiguous: pick closest date as PROPOSED (never auto-confirm!)
      candidates.sort(
        (a, b) =>
          daysBetweenIso(intItem.raw.txnDate, a.raw.txnDate) -
          daysBetweenIso(intItem.raw.txnDate, b.raw.txnDate)
      );
      const extItem = candidates[0];
      const diff = absPaisa(intItem.absAmountPaisa - extItem.absAmountPaisa);
      usedInternal.add(intItem.raw.id);
      usedExternal.add(extItem.raw.id);
      matchGroups.push({
        matchType: 'ONE_TO_ONE',
        status: 'PROPOSED',
        ruleTier: 'TIER_1_AMBIGUOUS_REF',
        confidenceScore: '82.00',
        matchBasis: `Multiple external candidates shared reference and amount; proposed closest date for manual review.`,
        internalIds: [intItem.raw.id],
        externalIds: [extItem.raw.id],
        internalTotal: paisaToNumericString(intItem.absAmountPaisa),
        externalTotal: paisaToNumericString(extItem.absAmountPaisa),
        differenceAmount: paisaToNumericString(diff),
      });
    }
  }

  // TIER 2: Exact Voucher Number + Exact Amount
  for (const intItem of internals) {
    if (usedInternal.has(intItem.raw.id) || intItem.raw.isDuplicateFlag || intItem.normVoucher.length < 3) continue;
    const candidates = externals.filter((extItem) => {
      if (usedExternal.has(extItem.raw.id) || extItem.raw.isDuplicateFlag) return false;
      if (!sidesCompatible(intItem, extItem, rule.invertCounterpartySides)) return false;
      const matchesVoucher =
        extItem.normVoucher === intItem.normVoucher ||
        extItem.normRef === intItem.normVoucher ||
        extItem.normInvoice === intItem.normVoucher;
      return matchesVoucher && absPaisa(intItem.absAmountPaisa - extItem.absAmountPaisa) <= amountTolPaisa;
    });

    if (candidates.length === 1) {
      const extItem = candidates[0];
      const diff = absPaisa(intItem.absAmountPaisa - extItem.absAmountPaisa);
      usedInternal.add(intItem.raw.id);
      usedExternal.add(extItem.raw.id);
      matchGroups.push({
        matchType: 'ONE_TO_ONE',
        status: diff === 0n ? 'CONFIRMED' : 'PROPOSED',
        ruleTier: 'TIER_2_VOUCHER_AMOUNT',
        confidenceScore: diff === 0n ? '97.00' : '89.00',
        matchBasis: `Exact voucher number (${intItem.raw.voucherNo}) and amount matched.`,
        internalIds: [intItem.raw.id],
        externalIds: [extItem.raw.id],
        internalTotal: paisaToNumericString(intItem.absAmountPaisa),
        externalTotal: paisaToNumericString(extItem.absAmountPaisa),
        differenceAmount: paisaToNumericString(diff),
      });
    }
  }

  // TIER 3: Exact Amount + Exact Date (auto-confirmed ONLY if unique 1:1 and no conflicting references)
  for (const intItem of internals) {
    if (usedInternal.has(intItem.raw.id) || intItem.raw.isDuplicateFlag) continue;
    const candidates = externals.filter((extItem) => {
      if (usedExternal.has(extItem.raw.id) || extItem.raw.isDuplicateFlag) return false;
      if (!sidesCompatible(intItem, extItem, rule.invertCounterpartySides)) return false;
      return extItem.absAmountPaisa === intItem.absAmountPaisa && extItem.raw.txnDate === intItem.raw.txnDate;
    });

    if (candidates.length === 1) {
      const extItem = candidates[0];
      const intRef = intItem.normInvoice || intItem.normRef;
      const extRef = extItem.normInvoice || extItem.normRef;
      const conflictingRefs = Boolean(intRef && extRef && intRef !== extRef);

      usedInternal.add(intItem.raw.id);
      usedExternal.add(extItem.raw.id);
      matchGroups.push({
        matchType: 'ONE_TO_ONE',
        status: conflictingRefs ? 'PROPOSED' : 'CONFIRMED',
        ruleTier: 'TIER_3_EXACT_AMOUNT_DATE',
        confidenceScore: conflictingRefs ? '80.00' : '95.00',
        matchBasis: conflictingRefs
          ? `Exact amount and date (${intItem.raw.txnDate}) matched, but reference numbers differ — requires review.`
          : `Unique exact amount and exact date (${intItem.raw.txnDate}) match.`,
        internalIds: [intItem.raw.id],
        externalIds: [extItem.raw.id],
        internalTotal: paisaToNumericString(intItem.absAmountPaisa),
        externalTotal: paisaToNumericString(extItem.absAmountPaisa),
        differenceAmount: '0.00',
      });

      if (conflictingRefs) {
        discrepancies.push({
          category: 'REFERENCE_MISMATCH',
          ledgerTransactionId: intItem.raw.id,
          externalTransactionId: extItem.raw.id,
          txnDate: intItem.raw.txnDate,
          referenceNo: `${intItem.raw.invoiceNo || intItem.raw.referenceNo} vs ${extItem.raw.invoiceNo || extItem.raw.referenceNo}`,
          particulars: intItem.raw.particulars || extItem.raw.particulars,
          internalAmount: paisaToNumericString(intItem.absAmountPaisa),
          externalAmount: paisaToNumericString(extItem.absAmountPaisa),
          differenceAmount: '0.00',
          suggestedAction: 'Verify invoice/reference number mismatch before confirming proposed match.',
        });
      }
    }
  }

  // TIER 4: Exact Amount within Configurable Date Tolerance (ALWAYS PROPOSED)
  for (const intItem of internals) {
    if (usedInternal.has(intItem.raw.id) || intItem.raw.isDuplicateFlag) continue;
    const candidates = externals
      .filter((extItem) => {
        if (usedExternal.has(extItem.raw.id) || extItem.raw.isDuplicateFlag) return false;
        if (!sidesCompatible(intItem, extItem, rule.invertCounterpartySides)) return false;
        if (absPaisa(intItem.absAmountPaisa - extItem.absAmountPaisa) > amountTolPaisa) return false;
        const dd = daysBetweenIso(intItem.raw.txnDate, extItem.raw.txnDate);
        return dd > 0 && dd <= rule.dateToleranceDays;
      })
      .sort(
        (a, b) =>
          daysBetweenIso(intItem.raw.txnDate, a.raw.txnDate) -
          daysBetweenIso(intItem.raw.txnDate, b.raw.txnDate)
      );

    if (candidates.length > 0) {
      const extItem = candidates[0];
      const dd = daysBetweenIso(intItem.raw.txnDate, extItem.raw.txnDate);
      const diff = absPaisa(intItem.absAmountPaisa - extItem.absAmountPaisa);
      usedInternal.add(intItem.raw.id);
      usedExternal.add(extItem.raw.id);
      matchGroups.push({
        matchType: 'ONE_TO_ONE',
        status: 'PROPOSED',
        ruleTier: 'TIER_4_DATE_TOLERANCE',
        confidenceScore: String(Math.max(76, 90 - dd * 2)) + '.00',
        matchBasis: `Amount matched within ${dd}-day posting date tolerance (${intItem.raw.txnDate} vs ${extItem.raw.txnDate}).`,
        internalIds: [intItem.raw.id],
        externalIds: [extItem.raw.id],
        internalTotal: paisaToNumericString(intItem.absAmountPaisa),
        externalTotal: paisaToNumericString(extItem.absAmountPaisa),
        differenceAmount: paisaToNumericString(diff),
      });
    }
  }

  // TIER 5: Amount + Narration Token Similarity (ALWAYS PROPOSED)
  if (rule.useNarrationSimilarity) {
    for (const intItem of internals) {
      if (usedInternal.has(intItem.raw.id) || intItem.raw.isDuplicateFlag) continue;
      let bestExt: NormalizedEntry | null = null;
      let bestScore = 0;

      for (const extItem of externals) {
        if (usedExternal.has(extItem.raw.id) || extItem.raw.isDuplicateFlag) continue;
        if (!sidesCompatible(intItem, extItem, rule.invertCounterpartySides)) continue;
        if (absPaisa(intItem.absAmountPaisa - extItem.absAmountPaisa) > amountTolPaisa) continue;
        const sim = jaccardSimilarity(intItem.tokens, extItem.tokens);
        if (sim >= rule.minNarrationScore && sim > bestScore) {
          bestScore = sim;
          bestExt = extItem;
        }
      }

      if (bestExt) {
        const diff = absPaisa(intItem.absAmountPaisa - bestExt.absAmountPaisa);
        usedInternal.add(intItem.raw.id);
        usedExternal.add(bestExt.raw.id);
        matchGroups.push({
          matchType: 'ONE_TO_ONE',
          status: 'PROPOSED',
          ruleTier: 'TIER_5_NARRATION_SIMILARITY',
          confidenceScore: (70 + Math.round(bestScore * 18)).toFixed(2),
          matchBasis: `Amount matched with ${(bestScore * 100).toFixed(0)}% particulars/narration similarity.`,
          internalIds: [intItem.raw.id],
          externalIds: [bestExt.raw.id],
          internalTotal: paisaToNumericString(intItem.absAmountPaisa),
          externalTotal: paisaToNumericString(bestExt.absAmountPaisa),
          differenceAmount: paisaToNumericString(diff),
        });
      }
    }
  }

  // TIER 6A: Consolidated Payments (1 External settling 2..5 Internals, OR 1 Internal settling 2..5 Externals)
  if (rule.allowConsolidatedPayments || rule.allowSplitTransactions) {
    // 1 External <-> Multiple Internals
    for (const extItem of externals) {
      if (usedExternal.has(extItem.raw.id) || extItem.raw.isDuplicateFlag) continue;
      const pool = internals.filter(
        (i) =>
          !usedInternal.has(i.raw.id) &&
          !i.raw.isDuplicateFlag &&
          sidesCompatible(i, extItem, rule.invertCounterpartySides) &&
          i.absAmountPaisa < extItem.absAmountPaisa
      );
      if (pool.length < 2) continue;
      const subset = findSubsetSum(pool, extItem.absAmountPaisa, amountTolPaisa, 5);
      if (subset) {
        const sumInt = sumPaisa(subset.map((s) => s.absAmountPaisa));
        const diff = absPaisa(sumInt - extItem.absAmountPaisa);
        usedExternal.add(extItem.raw.id);
        subset.forEach((s) => usedInternal.add(s.raw.id));
        matchGroups.push({
          matchType: 'MANY_TO_ONE',
          status: 'PROPOSED',
          ruleTier: 'TIER_6_CONSOLIDATED_SETTLEMENT',
          confidenceScore: diff === 0n ? '85.00' : '78.00',
          matchBasis: `${subset.length} internal entries sum to external consolidated entry (${extItem.raw.invoiceNo || extItem.raw.referenceNo || extItem.raw.txnDate}).`,
          internalIds: subset.map((s) => s.raw.id),
          externalIds: [extItem.raw.id],
          internalTotal: paisaToNumericString(sumInt),
          externalTotal: paisaToNumericString(extItem.absAmountPaisa),
          differenceAmount: paisaToNumericString(diff),
        });
      }
    }

    // 1 Internal <-> Multiple Externals (Split payments or multiple bills settled by one payment)
    for (const intItem of internals) {
      if (usedInternal.has(intItem.raw.id) || intItem.raw.isDuplicateFlag) continue;
      const pool = externals.filter(
        (e) =>
          !usedExternal.has(e.raw.id) &&
          !e.raw.isDuplicateFlag &&
          sidesCompatible(intItem, e, rule.invertCounterpartySides) &&
          e.absAmountPaisa < intItem.absAmountPaisa
      );
      if (pool.length < 2) continue;
      const subset = findSubsetSum(pool, intItem.absAmountPaisa, amountTolPaisa, 5);
      if (subset) {
        const sumExt = sumPaisa(subset.map((s) => s.absAmountPaisa));
        const diff = absPaisa(intItem.absAmountPaisa - sumExt);
        usedInternal.add(intItem.raw.id);
        subset.forEach((s) => usedExternal.add(s.raw.id));
        matchGroups.push({
          matchType: 'ONE_TO_MANY',
          status: 'PROPOSED',
          ruleTier: 'TIER_6_SPLIT_OR_MULTI_INVOICE',
          confidenceScore: diff === 0n ? '85.00' : '78.00',
          matchBasis: `1 internal entry matched to ${subset.length} external entries summing to ₹${paisaToNumericString(sumExt)}.`,
          internalIds: [intItem.raw.id],
          externalIds: subset.map((s) => s.raw.id),
          internalTotal: paisaToNumericString(intItem.absAmountPaisa),
          externalTotal: paisaToNumericString(sumExt),
          differenceAmount: paisaToNumericString(diff),
        });
      }
    }
  }

  // TIER 6B: Partial Payment & Same-Ref Amount/Date Mismatch Classification
  const remainingInternals = internals.filter((i) => !usedInternal.has(i.raw.id) && !i.raw.isDuplicateFlag);
  const remainingExternals = externals.filter((e) => !usedExternal.has(e.raw.id) && !e.raw.isDuplicateFlag);
  const pairedDiscrepancyInternal = new Set<number>();
  const pairedDiscrepancyExternal = new Set<number>();

  for (const intItem of remainingInternals) {
    for (const extItem of remainingExternals) {
      if (pairedDiscrepancyExternal.has(extItem.raw.id)) continue;
      const refCheck = shareStrongRef(intItem, extItem);
      if (!refCheck.matched) continue;

      pairedDiscrepancyInternal.add(intItem.raw.id);
      pairedDiscrepancyExternal.add(extItem.raw.id);

      const diff = absPaisa(intItem.absAmountPaisa - extItem.absAmountPaisa);
      const dd = daysBetweenIso(intItem.raw.txnDate, extItem.raw.txnDate);

      if (diff === 0n && dd > rule.dateToleranceDays) {
        discrepancies.push({
          category: 'DATE_MISMATCH',
          ledgerTransactionId: intItem.raw.id,
          externalTransactionId: extItem.raw.id,
          txnDate: intItem.raw.txnDate,
          referenceNo: refCheck.label,
          particulars: intItem.raw.particulars || extItem.raw.particulars,
          internalAmount: paisaToNumericString(intItem.absAmountPaisa),
          externalAmount: paisaToNumericString(extItem.absAmountPaisa),
          differenceAmount: '0.00',
          suggestedAction: `Posting date differs by ${dd} days (${intItem.raw.txnDate} vs ${extItem.raw.txnDate}). Verify accounting period cutoff.`,
        });
      } else if (rule.allowPartialPayments && extItem.absAmountPaisa < intItem.absAmountPaisa && diff > amountTolPaisa) {
        // Propose partial match AND record partial payment discrepancy for the unpaid balance
        usedInternal.add(intItem.raw.id);
        usedExternal.add(extItem.raw.id);
        matchGroups.push({
          matchType: 'PARTIAL',
          status: 'PROPOSED',
          ruleTier: 'TIER_6_PARTIAL_PAYMENT',
          confidenceScore: '76.00',
          matchBasis: `Partial settlement detected on reference ${refCheck.label}; remaining balance ₹${paisaToNumericString(diff)}.`,
          internalIds: [intItem.raw.id],
          externalIds: [extItem.raw.id],
          internalTotal: paisaToNumericString(intItem.absAmountPaisa),
          externalTotal: paisaToNumericString(extItem.absAmountPaisa),
          differenceAmount: paisaToNumericString(diff),
        });
        discrepancies.push({
          category: 'POSSIBLE_PARTIAL_PAYMENT',
          ledgerTransactionId: intItem.raw.id,
          externalTransactionId: extItem.raw.id,
          txnDate: intItem.raw.txnDate,
          referenceNo: refCheck.label,
          particulars: intItem.raw.particulars || extItem.raw.particulars,
          internalAmount: paisaToNumericString(intItem.absAmountPaisa),
          externalAmount: paisaToNumericString(extItem.absAmountPaisa),
          differenceAmount: paisaToNumericString(diff),
          suggestedAction: `Partial payment/TDS deduction of ₹${paisaToNumericString(diff)} remaining on ${refCheck.label}. Confirm short payment or TDS credit.`,
        });
      } else {
        discrepancies.push({
          category: 'AMOUNT_MISMATCH',
          ledgerTransactionId: intItem.raw.id,
          externalTransactionId: extItem.raw.id,
          txnDate: intItem.raw.txnDate,
          referenceNo: refCheck.label,
          particulars: intItem.raw.particulars || extItem.raw.particulars,
          internalAmount: paisaToNumericString(intItem.absAmountPaisa),
          externalAmount: paisaToNumericString(extItem.absAmountPaisa),
          differenceAmount: paisaToNumericString(diff),
          suggestedAction: `Same reference (${refCheck.label}) differs by ₹${paisaToNumericString(diff)}. Check GST, TDS, freight, or credit note adjustments.`,
        });
      }
      break;
    }
  }

  // Remaining Unmatched Internal & External Items
  const unmatchedInternals = internals.filter((i) => !usedInternal.has(i.raw.id) && !i.raw.isDuplicateFlag);
  const unmatchedExternals = externals.filter((e) => !usedExternal.has(e.raw.id) && !e.raw.isDuplicateFlag);

  for (const item of unmatchedInternals) {
    if (pairedDiscrepancyInternal.has(item.raw.id)) continue;
    discrepancies.push({
      category: 'MISSING_IN_EXTERNAL_STATEMENT',
      ledgerTransactionId: item.raw.id,
      externalTransactionId: null,
      txnDate: item.raw.txnDate,
      referenceNo: item.raw.invoiceNo || item.raw.referenceNo || item.raw.voucherNo,
      particulars: item.raw.particulars || item.raw.narration || 'Unmatched internal entry',
      internalAmount: paisaToNumericString(item.absAmountPaisa),
      externalAmount: '0.00',
      differenceAmount: paisaToNumericString(item.absAmountPaisa),
      suggestedAction:
        reconciliationType === 'BANK'
          ? item.polarity === 'CR'
            ? 'Cheque issued in Cash Book but not yet presented to bank.'
            : 'Deposit recorded in Cash Book but not yet credited by bank.'
          : 'Entry exists in internal books but is missing from counterparty statement. Share voucher copy for confirmation.',
    });
  }

  for (const item of unmatchedExternals) {
    if (pairedDiscrepancyExternal.has(item.raw.id)) continue;
    discrepancies.push({
      category: 'MISSING_IN_INTERNAL_BOOKS',
      ledgerTransactionId: null,
      externalTransactionId: item.raw.id,
      txnDate: item.raw.txnDate,
      referenceNo: item.raw.invoiceNo || item.raw.referenceNo || item.raw.voucherNo,
      particulars: item.raw.particulars || item.raw.narration || 'Unmatched external entry',
      internalAmount: '0.00',
      externalAmount: paisaToNumericString(item.absAmountPaisa),
      differenceAmount: paisaToNumericString(item.absAmountPaisa),
      suggestedAction:
        reconciliationType === 'BANK'
          ? item.polarity === 'DR'
            ? 'Unrecorded bank debit/charges on statement. Pass bank charges or payment voucher in Cash Book.'
            : 'Unrecorded bank credit/interest on statement. Verify direct receipt or interest income and book in ledger.'
          : 'Entry appears on external statement but is missing in internal books. Verify invoice receipt or missing credit note.',
    });
  }

  // Totals & Balances (Exact Paisa Arithmetic)
  const totalIntDr = sumPaisa(internals.map((i) => i.debitPaisa));
  const totalIntCr = sumPaisa(internals.map((i) => i.creditPaisa));
  const totalExtDr = sumPaisa(externals.map((e) => e.debitPaisa));
  const totalExtCr = sumPaisa(externals.map((e) => e.creditPaisa));

  const internalClosingPaisa = intOpenPaisa + totalIntDr - totalIntCr;
  const externalClosingPaisa = extOpenPaisa + totalExtDr - totalExtCr;

  const confirmedGroups = matchGroups.filter((g) => g.status === 'CONFIRMED');
  const proposedGroups = matchGroups.filter((g) => g.status === 'PROPOSED');

  const matchedAmountPaisa = sumPaisa(confirmedGroups.map((g) => parseToPaisa(g.internalTotal)));
  const unmatchedAmountPaisa =
    sumPaisa(unmatchedInternals.map((i) => i.absAmountPaisa)) +
    sumPaisa(unmatchedExternals.map((e) => e.absAmountPaisa));
  const discrepancyAmountPaisa = sumPaisa(discrepancies.map((d) => absPaisa(parseToPaisa(d.differenceAmount))));

  const totalTxns = internals.length + externals.length;
  const confirmedTxnCount = confirmedGroups.reduce((acc, g) => acc + g.internalIds.length + g.externalIds.length, 0);

  // Dedicated Bank Reconciliation Statement (BRS) Schedule
  let brsSummary: BrsSummary | null = null;
  if (reconciliationType === 'BANK') {
    const brsItems: BrsSummary['items'] = [];
    let unpresentedCheques = 0n;
    let unpresentedCount = 0;
    let depositsNotCredited = 0n;
    let depositsCount = 0;
    let bankCharges = 0n;
    let bankChargesCount = 0;
    let interestCredited = 0n;
    let interestCount = 0;
    let otherBankDebits = 0n;
    let otherBankCredits = 0n;

    for (const item of unmatchedInternals) {
      if (item.polarity === 'CR') {
        // Payment / cheque issued in Cash Book, not yet presented at bank -> Add to Cash Book balance
        unpresentedCheques += item.absAmountPaisa;
        unpresentedCount++;
        brsItems.push({
          group: 'UNPRESENTED_CHEQUE',
          txnDate: item.raw.txnDate,
          referenceNo: item.raw.referenceNo || item.raw.voucherNo || item.raw.invoiceNo,
          particulars: item.raw.particulars || item.raw.narration,
          amount: paisaToNumericString(item.absAmountPaisa),
        });
      } else {
        // Deposit in Cash Book, not yet cleared by bank -> Less from Cash Book balance
        depositsNotCredited += item.absAmountPaisa;
        depositsCount++;
        brsItems.push({
          group: 'DEPOSIT_NOT_CREDITED',
          txnDate: item.raw.txnDate,
          referenceNo: item.raw.referenceNo || item.raw.voucherNo || item.raw.invoiceNo,
          particulars: item.raw.particulars || item.raw.narration,
          amount: paisaToNumericString(item.absAmountPaisa),
        });
      }
    }

    for (const item of unmatchedExternals) {
      const desc = `${item.raw.particulars} ${item.raw.narration}`.toLowerCase();
      if (item.polarity === 'DR') {
        // Bank statement withdrawal not in Cash Book -> Less from Cash Book balance
        if (/(charge|fee|sms|gst|folio|commission|maintenance|cheque return)/i.test(desc)) {
          bankCharges += item.absAmountPaisa;
          bankChargesCount++;
          brsItems.push({
            group: 'BANK_CHARGES',
            txnDate: item.raw.txnDate,
            referenceNo: item.raw.referenceNo || item.raw.voucherNo,
            particulars: item.raw.particulars || item.raw.narration,
            amount: paisaToNumericString(item.absAmountPaisa),
          });
        } else {
          otherBankDebits += item.absAmountPaisa;
          brsItems.push({
            group: 'UNRECORDED_BANK_DEBIT',
            txnDate: item.raw.txnDate,
            referenceNo: item.raw.referenceNo || item.raw.voucherNo,
            particulars: item.raw.particulars || item.raw.narration,
            amount: paisaToNumericString(item.absAmountPaisa),
          });
        }
      } else {
        // Bank statement credit not in Cash Book -> Add to Cash Book balance
        if (/(interest|int\.|int cr|dividend)/i.test(desc)) {
          interestCredited += item.absAmountPaisa;
          interestCount++;
          brsItems.push({
            group: 'INTEREST_CREDITED',
            txnDate: item.raw.txnDate,
            referenceNo: item.raw.referenceNo || item.raw.voucherNo,
            particulars: item.raw.particulars || item.raw.narration,
            amount: paisaToNumericString(item.absAmountPaisa),
          });
        } else {
          otherBankCredits += item.absAmountPaisa;
          brsItems.push({
            group: 'UNRECORDED_BANK_CREDIT',
            txnDate: item.raw.txnDate,
            referenceNo: item.raw.referenceNo || item.raw.voucherNo,
            particulars: item.raw.particulars || item.raw.narration,
            amount: paisaToNumericString(item.absAmountPaisa),
          });
        }
      }
    }

    // Standard Indian Bank Reconciliation Statement Formula:
    // Balance as per Cash Book (Dr positive)
    // + Cheques issued but not presented + Interest/Direct credits by bank
    // - Cheques deposited not yet credited - Bank charges & unrecorded bank debits
    // = Balance as per Bank Passbook (Cr positive => -externalClosingPaisa when passbook Credits are positive)
    const reconciledBankPaisa =
      internalClosingPaisa +
      unpresentedCheques +
      interestCredited +
      otherBankCredits -
      depositsNotCredited -
      bankCharges -
      otherBankDebits;

    const passbookCreditPositive = -externalClosingPaisa;
    const unexplainedDiff = reconciledBankPaisa - passbookCreditPositive;

    brsSummary = {
      cashBookClosingBalance: paisaToNumericString(internalClosingPaisa),
      bankStatementClosingBalance: paisaToNumericString(passbookCreditPositive),
      unpresentedChequesTotal: paisaToNumericString(unpresentedCheques),
      unpresentedChequesCount: unpresentedCount,
      depositsNotCreditedTotal: paisaToNumericString(depositsNotCredited),
      depositsNotCreditedCount: depositsCount,
      bankChargesTotal: paisaToNumericString(bankCharges),
      bankChargesCount,
      interestCreditedTotal: paisaToNumericString(interestCredited),
      interestCreditedCount: interestCount,
      otherUnrecordedBankDebitsTotal: paisaToNumericString(otherBankDebits),
      otherUnrecordedBankCreditsTotal: paisaToNumericString(otherBankCredits),
      reconciledBankBalance: paisaToNumericString(reconciledBankPaisa),
      unexplainedDifference: paisaToNumericString(unexplainedDiff),
      items: brsItems,
    };
  }

  return {
    matchGroups,
    discrepancies,
    internalClosingBalance: paisaToNumericString(internalClosingPaisa),
    externalClosingBalance: paisaToNumericString(externalClosingPaisa),
    totalInternalDebit: paisaToNumericString(totalIntDr),
    totalInternalCredit: paisaToNumericString(totalIntCr),
    totalExternalDebit: paisaToNumericString(totalExtDr),
    totalExternalCredit: paisaToNumericString(totalExtCr),
    matchedCount: confirmedGroups.length,
    proposedCount: proposedGroups.length,
    unmatchedInternalCount: unmatchedInternals.length,
    unmatchedExternalCount: unmatchedExternals.length,
    matchedAmount: paisaToNumericString(matchedAmountPaisa),
    unmatchedAmount: paisaToNumericString(unmatchedAmountPaisa),
    discrepancyAmount: paisaToNumericString(discrepancyAmountPaisa),
    accuracyPercent: computeAccuracyPercent(confirmedTxnCount, totalTxns),
    brsSummary,
  };
}
