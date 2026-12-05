import {
  boolean,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  serial,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';

// 1. Users (keyed by Firebase Auth UID)
export const users = pgTable('users', {
  id: serial('id').primaryKey(),
  uid: text('uid').notNull().unique(),
  email: text('email').notNull(),
  fullName: text('full_name').notNull().default(''),
  avatarUrl: text('avatar_url'),
  isSuperAdmin: boolean('is_super_admin').notNull().default(false),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

// 2. Organizations (strict tenant boundary)
export const organizations = pgTable('organizations', {
  id: serial('id').primaryKey(),
  name: text('name').notNull(),
  slug: text('slug').notNull().unique(),
  currency: text('currency').notNull().default('INR'),
  timezone: text('timezone').notNull().default('Asia/Kolkata'),
  financialYearStartMonth: integer('financial_year_start_month').notNull().default(4),
  aiEnabled: boolean('ai_enabled').notNull().default(true),
  dataRetentionDays: integer('data_retention_days').notNull().default(2555), // 7 years Indian statutory default
  ownerUserId: integer('owner_user_id')
    .notNull()
    .references(() => users.id),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

// 3. Organization Members & Roles (RBAC)
export const organizationMembers = pgTable(
  'organization_members',
  {
    id: serial('id').primaryKey(),
    organizationId: integer('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    userId: integer('user_id').references(() => users.id, { onDelete: 'set null' }),
    invitedEmail: text('invited_email').notNull(),
    role: text('role').notNull().default('ACCOUNTANT'), // SUPER_ADMIN | ORG_OWNER | ORG_ADMIN | FINANCE_MANAGER | ACCOUNTANT | VIEWER
    status: text('status').notNull().default('ACTIVE'), // ACTIVE | INVITED | REVOKED
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('org_members_org_email_idx').on(table.organizationId, table.invitedEmail),
    index('org_members_user_idx').on(table.userId),
  ]
);

// 4. Companies (multiple entities per organization)
export const companies = pgTable(
  'companies',
  {
    id: serial('id').primaryKey(),
    organizationId: integer('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    gstin: text('gstin').notNull().default(''),
    pan: text('pan').notNull().default(''),
    financialYear: text('financial_year').notNull().default('2025-26'),
    currency: text('currency').notNull().default('INR'),
    timezone: text('timezone').notNull().default('Asia/Kolkata'),
    address: text('address').notNull().default(''),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('companies_org_idx').on(table.organizationId)]
);

// 5. Branches (multi-branch & intercompany reconciliation)
export const branches = pgTable(
  'branches',
  {
    id: serial('id').primaryKey(),
    organizationId: integer('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    companyId: integer('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),
    code: text('code').notNull(),
    name: text('name').notNull(),
    city: text('city').notNull().default(''),
    gstin: text('gstin').notNull().default(''),
    isHeadOffice: boolean('is_head_office').notNull().default(false),
    openingBalance: numeric('opening_balance', { precision: 18, scale: 2 }).notNull().default('0.00'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('branches_org_company_idx').on(table.organizationId, table.companyId)]
);

// 6. Vendors Master
export const vendors = pgTable(
  'vendors',
  {
    id: serial('id').primaryKey(),
    organizationId: integer('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    companyId: integer('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),
    vendorCode: text('vendor_code').notNull(),
    name: text('name').notNull(),
    gstin: text('gstin').notNull().default(''),
    contactPerson: text('contact_person').notNull().default(''),
    email: text('email').notNull().default(''),
    phone: text('phone').notNull().default(''),
    openingBalance: numeric('opening_balance', { precision: 18, scale: 2 }).notNull().default('0.00'),
    closingBalance: numeric('closing_balance', { precision: 18, scale: 2 }).notNull().default('0.00'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('vendors_org_company_idx').on(table.organizationId, table.companyId)]
);

// 7. Customers Master
export const customers = pgTable(
  'customers',
  {
    id: serial('id').primaryKey(),
    organizationId: integer('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    companyId: integer('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),
    customerCode: text('customer_code').notNull(),
    name: text('name').notNull(),
    gstin: text('gstin').notNull().default(''),
    contactPerson: text('contact_person').notNull().default(''),
    email: text('email').notNull().default(''),
    phone: text('phone').notNull().default(''),
    openingBalance: numeric('opening_balance', { precision: 18, scale: 2 }).notNull().default('0.00'),
    closingBalance: numeric('closing_balance', { precision: 18, scale: 2 }).notNull().default('0.00'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('customers_org_company_idx').on(table.organizationId, table.companyId)]
);

// 8. Bank Accounts Master
export const bankAccounts = pgTable(
  'bank_accounts',
  {
    id: serial('id').primaryKey(),
    organizationId: integer('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    companyId: integer('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),
    bankName: text('bank_name').notNull(),
    accountNumberMasked: text('account_number_masked').notNull(),
    ifscCode: text('ifsc_code').notNull().default(''),
    branchName: text('branch_name').notNull().default(''),
    accountType: text('account_type').notNull().default('CURRENT'),
    openingBalance: numeric('opening_balance', { precision: 18, scale: 2 }).notNull().default('0.00'),
    closingBalance: numeric('closing_balance', { precision: 18, scale: 2 }).notNull().default('0.00'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('bank_accounts_org_company_idx').on(table.organizationId, table.companyId)]
);

// 9. Uploaded Files (immutable file ingestion ledger)
export const uploadedFiles = pgTable(
  'uploaded_files',
  {
    id: serial('id').primaryKey(),
    organizationId: integer('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    companyId: integer('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),
    uploadedByUserId: integer('uploaded_by_user_id')
      .notNull()
      .references(() => users.id),
    originalFileName: text('original_file_name').notNull(),
    fileType: text('file_type').notNull(), // XLSX | XLS | CSV | PDF | SCANNED_PDF
    mimeType: text('mime_type').notNull(),
    fileSizeBytes: integer('file_size_bytes').notNull(),
    sha256Hash: text('sha256_hash').notNull(),
    datasetKind: text('dataset_kind').notNull(), // INTERNAL_LEDGER | EXTERNAL_STATEMENT
    rowCount: integer('row_count').notNull().default(0),
    validRowCount: integer('valid_row_count').notNull().default(0),
    errorRowCount: integer('error_row_count').notNull().default(0),
    rawHeadersJson: jsonb('raw_headers_json').notNull().default([]),
    errorReportJson: jsonb('error_report_json').notNull().default([]),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('uploaded_files_org_idx').on(table.organizationId, table.companyId)]
);

// 10. Imported Datasets
export const importedDatasets = pgTable(
  'imported_datasets',
  {
    id: serial('id').primaryKey(),
    organizationId: integer('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    companyId: integer('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),
    uploadedFileId: integer('uploaded_file_id')
      .notNull()
      .references(() => uploadedFiles.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    datasetKind: text('dataset_kind').notNull(), // INTERNAL_LEDGER | EXTERNAL_STATEMENT
    reconciliationScope: text('reconciliation_scope').notNull().default('VENDOR'), // VENDOR | CUSTOMER | BANK | BRANCH
    vendorId: integer('vendor_id').references(() => vendors.id, { onDelete: 'set null' }),
    customerId: integer('customer_id').references(() => customers.id, { onDelete: 'set null' }),
    bankAccountId: integer('bank_account_id').references(() => bankAccounts.id, { onDelete: 'set null' }),
    branchId: integer('branch_id').references(() => branches.id, { onDelete: 'set null' }),
    sourceSystem: text('source_system').notNull().default('Excel / Tally Prime'),
    periodStart: text('period_start').notNull().default(''),
    periodEnd: text('period_end').notNull().default(''),
    openingBalance: numeric('opening_balance', { precision: 18, scale: 2 }).notNull().default('0.00'),
    closingBalance: numeric('closing_balance', { precision: 18, scale: 2 }).notNull().default('0.00'),
    totalDebit: numeric('total_debit', { precision: 18, scale: 2 }).notNull().default('0.00'),
    totalCredit: numeric('total_credit', { precision: 18, scale: 2 }).notNull().default('0.00'),
    rowCount: integer('row_count').notNull().default(0),
    columnMappingJson: jsonb('column_mapping_json').notNull().default({}),
    createdByUserId: integer('created_by_user_id')
      .notNull()
      .references(() => users.id),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('imported_datasets_org_idx').on(table.organizationId, table.companyId)]
);

// 11. Ledger Transactions (IMMUTABLE internal accounting records)
export const ledgerTransactions = pgTable(
  'ledger_transactions',
  {
    id: serial('id').primaryKey(),
    organizationId: integer('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    companyId: integer('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),
    datasetId: integer('dataset_id')
      .notNull()
      .references(() => importedDatasets.id, { onDelete: 'cascade' }),
    rowIndex: integer('row_index').notNull(),
    txnDate: text('txn_date').notNull(), // Normalized ISO YYYY-MM-DD
    originalDateRaw: text('original_date_raw').notNull().default(''),
    txnType: text('txn_type').notNull().default(''),
    voucherNo: text('voucher_no').notNull().default(''),
    invoiceNo: text('invoice_no').notNull().default(''),
    referenceNo: text('reference_no').notNull().default(''),
    particulars: text('particulars').notNull().default(''),
    narration: text('narration').notNull().default(''),
    debit: numeric('debit', { precision: 18, scale: 2 }).notNull().default('0.00'),
    credit: numeric('credit', { precision: 18, scale: 2 }).notNull().default('0.00'),
    runningBalance: numeric('running_balance', { precision: 18, scale: 2 }),
    extraFieldsJson: jsonb('extra_fields_json').notNull().default({}),
    fingerprint: text('fingerprint').notNull().default(''),
    isDuplicateFlag: boolean('is_duplicate_flag').notNull().default(false),
    isReversalFlag: boolean('is_reversal_flag').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('ledger_txns_org_dataset_idx').on(table.organizationId, table.datasetId),
    index('ledger_txns_date_idx').on(table.txnDate),
  ]
);

// 12. External Statement Transactions (IMMUTABLE counterparty / bank / branch records)
export const externalStatementTransactions = pgTable(
  'external_statement_transactions',
  {
    id: serial('id').primaryKey(),
    organizationId: integer('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    companyId: integer('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),
    datasetId: integer('dataset_id')
      .notNull()
      .references(() => importedDatasets.id, { onDelete: 'cascade' }),
    rowIndex: integer('row_index').notNull(),
    txnDate: text('txn_date').notNull(), // Normalized ISO YYYY-MM-DD
    originalDateRaw: text('original_date_raw').notNull().default(''),
    txnType: text('txn_type').notNull().default(''),
    voucherNo: text('voucher_no').notNull().default(''),
    invoiceNo: text('invoice_no').notNull().default(''),
    referenceNo: text('reference_no').notNull().default(''),
    particulars: text('particulars').notNull().default(''),
    narration: text('narration').notNull().default(''),
    debit: numeric('debit', { precision: 18, scale: 2 }).notNull().default('0.00'),
    credit: numeric('credit', { precision: 18, scale: 2 }).notNull().default('0.00'),
    runningBalance: numeric('running_balance', { precision: 18, scale: 2 }),
    extraFieldsJson: jsonb('extra_fields_json').notNull().default({}),
    fingerprint: text('fingerprint').notNull().default(''),
    isDuplicateFlag: boolean('is_duplicate_flag').notNull().default(false),
    isReversalFlag: boolean('is_reversal_flag').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('ext_txns_org_dataset_idx').on(table.organizationId, table.datasetId),
    index('ext_txns_date_idx').on(table.txnDate),
  ]
);

// 13. Reconciliation Rules
export const reconciliationRules = pgTable(
  'reconciliation_rules',
  {
    id: serial('id').primaryKey(),
    organizationId: integer('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    scope: text('scope').notNull().default('ALL'), // ALL | VENDOR | CUSTOMER | BANK | BRANCH
    dateToleranceDays: integer('date_tolerance_days').notNull().default(3),
    amountTolerance: numeric('amount_tolerance', { precision: 18, scale: 2 }).notNull().default('1.00'),
    allowPartialPayments: boolean('allow_partial_payments').notNull().default(true),
    allowConsolidatedPayments: boolean('allow_consolidated_payments').notNull().default(true),
    allowSplitTransactions: boolean('allow_split_transactions').notNull().default(true),
    useNarrationSimilarity: boolean('use_narration_similarity').notNull().default(true),
    minNarrationScore: numeric('min_narration_score', { precision: 5, scale: 2 }).notNull().default('0.55'),
    invertCounterpartySides: boolean('invert_counterparty_sides').notNull().default(true),
    isDefault: boolean('is_default').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('recon_rules_org_idx').on(table.organizationId)]
);

// 14. Reconciliation Jobs
export const reconciliationJobs = pgTable(
  'reconciliation_jobs',
  {
    id: serial('id').primaryKey(),
    organizationId: integer('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    companyId: integer('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),
    referenceCode: text('reference_code').notNull(),
    name: text('name').notNull(),
    reconciliationType: text('reconciliation_type').notNull(), // VENDOR | CUSTOMER | BANK | BRANCH
    vendorId: integer('vendor_id').references(() => vendors.id, { onDelete: 'set null' }),
    customerId: integer('customer_id').references(() => customers.id, { onDelete: 'set null' }),
    bankAccountId: integer('bank_account_id').references(() => bankAccounts.id, { onDelete: 'set null' }),
    branchId: integer('branch_id').references(() => branches.id, { onDelete: 'set null' }),
    counterpartyBranchId: integer('counterparty_branch_id').references(() => branches.id, { onDelete: 'set null' }),
    internalDatasetId: integer('internal_dataset_id')
      .notNull()
      .references(() => importedDatasets.id),
    externalDatasetId: integer('external_dataset_id')
      .notNull()
      .references(() => importedDatasets.id),
    ruleId: integer('rule_id').references(() => reconciliationRules.id, { onDelete: 'set null' }),
    financialYear: text('financial_year').notNull().default('2025-26'),
    periodStart: text('period_start').notNull().default(''),
    periodEnd: text('period_end').notNull().default(''),
    status: text('status').notNull().default('IN_REVIEW'), // RUNNING | IN_REVIEW | COMPLETED
    internalOpeningBalance: numeric('internal_opening_balance', { precision: 18, scale: 2 }).notNull().default('0.00'),
    externalOpeningBalance: numeric('external_opening_balance', { precision: 18, scale: 2 }).notNull().default('0.00'),
    internalClosingBalance: numeric('internal_closing_balance', { precision: 18, scale: 2 }).notNull().default('0.00'),
    externalClosingBalance: numeric('external_closing_balance', { precision: 18, scale: 2 }).notNull().default('0.00'),
    totalInternalDebit: numeric('total_internal_debit', { precision: 18, scale: 2 }).notNull().default('0.00'),
    totalInternalCredit: numeric('total_internal_credit', { precision: 18, scale: 2 }).notNull().default('0.00'),
    totalExternalDebit: numeric('total_external_debit', { precision: 18, scale: 2 }).notNull().default('0.00'),
    totalExternalCredit: numeric('total_external_credit', { precision: 18, scale: 2 }).notNull().default('0.00'),
    matchedCount: integer('matched_count').notNull().default(0),
    proposedCount: integer('proposed_count').notNull().default(0),
    unmatchedInternalCount: integer('unmatched_internal_count').notNull().default(0),
    unmatchedExternalCount: integer('unmatched_external_count').notNull().default(0),
    matchedAmount: numeric('matched_amount', { precision: 18, scale: 2 }).notNull().default('0.00'),
    unmatchedAmount: numeric('unmatched_amount', { precision: 18, scale: 2 }).notNull().default('0.00'),
    discrepancyAmount: numeric('discrepancy_amount', { precision: 18, scale: 2 }).notNull().default('0.00'),
    accuracyPercent: numeric('accuracy_percent', { precision: 6, scale: 2 }).notNull().default('0.00'),
    brsSummaryJson: jsonb('brs_summary_json'),
    aiSummaryText: text('ai_summary_text'),
    createdByUserId: integer('created_by_user_id')
      .notNull()
      .references(() => users.id),
    completedAt: timestamp('completed_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('recon_jobs_org_company_idx').on(table.organizationId, table.companyId),
    uniqueIndex('recon_jobs_org_ref_idx').on(table.organizationId, table.referenceCode),
  ]
);

// 15. Match Groups (1:1, 1:N consolidated, N:1 split, partial)
export const matchGroups = pgTable(
  'match_groups',
  {
    id: serial('id').primaryKey(),
    organizationId: integer('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    jobId: integer('job_id')
      .notNull()
      .references(() => reconciliationJobs.id, { onDelete: 'cascade' }),
    matchType: text('match_type').notNull().default('ONE_TO_ONE'), // ONE_TO_ONE | ONE_TO_MANY | MANY_TO_ONE | PARTIAL | MANUAL
    status: text('status').notNull().default('CONFIRMED'), // CONFIRMED | PROPOSED | REJECTED
    ruleTier: text('rule_tier').notNull(),
    confidenceScore: numeric('confidence_score', { precision: 5, scale: 2 }).notNull(),
    matchBasis: text('match_basis').notNull(),
    internalTotal: numeric('internal_total', { precision: 18, scale: 2 }).notNull().default('0.00'),
    externalTotal: numeric('external_total', { precision: 18, scale: 2 }).notNull().default('0.00'),
    differenceAmount: numeric('difference_amount', { precision: 18, scale: 2 }).notNull().default('0.00'),
    reviewedByUserId: integer('reviewed_by_user_id').references(() => users.id, { onDelete: 'set null' }),
    reviewedAt: timestamp('reviewed_at', { withTimezone: true }),
    reviewNote: text('review_note'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('match_groups_org_job_idx').on(table.organizationId, table.jobId)]
);

// 16. Match Records (links source transactions to match groups)
export const matchRecords = pgTable(
  'match_records',
  {
    id: serial('id').primaryKey(),
    organizationId: integer('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    jobId: integer('job_id')
      .notNull()
      .references(() => reconciliationJobs.id, { onDelete: 'cascade' }),
    matchGroupId: integer('match_group_id')
      .notNull()
      .references(() => matchGroups.id, { onDelete: 'cascade' }),
    side: text('side').notNull(), // INTERNAL | EXTERNAL
    ledgerTransactionId: integer('ledger_transaction_id').references(() => ledgerTransactions.id, { onDelete: 'cascade' }),
    externalTransactionId: integer('external_transaction_id').references(() => externalStatementTransactions.id, { onDelete: 'cascade' }),
    allocatedAmount: numeric('allocated_amount', { precision: 18, scale: 2 }).notNull().default('0.00'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('match_records_group_idx').on(table.matchGroupId)]
);

// 17. Discrepancies
export const discrepancies = pgTable(
  'discrepancies',
  {
    id: serial('id').primaryKey(),
    organizationId: integer('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    companyId: integer('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),
    jobId: integer('job_id')
      .notNull()
      .references(() => reconciliationJobs.id, { onDelete: 'cascade' }),
    category: text('category').notNull(),
    // MISSING_IN_INTERNAL_BOOKS | MISSING_IN_EXTERNAL_STATEMENT | AMOUNT_MISMATCH | DATE_MISMATCH |
    // DUPLICATE_TRANSACTION | REFERENCE_MISMATCH | POSSIBLE_PARTIAL_PAYMENT |
    // POSSIBLE_CONSOLIDATED_PAYMENT | OPENING_BALANCE_MISMATCH | UNCLASSIFIED_DISCREPANCY
    ledgerTransactionId: integer('ledger_transaction_id').references(() => ledgerTransactions.id, { onDelete: 'set null' }),
    externalTransactionId: integer('external_transaction_id').references(() => externalStatementTransactions.id, { onDelete: 'set null' }),
    txnDate: text('txn_date').notNull().default(''),
    referenceNo: text('reference_no').notNull().default(''),
    particulars: text('particulars').notNull().default(''),
    internalAmount: numeric('internal_amount', { precision: 18, scale: 2 }).notNull().default('0.00'),
    externalAmount: numeric('external_amount', { precision: 18, scale: 2 }).notNull().default('0.00'),
    differenceAmount: numeric('difference_amount', { precision: 18, scale: 2 }).notNull().default('0.00'),
    suggestedAction: text('suggested_action').notNull().default(''),
    resolutionStatus: text('resolution_status').notNull().default('OPEN'), // OPEN | IN_PROGRESS | RESOLVED | REOPENED
    assignedToUserId: integer('assigned_to_user_id').references(() => users.id, { onDelete: 'set null' }),
    followUpDate: text('follow_up_date'),
    aiExplanation: text('ai_explanation'),
    emailDraft: text('email_draft'),
    resolvedByUserId: integer('resolved_by_user_id').references(() => users.id, { onDelete: 'set null' }),
    resolvedAt: timestamp('resolved_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('discrepancies_org_job_idx').on(table.organizationId, table.jobId),
    index('discrepancies_status_idx').on(table.organizationId, table.resolutionStatus),
  ]
);

// 18. Discrepancy Comments
export const discrepancyComments = pgTable(
  'discrepancy_comments',
  {
    id: serial('id').primaryKey(),
    organizationId: integer('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    discrepancyId: integer('discrepancy_id')
      .notNull()
      .references(() => discrepancies.id, { onDelete: 'cascade' }),
    authorUserId: integer('author_user_id')
      .notNull()
      .references(() => users.id),
    body: text('body').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('discrepancy_comments_disc_idx').on(table.discrepancyId)]
);

// 19. Supporting Attachments
export const attachments = pgTable(
  'attachments',
  {
    id: serial('id').primaryKey(),
    organizationId: integer('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    discrepancyId: integer('discrepancy_id')
      .notNull()
      .references(() => discrepancies.id, { onDelete: 'cascade' }),
    uploadedByUserId: integer('uploaded_by_user_id')
      .notNull()
      .references(() => users.id),
    fileName: text('file_name').notNull(),
    mimeType: text('mime_type').notNull(),
    fileSizeBytes: integer('file_size_bytes').notNull(),
    contentBase64: text('content_base64').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('attachments_disc_idx').on(table.discrepancyId)]
);

// 20. Immutable Audit Logs
export const auditLogs = pgTable(
  'audit_logs',
  {
    id: serial('id').primaryKey(),
    organizationId: integer('organization_id').references(() => organizations.id, { onDelete: 'cascade' }),
    actorUserId: integer('actor_user_id').references(() => users.id, { onDelete: 'set null' }),
    actorEmail: text('actor_email').notNull().default('system'),
    action: text('action').notNull(),
    entityType: text('entity_type').notNull(),
    entityId: text('entity_id').notNull().default(''),
    summary: text('summary').notNull(),
    metadataJson: jsonb('metadata_json').notNull().default({}),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('audit_logs_org_idx').on(table.organizationId, table.createdAt)]
);

// 21. In-App Notifications
export const notifications = pgTable(
  'notifications',
  {
    id: serial('id').primaryKey(),
    organizationId: integer('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    type: text('type').notNull(), // RECON_COMPLETED | DISCREPANCY_ASSIGNED | FOLLOW_UP_REMINDER | BILLING_ALERT
    title: text('title').notNull(),
    message: text('message').notNull(),
    linkPath: text('link_path').notNull().default('dashboard'),
    isRead: boolean('is_read').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('notifications_user_idx').on(table.organizationId, table.userId, table.isRead)]
);

// 22. Subscription Plans (Configurable by Super Admin)
export const subscriptionPlans = pgTable('subscription_plans', {
  id: serial('id').primaryKey(),
  code: text('code').notNull().unique(), // STARTER | PROFESSIONAL | BUSINESS
  name: text('name').notNull(),
  audienceTagline: text('audience_tagline').notNull(),
  monthlyPriceInr: numeric('monthly_price_inr', { precision: 18, scale: 2 }).notNull(),
  annualPriceInr: numeric('annual_price_inr', { precision: 18, scale: 2 }).notNull(),
  maxCompanies: integer('max_companies').notNull().default(2),
  maxUsers: integer('max_users').notNull().default(5),
  maxReconciliationsPerMonth: integer('max_reconciliations_per_month').notNull().default(25),
  featuresJson: jsonb('features_json').notNull().default([]),
  isActive: boolean('is_active').notNull().default(true),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

// 23. Subscriptions (1 active record per org)
export const subscriptions = pgTable(
  'subscriptions',
  {
    id: serial('id').primaryKey(),
    organizationId: integer('organization_id')
      .notNull()
      .unique()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    planCode: text('plan_code')
      .notNull()
      .references(() => subscriptionPlans.code),
    billingCycle: text('billing_cycle').notNull().default('MONTHLY'), // MONTHLY | ANNUAL
    status: text('status').notNull().default('TRIALING'), // TRIALING | ACTIVE | PAST_DUE | CANCELLED
    trialEndsAt: timestamp('trial_ends_at', { withTimezone: true }),
    currentPeriodStart: timestamp('current_period_start', { withTimezone: true }).notNull().defaultNow(),
    currentPeriodEnd: timestamp('current_period_end', { withTimezone: true }).notNull(),
    razorpaySubscriptionId: text('razorpay_subscription_id'),
    cancelAtPeriodEnd: boolean('cancel_at_period_end').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('subscriptions_status_idx').on(table.status)]
);

// 24. Payments & Invoices
export const payments = pgTable(
  'payments',
  {
    id: serial('id').primaryKey(),
    organizationId: integer('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    subscriptionId: integer('subscription_id')
      .notNull()
      .references(() => subscriptions.id, { onDelete: 'cascade' }),
    invoiceNumber: text('invoice_number').notNull().unique(),
    planCode: text('plan_code').notNull(),
    billingCycle: text('billing_cycle').notNull().default('MONTHLY'),
    amountInr: numeric('amount_inr', { precision: 18, scale: 2 }).notNull(),
    currency: text('currency').notNull().default('INR'),
    status: text('status').notNull().default('CREATED'), // CREATED | PAID | FAILED | REFUNDED
    razorpayOrderId: text('razorpay_order_id'),
    razorpayPaymentId: text('razorpay_payment_id'),
    razorpaySignatureVerified: boolean('razorpay_signature_verified').notNull().default(false),
    webhookEventId: text('webhook_event_id'),
    paidAt: timestamp('paid_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('payments_org_idx').on(table.organizationId)]
);

// 25. Public Demo / Contact Requests
export const demoRequests = pgTable('demo_requests', {
  id: serial('id').primaryKey(),
  fullName: text('full_name').notNull(),
  workEmail: text('work_email').notNull(),
  companyName: text('company_name').notNull(),
  phone: text('phone').notNull().default(''),
  monthlyVolume: text('monthly_volume').notNull().default(''),
  notes: text('notes').notNull().default(''),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});
