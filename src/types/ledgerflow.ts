export type OrgRole =
  | 'SUPER_ADMIN'
  | 'ORG_OWNER'
  | 'ORG_ADMIN'
  | 'FINANCE_MANAGER'
  | 'ACCOUNTANT'
  | 'VIEWER';

export interface UserProfile {
  id: number;
  uid: string;
  email: string;
  fullName: string;
  avatarUrl: string | null;
  isSuperAdmin: boolean;
}

export interface OrganizationMembership {
  membershipId: number;
  organizationId: number;
  organizationName: string;
  slug: string;
  currency: string;
  timezone: string;
  financialYearStartMonth: number;
  aiEnabled: boolean;
  dataRetentionDays: number;
  role: OrgRole;
  status: string;
}

export interface Company {
  id: number;
  organizationId: number;
  name: string;
  gstin: string;
  pan: string;
  financialYear: string;
  currency: string;
  timezone: string;
  address: string;
  isActive: boolean;
  createdAt: string;
}

export interface ImportedDataset {
  id: number;
  companyId: number;
  name: string;
  datasetKind: 'INTERNAL_LEDGER' | 'EXTERNAL_STATEMENT';
  reconciliationScope: 'VENDOR' | 'CUSTOMER' | 'BANK' | 'BRANCH';
  vendorId: number | null;
  customerId: number | null;
  bankAccountId: number | null;
  branchId: number | null;
  sourceSystem: string;
  periodStart: string;
  periodEnd: string;
  openingBalance: string;
  closingBalance: string;
  totalDebit: string;
  totalCredit: string;
  rowCount: number;
  originalFileName?: string;
  fileType?: string;
  errorRowCount?: number;
  createdAt: string;
}

export interface LedgerTxn {
  id: number;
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
  runningBalance: string | null;
  extraFieldsJson: Record<string, string>;
  isDuplicateFlag: boolean;
  isReversalFlag: boolean;
}

export interface ReconciliationJob {
  id: number;
  companyId: number;
  referenceCode: string;
  name: string;
  reconciliationType: 'VENDOR' | 'CUSTOMER' | 'BANK' | 'BRANCH';
  vendorId: number | null;
  customerId: number | null;
  bankAccountId: number | null;
  branchId: number | null;
  counterpartyBranchId: number | null;
  internalDatasetId: number;
  externalDatasetId: number;
  financialYear: string;
  periodStart: string;
  periodEnd: string;
  status: 'RUNNING' | 'IN_REVIEW' | 'COMPLETED';
  internalOpeningBalance: string;
  externalOpeningBalance: string;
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
  brsSummaryJson?: {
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
      group: string;
      txnDate: string;
      referenceNo: string;
      particulars: string;
      amount: string;
    }[];
  } | null;
  aiSummaryText?: string | null;
  createdAt: string;
}

export interface MatchGroupItem {
  id: number;
  matchType: string;
  status: 'CONFIRMED' | 'PROPOSED' | 'REJECTED';
  ruleTier: string;
  confidenceScore: string;
  matchBasis: string;
  internalTotal: string;
  externalTotal: string;
  differenceAmount: string;
  reviewNote: string | null;
  internalTransactions: LedgerTxn[];
  externalTransactions: LedgerTxn[];
}

export interface DiscrepancyItem {
  id: number;
  jobId: number;
  jobName?: string;
  jobRef?: string;
  jobType?: string;
  category: string;
  txnDate: string;
  referenceNo: string;
  particulars: string;
  internalAmount: string;
  externalAmount: string;
  differenceAmount: string;
  suggestedAction: string;
  resolutionStatus: 'OPEN' | 'IN_PROGRESS' | 'RESOLVED' | 'REOPENED';
  assignedToUserId: number | null;
  assigneeEmail?: string | null;
  assigneeName?: string | null;
  followUpDate: string | null;
  aiExplanation: string | null;
  emailDraft: string | null;
  createdAt: string;
}

export interface SubscriptionPlanItem {
  id: number;
  code: 'STARTER' | 'PROFESSIONAL' | 'BUSINESS';
  name: string;
  audienceTagline: string;
  monthlyPriceInr: string;
  annualPriceInr: string;
  maxCompanies: number;
  maxUsers: number;
  maxReconciliationsPerMonth: number;
  featuresJson: string[];
  isActive: boolean;
}

export type ActiveNavSection =
  | 'dashboard'
  | 'import'
  | 'reconciliations'
  | 'discrepancies'
  | 'vendors'
  | 'customers'
  | 'banking'
  | 'branches'
  | 'reports'
  | 'settings'
  | 'billing'
  | 'admin';
