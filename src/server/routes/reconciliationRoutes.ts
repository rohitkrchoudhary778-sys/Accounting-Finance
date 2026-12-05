import { Router } from 'express';
import multer from 'multer';
import { and, desc, eq, inArray } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../../db/index.ts';
import {
  attachments,
  auditLogs,
  companies,
  discrepancies,
  discrepancyComments,
  externalStatementTransactions,
  importedDatasets,
  ledgerTransactions,
  matchGroups,
  matchRecords,
  organizations,
  reconciliationJobs,
  reconciliationRules,
  uploadedFiles,
  users,
  vendors,
  customers,
  bankAccounts,
  branches,
} from '../../db/schema.ts';
import {
  AuthRequest,
  createNotification,
  requireAuth,
  requireOrgRole,
  writeAuditLog,
} from '../middleware/auth.ts';
import {
  autoSuggestMapping,
  ColumnMapping,
  extractFileToRawRows,
  validateAndNormalizeRows,
} from '../accounting/fileParser.ts';
import { runReconciliationEngine, BrsSummary } from '../accounting/reconciliationEngine.ts';
import {
  absPaisa,
  computeAccuracyPercent,
  paisaToNumericString,
  parseToPaisa,
  sumPaisa,
} from '../accounting/money.ts';
import {
  generateExcelReport,
  generatePdfReport,
  ReportPayload,
  ReportType,
} from '../accounting/reportExporter.ts';
import {
  buildSampleDatasetFile,
  SAMPLE_DATASET_CATALOG,
  SampleDatasetKey,
} from '../accounting/sampleDatasets.ts';
import {
  explainDiscrepancyWithAI,
  extractStatementFromDocumentWithAI,
  generateFollowUpEmailDraftWithAI,
  summarizeReconciliationWithAI,
} from '../services/aiService.ts';

const router = Router();

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 15 * 1024 * 1024 }, // 15 MB limit
});

// Public / Authenticated Sample Dataset Catalog & Downloads
router.get('/samples/catalog', (_req, res) => {
  res.json({ samples: SAMPLE_DATASET_CATALOG });
});

router.get('/samples/download/:key', async (req, res) => {
  try {
    const key = req.params.key as SampleDatasetKey;
    const exists = SAMPLE_DATASET_CATALOG.some((s) => s.key === key);
    if (!exists) return res.status(404).json({ error: 'Sample dataset not found' });

    const { buffer, mimeType, fileName } = await buildSampleDatasetFile(key);
    res.setHeader('Content-Type', mimeType);
    res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
    res.send(buffer);
  } catch (error) {
    console.error('Sample download error:', error);
    res.status(500).json({ error: 'Failed to generate sample dataset' });
  }
});

// STEP 1-4 OF IMPORT: Upload, detect file type, extract raw rows (+ optional Gemini OCR)
router.post(
  '/organizations/:orgId/imports/extract',
  requireAuth,
  requireOrgRole('ACCOUNTANT'),
  upload.single('file'),
  async (req: AuthRequest, res) => {
    try {
      const file = req.file;
      if (!file) {
        return res.status(400).json({ error: 'No file uploaded. Attach an XLSX, CSV, PDF, or scanned statement image.' });
      }
      const orgId = req.orgContext!.organizationId;
      const useOcr = req.body.useOcr === 'true';

      const extracted = await extractFileToRawRows(file.buffer, file.originalname, file.mimetype);

      if (extracted.requiresOcr && useOcr) {
        const [org] = await db.select().from(organizations).where(eq(organizations.id, orgId)).limit(1);
        if (!org?.aiEnabled) {
          return res.status(400).json({
            error: 'AI OCR extraction is disabled for this organization. Enable AI features in Organization Settings or upload XLSX/CSV.',
          });
        }
        const aiExtracted = await extractStatementFromDocumentWithAI({
          base64Data: file.buffer.toString('base64'),
          mimeType: file.mimetype || 'application/pdf',
          fileName: file.originalname,
        });
        return res.json({
          fileName: file.originalname,
          mimeType: file.mimetype,
          fileSizeBytes: file.size,
          fileType: 'SCANNED_PDF',
          sha256Hash: extracted.sha256Hash,
          headers: aiExtracted.headers,
          rows: aiExtracted.rows,
          suggestedMapping: autoSuggestMapping(aiExtracted.headers),
          warnings: aiExtracted.rows.length
            ? ['Extracted via AI OCR. Please review every row carefully before confirming import.']
            : ['AI OCR did not detect tabular transactions in this document.'],
          requiresOcr: false,
        });
      }

      res.json({
        fileName: file.originalname,
        mimeType: file.mimetype,
        fileSizeBytes: file.size,
        ...extracted,
      });
    } catch (error) {
      console.error('File extraction error:', error);
      res.status(400).json({
        error: error instanceof Error ? error.message : 'Failed to parse uploaded file',
      });
    }
  }
);

// STEP 5-7 OF IMPORT: Validate mapping & generate normalized preview + error report
router.post(
  '/organizations/:orgId/imports/validate',
  requireAuth,
  requireOrgRole('ACCOUNTANT'),
  async (req: AuthRequest, res) => {
    try {
      const schema = z.object({
        headers: z.array(z.string()),
        rows: z.array(z.record(z.string(), z.string())),
        mapping: z.record(z.string(), z.string().optional()),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: 'Invalid validation payload' });
      }

      const result = validateAndNormalizeRows(
        parsed.data.headers,
        parsed.data.rows,
        parsed.data.mapping as ColumnMapping
      );

      // Convert bigint fields to strings for JSON transport
      res.json({
        validRows: result.validRows.map(({ debitPaisa: _d, creditPaisa: _c, ...rest }) => rest),
        errors: result.errors,
        totalRows: result.totalRows,
        validCount: result.validRows.length,
        errorCount: result.errors.length,
        totalDebit: result.totalDebit,
        totalCredit: result.totalCredit,
        periodStart: result.periodStart,
        periodEnd: result.periodEnd,
        unmappedColumnsPreserved: result.unmappedColumnsPreserved,
      });
    } catch (error) {
      res.status(400).json({
        error: error instanceof Error ? error.message : 'Validation failed',
      });
    }
  }
);

// STEP 8-9 OF IMPORT: Confirm & Store Immutable Dataset + Source Transactions
router.post(
  '/organizations/:orgId/imports/confirm',
  requireAuth,
  requireOrgRole('ACCOUNTANT'),
  async (req: AuthRequest, res) => {
    try {
      const schema = z.object({
        companyId: z.number().int().positive(),
        name: z.string().min(2).max(160),
        datasetKind: z.enum(['INTERNAL_LEDGER', 'EXTERNAL_STATEMENT']),
        reconciliationScope: z.enum(['VENDOR', 'CUSTOMER', 'BANK', 'BRANCH']).default('VENDOR'),
        vendorId: z.number().int().positive().nullable().optional(),
        customerId: z.number().int().positive().nullable().optional(),
        bankAccountId: z.number().int().positive().nullable().optional(),
        branchId: z.number().int().positive().nullable().optional(),
        sourceSystem: z.string().max(80).default('Excel / Tally Prime'),
        openingBalance: z.string().default('0.00'),
        fileName: z.string().min(1).max(255),
        fileType: z.string().min(2).max(20),
        mimeType: z.string().default('application/octet-stream'),
        fileSizeBytes: z.number().int().nonnegative().default(0),
        sha256Hash: z.string().min(8).max(128),
        headers: z.array(z.string()),
        rows: z.array(z.record(z.string(), z.string())),
        mapping: z.record(z.string(), z.string().optional()),
      });

      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: 'Invalid import confirmation payload', details: parsed.error.flatten() });
      }

      const orgId = req.orgContext!.organizationId;
      const d = parsed.data;

      // Verify company belongs to org
      const [comp] = await db
        .select()
        .from(companies)
        .where(and(eq(companies.id, d.companyId), eq(companies.organizationId, orgId)))
        .limit(1);
      if (!comp) return res.status(404).json({ error: 'Selected company not found in organization' });

      const validated = validateAndNormalizeRows(d.headers, d.rows, d.mapping as ColumnMapping);
      if (validated.validRows.length === 0) {
        return res.status(400).json({ error: 'No valid transaction rows to import. Review the import error report.' });
      }

      const openPaisa = parseToPaisa(d.openingBalance);
      const totalDrPaisa = parseToPaisa(validated.totalDebit);
      const totalCrPaisa = parseToPaisa(validated.totalCredit);
      const closingPaisa = openPaisa + totalDrPaisa - totalCrPaisa;

      const created = await db.transaction(async (tx) => {
        const [uFile] = await tx
          .insert(uploadedFiles)
          .values({
            organizationId: orgId,
            companyId: d.companyId,
            uploadedByUserId: req.authUser!.id,
            originalFileName: d.fileName,
            fileType: d.fileType,
            mimeType: d.mimeType,
            fileSizeBytes: d.fileSizeBytes,
            sha256Hash: d.sha256Hash,
            datasetKind: d.datasetKind,
            rowCount: validated.totalRows,
            validRowCount: validated.validRows.length,
            errorRowCount: validated.errors.length,
            rawHeadersJson: d.headers,
            errorReportJson: validated.errors,
          })
          .returning();

        const [dataset] = await tx
          .insert(importedDatasets)
          .values({
            organizationId: orgId,
            companyId: d.companyId,
            uploadedFileId: uFile.id,
            name: d.name,
            datasetKind: d.datasetKind,
            reconciliationScope: d.reconciliationScope,
            vendorId: d.vendorId ?? null,
            customerId: d.customerId ?? null,
            bankAccountId: d.bankAccountId ?? null,
            branchId: d.branchId ?? null,
            sourceSystem: d.sourceSystem,
            periodStart: validated.periodStart,
            periodEnd: validated.periodEnd,
            openingBalance: paisaToNumericString(openPaisa),
            closingBalance: paisaToNumericString(closingPaisa),
            totalDebit: validated.totalDebit,
            totalCredit: validated.totalCredit,
            rowCount: validated.validRows.length,
            columnMappingJson: d.mapping,
            createdByUserId: req.authUser!.id,
          })
          .returning();

        const rowPayloads = validated.validRows.map((r) => ({
          organizationId: orgId,
          companyId: d.companyId,
          datasetId: dataset.id,
          rowIndex: r.rowIndex,
          txnDate: r.txnDate,
          originalDateRaw: r.originalDateRaw,
          txnType: r.txnType,
          voucherNo: r.voucherNo,
          invoiceNo: r.invoiceNo,
          referenceNo: r.referenceNo,
          particulars: r.particulars,
          narration: r.narration,
          debit: r.debit,
          credit: r.credit,
          runningBalance: r.runningBalance,
          extraFieldsJson: r.extraFieldsJson,
          fingerprint: r.fingerprint,
          isDuplicateFlag: r.isDuplicateFlag,
          isReversalFlag: r.isReversalFlag,
        }));

        if (d.datasetKind === 'INTERNAL_LEDGER') {
          await tx.insert(ledgerTransactions).values(rowPayloads);
        } else {
          await tx.insert(externalStatementTransactions).values(rowPayloads);
        }

        return { dataset, uploadedFile: uFile };
      });

      await writeAuditLog({
        organizationId: orgId,
        actorUserId: req.authUser!.id,
        actorEmail: req.authUser!.email,
        action: 'DATASET_IMPORTED',
        entityType: 'imported_dataset',
        entityId: created.dataset.id,
        summary: `Imported ${validated.validRows.length} immutable ${d.datasetKind} rows from "${d.fileName}" (${validated.errors.length} skipped errors)`,
      });

      res.status(201).json(created);
    } catch (error) {
      console.error('Import confirmation failed:', error);
      res.status(500).json({ error: 'Failed to save imported dataset' });
    }
  }
);

// Inspect a saved dataset + its immutable rows
router.get('/organizations/:orgId/datasets/:datasetId', requireAuth, requireOrgRole('VIEWER'), async (req: AuthRequest, res) => {
  try {
    const orgId = req.orgContext!.organizationId;
    const datasetId = Number(req.params.datasetId);
    const [dataset] = await db
      .select()
      .from(importedDatasets)
      .where(and(eq(importedDatasets.id, datasetId), eq(importedDatasets.organizationId, orgId)))
      .limit(1);
    if (!dataset) return res.status(404).json({ error: 'Dataset not found' });

    const transactions =
      dataset.datasetKind === 'INTERNAL_LEDGER'
        ? await db
            .select()
            .from(ledgerTransactions)
            .where(and(eq(ledgerTransactions.datasetId, datasetId), eq(ledgerTransactions.organizationId, orgId)))
            .orderBy(ledgerTransactions.rowIndex)
        : await db
            .select()
            .from(externalStatementTransactions)
            .where(
              and(
                eq(externalStatementTransactions.datasetId, datasetId),
                eq(externalStatementTransactions.organizationId, orgId)
              )
            )
            .orderBy(externalStatementTransactions.rowIndex);

    res.json({ dataset, transactions });
  } catch (error) {
    console.error('Fetch dataset failed:', error);
    res.status(500).json({ error: 'Failed to fetch dataset details' });
  }
});

// List Reconciliation Jobs
router.get('/organizations/:orgId/reconciliations', requireAuth, requireOrgRole('VIEWER'), async (req: AuthRequest, res) => {
  try {
    const orgId = req.orgContext!.organizationId;
    const companyId = req.query.companyId ? Number(req.query.companyId) : undefined;
    const type = typeof req.query.type === 'string' && req.query.type !== 'ALL' ? req.query.type : undefined;
    const conds = [eq(reconciliationJobs.organizationId, orgId)];
    if (companyId) conds.push(eq(reconciliationJobs.companyId, companyId));
    if (type) conds.push(eq(reconciliationJobs.reconciliationType, type));

    const jobs = await db
      .select()
      .from(reconciliationJobs)
      .where(and(...conds))
      .orderBy(desc(reconciliationJobs.createdAt));

    res.json({ jobs });
  } catch (error) {
    console.error('List reconciliation jobs failed:', error);
    res.status(500).json({ error: 'Failed to load reconciliation jobs' });
  }
});

// Execute Deterministic Reconciliation Engine
router.post('/organizations/:orgId/reconciliations/run', requireAuth, requireOrgRole('ACCOUNTANT'), async (req: AuthRequest, res) => {
  try {
    const schema = z.object({
      companyId: z.number().int().positive(),
      name: z.string().min(2).max(160),
      reconciliationType: z.enum(['VENDOR', 'CUSTOMER', 'BANK', 'BRANCH']),
      vendorId: z.number().int().positive().nullable().optional(),
      customerId: z.number().int().positive().nullable().optional(),
      bankAccountId: z.number().int().positive().nullable().optional(),
      branchId: z.number().int().positive().nullable().optional(),
      counterpartyBranchId: z.number().int().positive().nullable().optional(),
      internalDatasetId: z.number().int().positive(),
      externalDatasetId: z.number().int().positive(),
      ruleId: z.number().int().positive().nullable().optional(),
      dateToleranceDays: z.number().int().min(0).max(60).optional(),
      amountTolerance: z.string().optional(),
      allowPartialPayments: z.boolean().optional(),
      allowConsolidatedPayments: z.boolean().optional(),
      allowSplitTransactions: z.boolean().optional(),
      useNarrationSimilarity: z.boolean().optional(),
      invertCounterpartySides: z.boolean().optional(),
      financialYear: z.string().default('2025-26'),
      periodStart: z.string().optional(),
      periodEnd: z.string().optional(),
    });

    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid reconciliation parameters', details: parsed.error.flatten() });
    }

    const orgId = req.orgContext!.organizationId;
    const d = parsed.data;

    const [[intDataset], [extDataset]] = await Promise.all([
      db
        .select()
        .from(importedDatasets)
        .where(and(eq(importedDatasets.id, d.internalDatasetId), eq(importedDatasets.organizationId, orgId)))
        .limit(1),
      db
        .select()
        .from(importedDatasets)
        .where(and(eq(importedDatasets.id, d.externalDatasetId), eq(importedDatasets.organizationId, orgId)))
        .limit(1),
    ]);

    if (!intDataset || !extDataset) {
      return res.status(404).json({ error: 'Internal ledger or external statement dataset not found in organization' });
    }

    let baseRule = null;
    if (d.ruleId) {
      const [r] = await db
        .select()
        .from(reconciliationRules)
        .where(and(eq(reconciliationRules.id, d.ruleId), eq(reconciliationRules.organizationId, orgId)))
        .limit(1);
      baseRule = r ?? null;
    }

    const effectiveRule = {
      dateToleranceDays: d.dateToleranceDays ?? baseRule?.dateToleranceDays ?? 3,
      amountTolerance: d.amountTolerance ?? baseRule?.amountTolerance ?? '1.00',
      allowPartialPayments: d.allowPartialPayments ?? baseRule?.allowPartialPayments ?? true,
      allowConsolidatedPayments: d.allowConsolidatedPayments ?? baseRule?.allowConsolidatedPayments ?? true,
      allowSplitTransactions: d.allowSplitTransactions ?? baseRule?.allowSplitTransactions ?? true,
      useNarrationSimilarity: d.useNarrationSimilarity ?? baseRule?.useNarrationSimilarity ?? true,
      minNarrationScore: Number(baseRule?.minNarrationScore ?? '0.55'),
      invertCounterpartySides: d.invertCounterpartySides ?? baseRule?.invertCounterpartySides ?? true,
    };

    const [intTxns, extTxns] = await Promise.all([
      db
        .select()
        .from(ledgerTransactions)
        .where(and(eq(ledgerTransactions.datasetId, intDataset.id), eq(ledgerTransactions.organizationId, orgId)))
        .orderBy(ledgerTransactions.rowIndex),
      db
        .select()
        .from(externalStatementTransactions)
        .where(
          and(
            eq(externalStatementTransactions.datasetId, extDataset.id),
            eq(externalStatementTransactions.organizationId, orgId)
          )
        )
        .orderBy(externalStatementTransactions.rowIndex),
    ]);

    const engineOut = runReconciliationEngine({
      reconciliationType: d.reconciliationType,
      internalOpeningBalance: intDataset.openingBalance,
      externalOpeningBalance: extDataset.openingBalance,
      internalTransactions: intTxns,
      externalTransactions: extTxns,
      rule: effectiveRule,
    });

    const refCode = `REC-${d.reconciliationType.slice(0, 3)}-${Date.now().toString(36).toUpperCase()}`;

    const createdJob = await db.transaction(async (tx) => {
      const [job] = await tx
        .insert(reconciliationJobs)
        .values({
          organizationId: orgId,
          companyId: d.companyId,
          referenceCode: refCode,
          name: d.name,
          reconciliationType: d.reconciliationType,
          vendorId: d.vendorId ?? intDataset.vendorId ?? extDataset.vendorId ?? null,
          customerId: d.customerId ?? intDataset.customerId ?? extDataset.customerId ?? null,
          bankAccountId: d.bankAccountId ?? intDataset.bankAccountId ?? extDataset.bankAccountId ?? null,
          branchId: d.branchId ?? intDataset.branchId ?? null,
          counterpartyBranchId: d.counterpartyBranchId ?? extDataset.branchId ?? null,
          internalDatasetId: intDataset.id,
          externalDatasetId: extDataset.id,
          ruleId: baseRule?.id ?? null,
          financialYear: d.financialYear,
          periodStart: d.periodStart || intDataset.periodStart || extDataset.periodStart,
          periodEnd: d.periodEnd || intDataset.periodEnd || extDataset.periodEnd,
          status: engineOut.proposedCount === 0 && engineOut.discrepancies.length === 0 ? 'COMPLETED' : 'IN_REVIEW',
          internalOpeningBalance: intDataset.openingBalance,
          externalOpeningBalance: extDataset.openingBalance,
          internalClosingBalance: engineOut.internalClosingBalance,
          externalClosingBalance: engineOut.externalClosingBalance,
          totalInternalDebit: engineOut.totalInternalDebit,
          totalInternalCredit: engineOut.totalInternalCredit,
          totalExternalDebit: engineOut.totalExternalDebit,
          totalExternalCredit: engineOut.totalExternalCredit,
          matchedCount: engineOut.matchedCount,
          proposedCount: engineOut.proposedCount,
          unmatchedInternalCount: engineOut.unmatchedInternalCount,
          unmatchedExternalCount: engineOut.unmatchedExternalCount,
          matchedAmount: engineOut.matchedAmount,
          unmatchedAmount: engineOut.unmatchedAmount,
          discrepancyAmount: engineOut.discrepancyAmount,
          accuracyPercent: engineOut.accuracyPercent,
          brsSummaryJson: engineOut.brsSummary,
          createdByUserId: req.authUser!.id,
          completedAt:
            engineOut.proposedCount === 0 && engineOut.discrepancies.length === 0 ? new Date() : null,
        })
        .returning();

      for (const mg of engineOut.matchGroups) {
        const [savedGroup] = await tx
          .insert(matchGroups)
          .values({
            organizationId: orgId,
            jobId: job.id,
            matchType: mg.matchType,
            status: mg.status,
            ruleTier: mg.ruleTier,
            confidenceScore: mg.confidenceScore,
            matchBasis: mg.matchBasis,
            internalTotal: mg.internalTotal,
            externalTotal: mg.externalTotal,
            differenceAmount: mg.differenceAmount,
          })
          .returning();

        const recordValues = [
          ...mg.internalIds.map((lid) => ({
            organizationId: orgId,
            jobId: job.id,
            matchGroupId: savedGroup.id,
            side: 'INTERNAL',
            ledgerTransactionId: lid,
            externalTransactionId: null,
            allocatedAmount: mg.internalTotal,
          })),
          ...mg.externalIds.map((eid) => ({
            organizationId: orgId,
            jobId: job.id,
            matchGroupId: savedGroup.id,
            side: 'EXTERNAL',
            ledgerTransactionId: null,
            externalTransactionId: eid,
            allocatedAmount: mg.externalTotal,
          })),
        ];

        if (recordValues.length > 0) {
          await tx.insert(matchRecords).values(recordValues);
        }
      }

      if (engineOut.discrepancies.length > 0) {
        await tx.insert(discrepancies).values(
          engineOut.discrepancies.map((disc) => ({
            organizationId: orgId,
            companyId: d.companyId,
            jobId: job.id,
            category: disc.category,
            ledgerTransactionId: disc.ledgerTransactionId,
            externalTransactionId: disc.externalTransactionId,
            txnDate: disc.txnDate,
            referenceNo: disc.referenceNo,
            particulars: disc.particulars,
            internalAmount: disc.internalAmount,
            externalAmount: disc.externalAmount,
            differenceAmount: disc.differenceAmount,
            suggestedAction: disc.suggestedAction,
            resolutionStatus: 'OPEN',
          }))
        );
      }

      return job;
    });

    await writeAuditLog({
      organizationId: orgId,
      actorUserId: req.authUser!.id,
      actorEmail: req.authUser!.email,
      action: 'RECONCILIATION_EXECUTED',
      entityType: 'reconciliation_job',
      entityId: createdJob.id,
      summary: `Executed ${d.reconciliationType} reconciliation "${createdJob.name}" (${createdJob.referenceCode}) — ${engineOut.matchedCount} confirmed, ${engineOut.proposedCount} proposed, ${engineOut.discrepancies.length} discrepancies`,
    });

    await createNotification({
      organizationId: orgId,
      userId: req.authUser!.id,
      type: 'RECON_COMPLETED',
      title: `Reconciliation Ready: ${createdJob.name}`,
      message: `${engineOut.matchedCount} matches confirmed, ${engineOut.proposedCount} proposed for review, and ${engineOut.discrepancies.length} discrepancies identified.`,
      linkPath: `reconciliation:${createdJob.id}`,
    });

    res.status(201).json({ job: createdJob });
  } catch (error) {
    console.error('Reconciliation run failed:', error);
    res.status(500).json({ error: 'Failed to execute reconciliation engine' });
  }
});

async function recalculateJobStats(orgId: number, jobId: number) {
  const [job] = await db
    .select()
    .from(reconciliationJobs)
    .where(and(eq(reconciliationJobs.id, jobId), eq(reconciliationJobs.organizationId, orgId)))
    .limit(1);
  if (!job) return null;

  const [groups, records, intTxns, extTxns, jobDiscrepancies] = await Promise.all([
    db.select().from(matchGroups).where(and(eq(matchGroups.jobId, jobId), eq(matchGroups.organizationId, orgId))),
    db.select().from(matchRecords).where(and(eq(matchRecords.jobId, jobId), eq(matchRecords.organizationId, orgId))),
    db.select().from(ledgerTransactions).where(eq(ledgerTransactions.datasetId, job.internalDatasetId)),
    db.select().from(externalStatementTransactions).where(eq(externalStatementTransactions.datasetId, job.externalDatasetId)),
    db.select().from(discrepancies).where(and(eq(discrepancies.jobId, jobId), eq(discrepancies.organizationId, orgId))),
  ]);

  const activeGroups = groups.filter((g) => g.status !== 'REJECTED');
  const confirmedGroups = groups.filter((g) => g.status === 'CONFIRMED');
  const proposedGroups = groups.filter((g) => g.status === 'PROPOSED');

  const activeGroupIds = new Set(activeGroups.map((g) => g.id));
  const confirmedGroupIds = new Set(confirmedGroups.map((g) => g.id));

  const matchedIntIds = new Set(
    records.filter((r) => activeGroupIds.has(r.matchGroupId) && r.ledgerTransactionId).map((r) => r.ledgerTransactionId!)
  );
  const matchedExtIds = new Set(
    records.filter((r) => activeGroupIds.has(r.matchGroupId) && r.externalTransactionId).map((r) => r.externalTransactionId!)
  );

  const confirmedIntCount = new Set(
    records.filter((r) => confirmedGroupIds.has(r.matchGroupId) && r.ledgerTransactionId).map((r) => r.ledgerTransactionId!)
  ).size;
  const confirmedExtCount = new Set(
    records.filter((r) => confirmedGroupIds.has(r.matchGroupId) && r.externalTransactionId).map((r) => r.externalTransactionId!)
  ).size;

  const unmatchedInt = intTxns.filter((t) => !matchedIntIds.has(t.id));
  const unmatchedExt = extTxns.filter((t) => !matchedExtIds.has(t.id));

  const matchedAmountPaisa = sumPaisa(confirmedGroups.map((g) => absPaisa(parseToPaisa(g.internalTotal))));
  const unmatchedAmountPaisa =
    sumPaisa(unmatchedInt.map((t) => absPaisa(parseToPaisa(t.debit) - parseToPaisa(t.credit)))) +
    sumPaisa(unmatchedExt.map((t) => absPaisa(parseToPaisa(t.debit) - parseToPaisa(t.credit))));
  const openDiscPaisa = sumPaisa(
    jobDiscrepancies
      .filter((d) => d.resolutionStatus !== 'RESOLVED')
      .map((d) => absPaisa(parseToPaisa(d.differenceAmount)))
  );

  const accuracyPercent = computeAccuracyPercent(
    confirmedIntCount + confirmedExtCount,
    intTxns.length + extTxns.length
  );

  const [updated] = await db
    .update(reconciliationJobs)
    .set({
      matchedCount: confirmedGroups.length,
      proposedCount: proposedGroups.length,
      unmatchedInternalCount: unmatchedInt.length,
      unmatchedExternalCount: unmatchedExt.length,
      matchedAmount: paisaToNumericString(matchedAmountPaisa),
      unmatchedAmount: paisaToNumericString(unmatchedAmountPaisa),
      discrepancyAmount: paisaToNumericString(openDiscPaisa),
      accuracyPercent,
      updatedAt: new Date(),
    })
    .where(eq(reconciliationJobs.id, jobId))
    .returning();

  return updated;
}

// Get Full Saved Reconciliation Workbench
router.get('/organizations/:orgId/reconciliations/:jobId', requireAuth, requireOrgRole('VIEWER'), async (req: AuthRequest, res) => {
  try {
    const orgId = req.orgContext!.organizationId;
    const jobId = Number(req.params.jobId);

    const [job] = await db
      .select()
      .from(reconciliationJobs)
      .where(and(eq(reconciliationJobs.id, jobId), eq(reconciliationJobs.organizationId, orgId)))
      .limit(1);
    if (!job) return res.status(404).json({ error: 'Reconciliation job not found' });

    const [groups, records, intTxns, extTxns, jobDiscrepancies, jobAuditLogs] = await Promise.all([
      db.select().from(matchGroups).where(and(eq(matchGroups.jobId, jobId), eq(matchGroups.organizationId, orgId))).orderBy(matchGroups.id),
      db.select().from(matchRecords).where(and(eq(matchRecords.jobId, jobId), eq(matchRecords.organizationId, orgId))),
      db.select().from(ledgerTransactions).where(eq(ledgerTransactions.datasetId, job.internalDatasetId)).orderBy(ledgerTransactions.rowIndex),
      db.select().from(externalStatementTransactions).where(eq(externalStatementTransactions.datasetId, job.externalDatasetId)).orderBy(externalStatementTransactions.rowIndex),
      db.select().from(discrepancies).where(and(eq(discrepancies.jobId, jobId), eq(discrepancies.organizationId, orgId))).orderBy(desc(discrepancies.createdAt)),
      db.select().from(auditLogs).where(and(eq(auditLogs.organizationId, orgId), eq(auditLogs.entityId, String(jobId)))).orderBy(desc(auditLogs.createdAt)).limit(50),
    ]);

    const intMap = new Map(intTxns.map((t) => [t.id, t]));
    const extMap = new Map(extTxns.map((t) => [t.id, t]));

    const activeGroupIds = new Set(groups.filter((g) => g.status !== 'REJECTED').map((g) => g.id));
    const matchedIntIds = new Set<number>();
    const matchedExtIds = new Set<number>();

    const enrichedGroups = groups.map((g) => {
      const recs = records.filter((r) => r.matchGroupId === g.id);
      const internals = recs
        .filter((r) => r.ledgerTransactionId)
        .map((r) => {
          if (activeGroupIds.has(g.id)) matchedIntIds.add(r.ledgerTransactionId!);
          return intMap.get(r.ledgerTransactionId!);
        })
        .filter(Boolean);
      const externals = recs
        .filter((r) => r.externalTransactionId)
        .map((r) => {
          if (activeGroupIds.has(g.id)) matchedExtIds.add(r.externalTransactionId!);
          return extMap.get(r.externalTransactionId!);
        })
        .filter(Boolean);
      return { ...g, internalTransactions: internals, externalTransactions: externals };
    });

    res.json({
      job,
      matchGroups: enrichedGroups,
      unmatchedInternal: intTxns.filter((t) => !matchedIntIds.has(t.id)),
      unmatchedExternal: extTxns.filter((t) => !matchedExtIds.has(t.id)),
      discrepancies: jobDiscrepancies,
      auditLogs: jobAuditLogs,
    });
  } catch (error) {
    console.error('Fetch reconciliation workbench failed:', error);
    res.status(500).json({ error: 'Failed to load reconciliation details' });
  }
});

// Manually Confirm or Reject a Proposed/Existing Match Group
router.post(
  '/organizations/:orgId/reconciliations/:jobId/matches/:groupId/decision',
  requireAuth,
  requireOrgRole('ACCOUNTANT'),
  async (req: AuthRequest, res) => {
    try {
      const schema = z.object({
        decision: z.enum(['CONFIRMED', 'REJECTED']),
        reviewNote: z.string().max(400).optional().default(''),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) return res.status(400).json({ error: 'Invalid match decision' });

      const orgId = req.orgContext!.organizationId;
      const jobId = Number(req.params.jobId);
      const groupId = Number(req.params.groupId);

      const [updatedGroup] = await db
        .update(matchGroups)
        .set({
          status: parsed.data.decision,
          reviewedByUserId: req.authUser!.id,
          reviewedAt: new Date(),
          reviewNote: parsed.data.reviewNote,
        })
        .where(
          and(
            eq(matchGroups.id, groupId),
            eq(matchGroups.jobId, jobId),
            eq(matchGroups.organizationId, orgId)
          )
        )
        .returning();

      if (!updatedGroup) return res.status(404).json({ error: 'Match group not found' });

      // If rejected, ensure unmatched items appear in discrepancy register for tracking
      if (parsed.data.decision === 'REJECTED') {
        const recs = await db.select().from(matchRecords).where(eq(matchRecords.matchGroupId, groupId));
        const [job] = await db.select().from(reconciliationJobs).where(eq(reconciliationJobs.id, jobId)).limit(1);
        if (job) {
          for (const rec of recs) {
            if (rec.ledgerTransactionId) {
              const [lt] = await db.select().from(ledgerTransactions).where(eq(ledgerTransactions.id, rec.ledgerTransactionId)).limit(1);
              if (lt) {
                const amt = paisaToNumericString(absPaisa(parseToPaisa(lt.debit) - parseToPaisa(lt.credit)));
                await db.insert(discrepancies).values({
                  organizationId: orgId,
                  companyId: job.companyId,
                  jobId,
                  category: 'UNCLASSIFIED_DISCREPANCY',
                  ledgerTransactionId: lt.id,
                  externalTransactionId: null,
                  txnDate: lt.txnDate,
                  referenceNo: lt.invoiceNo || lt.referenceNo || lt.voucherNo,
                  particulars: lt.particulars || lt.narration,
                  internalAmount: amt,
                  externalAmount: '0.00',
                  differenceAmount: amt,
                  suggestedAction: `Proposed match #${groupId} was rejected manually (${parsed.data.reviewNote || 'review required'}).`,
                  resolutionStatus: 'OPEN',
                });
              }
            }
          }
        }
      }

      const updatedJob = await recalculateJobStats(orgId, jobId);

      await writeAuditLog({
        organizationId: orgId,
        actorUserId: req.authUser!.id,
        actorEmail: req.authUser!.email,
        action: `MATCH_${parsed.data.decision}`,
        entityType: 'reconciliation_job',
        entityId: jobId,
        summary: `Manually marked match group #${groupId} as ${parsed.data.decision}${parsed.data.reviewNote ? ` — "${parsed.data.reviewNote}"` : ''}`,
      });

      res.json({ matchGroup: updatedGroup, job: updatedJob });
    } catch (error) {
      console.error('Match decision failed:', error);
      res.status(500).json({ error: 'Failed to record match decision' });
    }
  }
);

// Manually Link Unmatched Transactions into a Confirmed Match Group
router.post(
  '/organizations/:orgId/reconciliations/:jobId/matches/manual',
  requireAuth,
  requireOrgRole('ACCOUNTANT'),
  async (req: AuthRequest, res) => {
    try {
      const schema = z.object({
        internalIds: z.array(z.number().int().positive()).min(1),
        externalIds: z.array(z.number().int().positive()).min(1),
        reviewNote: z.string().max(400).optional().default('Manual accountant match'),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) return res.status(400).json({ error: 'Select at least one internal and one external transaction' });

      const orgId = req.orgContext!.organizationId;
      const jobId = Number(req.params.jobId);

      const [intRows, extRows] = await Promise.all([
        db
          .select()
          .from(ledgerTransactions)
          .where(and(inArray(ledgerTransactions.id, parsed.data.internalIds), eq(ledgerTransactions.organizationId, orgId))),
        db
          .select()
          .from(externalStatementTransactions)
          .where(
            and(
              inArray(externalStatementTransactions.id, parsed.data.externalIds),
              eq(externalStatementTransactions.organizationId, orgId)
            )
          ),
      ]);

      const intTotalPaisa = sumPaisa(intRows.map((r) => absPaisa(parseToPaisa(r.debit) - parseToPaisa(r.credit))));
      const extTotalPaisa = sumPaisa(extRows.map((r) => absPaisa(parseToPaisa(r.debit) - parseToPaisa(r.credit))));
      const diffPaisa = absPaisa(intTotalPaisa - extTotalPaisa);

      const matchType =
        intRows.length === 1 && extRows.length === 1
          ? 'ONE_TO_ONE'
          : intRows.length > 1 && extRows.length === 1
          ? 'MANY_TO_ONE'
          : 'ONE_TO_MANY';

      const savedGroup = await db.transaction(async (tx) => {
        const [g] = await tx
          .insert(matchGroups)
          .values({
            organizationId: orgId,
            jobId,
            matchType,
            status: 'CONFIRMED',
            ruleTier: 'MANUAL_LINK',
            confidenceScore: '100.00',
            matchBasis: parsed.data.reviewNote || 'Manually matched by accountant',
            internalTotal: paisaToNumericString(intTotalPaisa),
            externalTotal: paisaToNumericString(extTotalPaisa),
            differenceAmount: paisaToNumericString(diffPaisa),
            reviewedByUserId: req.authUser!.id,
            reviewedAt: new Date(),
            reviewNote: parsed.data.reviewNote,
          })
          .returning();

        await tx.insert(matchRecords).values([
          ...intRows.map((r) => ({
            organizationId: orgId,
            jobId,
            matchGroupId: g.id,
            side: 'INTERNAL',
            ledgerTransactionId: r.id,
            externalTransactionId: null,
            allocatedAmount: paisaToNumericString(absPaisa(parseToPaisa(r.debit) - parseToPaisa(r.credit))),
          })),
          ...extRows.map((r) => ({
            organizationId: orgId,
            jobId,
            matchGroupId: g.id,
            side: 'EXTERNAL',
            ledgerTransactionId: null,
            externalTransactionId: r.id,
            allocatedAmount: paisaToNumericString(absPaisa(parseToPaisa(r.debit) - parseToPaisa(r.credit))),
          })),
        ]);

        // Resolve linked discrepancies for these transactions
        if (parsed.data.internalIds.length) {
          await tx
            .update(discrepancies)
            .set({ resolutionStatus: 'RESOLVED', resolvedByUserId: req.authUser!.id, resolvedAt: new Date() })
            .where(
              and(
                eq(discrepancies.jobId, jobId),
                inArray(discrepancies.ledgerTransactionId, parsed.data.internalIds)
              )
            );
        }
        if (parsed.data.externalIds.length) {
          await tx
            .update(discrepancies)
            .set({ resolutionStatus: 'RESOLVED', resolvedByUserId: req.authUser!.id, resolvedAt: new Date() })
            .where(
              and(
                eq(discrepancies.jobId, jobId),
                inArray(discrepancies.externalTransactionId, parsed.data.externalIds)
              )
            );
        }

        return g;
      });

      const updatedJob = await recalculateJobStats(orgId, jobId);

      await writeAuditLog({
        organizationId: orgId,
        actorUserId: req.authUser!.id,
        actorEmail: req.authUser!.email,
        action: 'MANUAL_MATCH_CREATED',
        entityType: 'reconciliation_job',
        entityId: jobId,
        summary: `Manually linked ${intRows.length} internal & ${extRows.length} external transactions (Group #${savedGroup.id})`,
      });

      res.status(201).json({ matchGroup: savedGroup, job: updatedJob });
    } catch (error) {
      console.error('Manual match failed:', error);
      res.status(500).json({ error: 'Failed to create manual match' });
    }
  }
);

// Complete or Reopen Reconciliation Job
router.post('/organizations/:orgId/reconciliations/:jobId/status', requireAuth, requireOrgRole('FINANCE_MANAGER'), async (req: AuthRequest, res) => {
  try {
    const schema = z.object({ status: z.enum(['COMPLETED', 'IN_REVIEW']) });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Invalid status' });

    const orgId = req.orgContext!.organizationId;
    const jobId = Number(req.params.jobId);

    const [updated] = await db
      .update(reconciliationJobs)
      .set({
        status: parsed.data.status,
        completedAt: parsed.data.status === 'COMPLETED' ? new Date() : null,
        updatedAt: new Date(),
      })
      .where(and(eq(reconciliationJobs.id, jobId), eq(reconciliationJobs.organizationId, orgId)))
      .returning();

    if (!updated) return res.status(404).json({ error: 'Reconciliation job not found' });

    await writeAuditLog({
      organizationId: orgId,
      actorUserId: req.authUser!.id,
      actorEmail: req.authUser!.email,
      action: `JOB_${parsed.data.status}`,
      entityType: 'reconciliation_job',
      entityId: jobId,
      summary: `Changed reconciliation "${updated.name}" status to ${parsed.data.status}`,
    });

    res.json({ job: updated });
  } catch (error) {
    console.error('Update job status failed:', error);
    res.status(500).json({ error: 'Failed to update reconciliation status' });
  }
});

// Optional AI Summary for Reconciliation Job
router.post('/organizations/:orgId/reconciliations/:jobId/ai-summary', requireAuth, requireOrgRole('VIEWER'), async (req: AuthRequest, res) => {
  try {
    const orgId = req.orgContext!.organizationId;
    const jobId = Number(req.params.jobId);

    const [org] = await db.select().from(organizations).where(eq(organizations.id, orgId)).limit(1);
    if (!org?.aiEnabled) {
      return res.status(400).json({ error: 'AI features are disabled for this organization in Settings.' });
    }

    const [job] = await db
      .select()
      .from(reconciliationJobs)
      .where(and(eq(reconciliationJobs.id, jobId), eq(reconciliationJobs.organizationId, orgId)))
      .limit(1);
    if (!job) return res.status(404).json({ error: 'Reconciliation job not found' });

    const [comp] = await db.select().from(companies).where(eq(companies.id, job.companyId)).limit(1);
    const jobDiscs = await db.select().from(discrepancies).where(eq(discrepancies.jobId, jobId));

    const catMap = new Map<string, { count: number; total: bigint }>();
    for (const d of jobDiscs) {
      const cur = catMap.get(d.category) ?? { count: 0, total: 0n };
      cur.count++;
      cur.total += absPaisa(parseToPaisa(d.differenceAmount));
      catMap.set(d.category, cur);
    }

    const summary = await summarizeReconciliationWithAI({
      companyName: comp?.name ?? 'Company',
      reconciliationName: job.name,
      reconciliationType: job.reconciliationType,
      period: `${job.periodStart} to ${job.periodEnd}`,
      accuracyPercent: job.accuracyPercent,
      matchedCount: job.matchedCount,
      proposedCount: job.proposedCount,
      unmatchedInternalCount: job.unmatchedInternalCount,
      unmatchedExternalCount: job.unmatchedExternalCount,
      matchedAmount: job.matchedAmount,
      discrepancyAmount: job.discrepancyAmount,
      topCategories: Array.from(catMap.entries()).map(([category, v]) => ({
        category,
        count: v.count,
        totalDiff: paisaToNumericString(v.total),
      })),
    });

    await db.update(reconciliationJobs).set({ aiSummaryText: summary }).where(eq(reconciliationJobs.id, jobId));
    res.json({ aiSummaryText: summary });
  } catch (error) {
    console.error('AI summary failed:', error);
    res.status(502).json({ error: error instanceof Error ? error.message : 'AI summary generation failed' });
  }
});

// Discrepancy Management Endpoints
router.get('/organizations/:orgId/discrepancies', requireAuth, requireOrgRole('VIEWER'), async (req: AuthRequest, res) => {
  try {
    const orgId = req.orgContext!.organizationId;
    const status = typeof req.query.status === 'string' && req.query.status !== 'ALL' ? req.query.status : undefined;
    const category = typeof req.query.category === 'string' && req.query.category !== 'ALL' ? req.query.category : undefined;
    const jobId = req.query.jobId ? Number(req.query.jobId) : undefined;

    const conds = [eq(discrepancies.organizationId, orgId)];
    if (status) conds.push(eq(discrepancies.resolutionStatus, status));
    if (category) conds.push(eq(discrepancies.category, category));
    if (jobId) conds.push(eq(discrepancies.jobId, jobId));

    const rows = await db
      .select({
        discrepancy: discrepancies,
        jobName: reconciliationJobs.name,
        jobRef: reconciliationJobs.referenceCode,
        jobType: reconciliationJobs.reconciliationType,
        assigneeEmail: users.email,
        assigneeName: users.fullName,
      })
      .from(discrepancies)
      .innerJoin(reconciliationJobs, eq(discrepancies.jobId, reconciliationJobs.id))
      .leftJoin(users, eq(discrepancies.assignedToUserId, users.id))
      .where(and(...conds))
      .orderBy(desc(discrepancies.createdAt))
      .limit(250);

    res.json({
      discrepancies: rows.map((r) => ({
        ...r.discrepancy,
        jobName: r.jobName,
        jobRef: r.jobRef,
        jobType: r.jobType,
        assigneeEmail: r.assigneeEmail,
        assigneeName: r.assigneeName,
      })),
    });
  } catch (error) {
    console.error('List discrepancies failed:', error);
    res.status(500).json({ error: 'Failed to fetch discrepancies' });
  }
});

router.get('/organizations/:orgId/discrepancies/:id', requireAuth, requireOrgRole('VIEWER'), async (req: AuthRequest, res) => {
  try {
    const orgId = req.orgContext!.organizationId;
    const id = Number(req.params.id);
    const [disc] = await db
      .select()
      .from(discrepancies)
      .where(and(eq(discrepancies.id, id), eq(discrepancies.organizationId, orgId)))
      .limit(1);
    if (!disc) return res.status(404).json({ error: 'Discrepancy not found' });

    const [comments, files] = await Promise.all([
      db
        .select({
          id: discrepancyComments.id,
          body: discrepancyComments.body,
          createdAt: discrepancyComments.createdAt,
          authorEmail: users.email,
          authorName: users.fullName,
        })
        .from(discrepancyComments)
        .innerJoin(users, eq(discrepancyComments.authorUserId, users.id))
        .where(eq(discrepancyComments.discrepancyId, id))
        .orderBy(discrepancyComments.createdAt),
      db
        .select({
          id: attachments.id,
          fileName: attachments.fileName,
          mimeType: attachments.mimeType,
          fileSizeBytes: attachments.fileSizeBytes,
          createdAt: attachments.createdAt,
        })
        .from(attachments)
        .where(eq(attachments.discrepancyId, id))
        .orderBy(desc(attachments.createdAt)),
    ]);

    res.json({ discrepancy: disc, comments, attachments: files });
  } catch (error) {
    console.error('Fetch discrepancy details failed:', error);
    res.status(500).json({ error: 'Failed to load discrepancy details' });
  }
});

router.patch('/organizations/:orgId/discrepancies/:id', requireAuth, requireOrgRole('ACCOUNTANT'), async (req: AuthRequest, res) => {
  try {
    const schema = z.object({
      resolutionStatus: z.enum(['OPEN', 'IN_PROGRESS', 'RESOLVED', 'REOPENED']).optional(),
      assignedToUserId: z.number().int().positive().nullable().optional(),
      followUpDate: z.string().nullable().optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Invalid discrepancy update' });

    const orgId = req.orgContext!.organizationId;
    const id = Number(req.params.id);

    const updateSet: Record<string, unknown> = { ...parsed.data, updatedAt: new Date() };
    if (parsed.data.resolutionStatus === 'RESOLVED') {
      updateSet.resolvedByUserId = req.authUser!.id;
      updateSet.resolvedAt = new Date();
    } else if (parsed.data.resolutionStatus === 'REOPENED' || parsed.data.resolutionStatus === 'OPEN') {
      updateSet.resolvedByUserId = null;
      updateSet.resolvedAt = null;
    }

    const [updated] = await db
      .update(discrepancies)
      .set(updateSet)
      .where(and(eq(discrepancies.id, id), eq(discrepancies.organizationId, orgId)))
      .returning();

    if (!updated) return res.status(404).json({ error: 'Discrepancy not found' });

    if (parsed.data.assignedToUserId) {
      await createNotification({
        organizationId: orgId,
        userId: parsed.data.assignedToUserId,
        type: 'DISCREPANCY_ASSIGNED',
        title: `Discrepancy Assigned (${updated.referenceNo || `#${updated.id}`})`,
        message: `${req.authUser!.email} assigned a ${updated.category.replace(/_/g, ' ')} variance of ₹${updated.differenceAmount} to you.`,
        linkPath: `discrepancies`,
      });
    }

    await recalculateJobStats(orgId, updated.jobId);

    await writeAuditLog({
      organizationId: orgId,
      actorUserId: req.authUser!.id,
      actorEmail: req.authUser!.email,
      action: 'DISCREPANCY_UPDATED',
      entityType: 'discrepancy',
      entityId: id,
      summary: `Updated discrepancy #${id} (${updated.resolutionStatus}${updated.followUpDate ? `, follow-up ${updated.followUpDate}` : ''})`,
    });

    res.json({ discrepancy: updated });
  } catch (error) {
    console.error('Update discrepancy failed:', error);
    res.status(500).json({ error: 'Failed to update discrepancy' });
  }
});

router.post('/organizations/:orgId/discrepancies/:id/comments', requireAuth, requireOrgRole('ACCOUNTANT'), async (req: AuthRequest, res) => {
  try {
    const schema = z.object({ body: z.string().min(1).max(2000) });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Comment text is required' });

    const orgId = req.orgContext!.organizationId;
    const id = Number(req.params.id);

    const [created] = await db
      .insert(discrepancyComments)
      .values({
        organizationId: orgId,
        discrepancyId: id,
        authorUserId: req.authUser!.id,
        body: parsed.data.body,
      })
      .returning();

    res.status(201).json({ comment: created });
  } catch (error) {
    console.error('Add discrepancy comment failed:', error);
    res.status(500).json({ error: 'Failed to post comment' });
  }
});

router.post(
  '/organizations/:orgId/discrepancies/:id/attachments',
  requireAuth,
  requireOrgRole('ACCOUNTANT'),
  upload.single('file'),
  async (req: AuthRequest, res) => {
    try {
      const file = req.file;
      if (!file) return res.status(400).json({ error: 'No attachment file uploaded' });
      if (file.size > 5 * 1024 * 1024) return res.status(400).json({ error: 'Attachment must be under 5 MB' });

      const orgId = req.orgContext!.organizationId;
      const id = Number(req.params.id);

      const [saved] = await db
        .insert(attachments)
        .values({
          organizationId: orgId,
          discrepancyId: id,
          uploadedByUserId: req.authUser!.id,
          fileName: file.originalname,
          mimeType: file.mimetype || 'application/octet-stream',
          fileSizeBytes: file.size,
          contentBase64: file.buffer.toString('base64'),
        })
        .returning({
          id: attachments.id,
          fileName: attachments.fileName,
          mimeType: attachments.mimeType,
          fileSizeBytes: attachments.fileSizeBytes,
          createdAt: attachments.createdAt,
        });

      res.status(201).json({ attachment: saved });
    } catch (error) {
      console.error('Attachment upload failed:', error);
      res.status(500).json({ error: 'Failed to upload supporting document' });
    }
  }
);

router.get('/organizations/:orgId/attachments/:attachmentId', requireAuth, requireOrgRole('VIEWER'), async (req: AuthRequest, res) => {
  try {
    const orgId = req.orgContext!.organizationId;
    const attachmentId = Number(req.params.attachmentId);
    const [att] = await db
      .select()
      .from(attachments)
      .where(and(eq(attachments.id, attachmentId), eq(attachments.organizationId, orgId)))
      .limit(1);
    if (!att) return res.status(404).json({ error: 'Attachment not found' });

    const safeName = att.fileName.replace(/[^\w.\- ]+/g, '_');
    res.setHeader('Content-Type', att.mimeType);
    res.setHeader('Content-Disposition', `attachment; filename="${safeName}"`);
    res.send(Buffer.from(att.contentBase64, 'base64'));
  } catch (error) {
    console.error('Attachment download failed:', error);
    res.status(500).json({ error: 'Failed to download attachment' });
  }
});

router.post('/organizations/:orgId/discrepancies/:id/ai-explain', requireAuth, requireOrgRole('VIEWER'), async (req: AuthRequest, res) => {
  try {
    const orgId = req.orgContext!.organizationId;
    const id = Number(req.params.id);

    const [org] = await db.select().from(organizations).where(eq(organizations.id, orgId)).limit(1);
    if (!org?.aiEnabled) {
      return res.status(400).json({ error: 'AI features are disabled in Organization Settings.' });
    }

    const [disc] = await db
      .select()
      .from(discrepancies)
      .where(and(eq(discrepancies.id, id), eq(discrepancies.organizationId, orgId)))
      .limit(1);
    if (!disc) return res.status(404).json({ error: 'Discrepancy not found' });

    const [[comp], [job]] = await Promise.all([
      db.select().from(companies).where(eq(companies.id, disc.companyId)).limit(1),
      db.select().from(reconciliationJobs).where(eq(reconciliationJobs.id, disc.jobId)).limit(1),
    ]);

    const explanation = await explainDiscrepancyWithAI({
      companyName: comp?.name ?? 'Company',
      reconciliationType: job?.reconciliationType ?? 'VENDOR',
      category: disc.category,
      txnDate: disc.txnDate,
      referenceNo: disc.referenceNo,
      particulars: disc.particulars,
      internalAmount: disc.internalAmount,
      externalAmount: disc.externalAmount,
      differenceAmount: disc.differenceAmount,
      suggestedAction: disc.suggestedAction,
    });

    await db.update(discrepancies).set({ aiExplanation: explanation }).where(eq(discrepancies.id, id));
    res.json({ aiExplanation: explanation });
  } catch (error) {
    console.error('AI explanation failed:', error);
    res.status(502).json({ error: error instanceof Error ? error.message : 'AI explanation failed' });
  }
});

router.post('/organizations/:orgId/discrepancies/:id/email-draft', requireAuth, requireOrgRole('ACCOUNTANT'), async (req: AuthRequest, res) => {
  try {
    const orgId = req.orgContext!.organizationId;
    const id = Number(req.params.id);

    const [org] = await db.select().from(organizations).where(eq(organizations.id, orgId)).limit(1);
    const [disc] = await db
      .select()
      .from(discrepancies)
      .where(and(eq(discrepancies.id, id), eq(discrepancies.organizationId, orgId)))
      .limit(1);
    if (!disc) return res.status(404).json({ error: 'Discrepancy not found' });

    const [[comp], [job]] = await Promise.all([
      db.select().from(companies).where(eq(companies.id, disc.companyId)).limit(1),
      db.select().from(reconciliationJobs).where(eq(reconciliationJobs.id, disc.jobId)).limit(1),
    ]);

    let counterpartyName = 'Accounts Team';
    if (job?.vendorId) {
      const [v] = await db.select().from(vendors).where(eq(vendors.id, job.vendorId)).limit(1);
      if (v) counterpartyName = v.name;
    } else if (job?.customerId) {
      const [c] = await db.select().from(customers).where(eq(customers.id, job.customerId)).limit(1);
      if (c) counterpartyName = c.name;
    }

    let draft: string;
    if (org?.aiEnabled && process.env.GEMINI_API_KEY) {
      draft = await generateFollowUpEmailDraftWithAI({
        companyName: comp?.name ?? 'Our Company',
        counterpartyName,
        reconciliationRef: job?.referenceCode ?? `JOB-${disc.jobId}`,
        period: `${job?.periodStart || ''} to ${job?.periodEnd || ''}`,
        discrepancies: [disc],
      });
    } else {
      draft = `Subject: Ledger Reconciliation Clarification — Ref ${job?.referenceCode || disc.jobId}\n\nDear ${counterpartyName} Accounts Team,\n\nDuring our periodic ledger reconciliation for ${comp?.name || 'our company'}, we identified the following item requiring clarification:\n\n- Date: ${disc.txnDate}\n- Reference: ${disc.referenceNo || 'N/A'}\n- Particulars: ${disc.particulars}\n- Category: ${disc.category.replace(/_/g, ' ')}\n- Our Books: ₹${disc.internalAmount} | Your Statement: ₹${disc.externalAmount} | Variance: ₹${disc.differenceAmount}\n\nKindly share the supporting invoice/credit note or updated statement of account within 5 working days.\n\nRegards,\nAccounts Team, ${comp?.name || ''}`;
    }

    await db.update(discrepancies).set({ emailDraft: draft }).where(eq(discrepancies.id, id));
    res.json({ emailDraft: draft });
  } catch (error) {
    console.error('Email draft generation failed:', error);
    res.status(502).json({ error: error instanceof Error ? error.message : 'Failed to generate email draft' });
  }
});

// Reports & Exports (10 Report Types in Formatted Excel .xlsx and Printable .pdf)
const REPORT_TITLES: Record<ReportType, string> = {
  COMPLETE_RECONCILIATION: 'Complete Reconciliation Report',
  MATCHED_TRANSACTIONS: 'Matched Transactions Report',
  UNMATCHED_TRANSACTIONS: 'Unmatched Transactions Report',
  DISCREPANCY_REPORT: 'Discrepancy Report',
  VENDOR_RECONCILIATION: 'Vendor-wise Reconciliation Report',
  CUSTOMER_RECONCILIATION: 'Customer-wise Reconciliation Report',
  BANK_RECONCILIATION_STATEMENT: 'Bank Reconciliation Statement (BRS)',
  BRANCH_RECONCILIATION: 'Branch-wise Reconciliation Report',
  AUDIT_TRAIL: 'Audit Trail Report',
  RECONCILIATION_SUMMARY: 'Reconciliation Summary Report',
};

router.get('/organizations/:orgId/reconciliations/:jobId/export', requireAuth, requireOrgRole('VIEWER'), async (req: AuthRequest, res) => {
  try {
    const orgId = req.orgContext!.organizationId;
    const jobId = Number(req.params.jobId);
    const reportType = ((req.query.reportType as string) || 'COMPLETE_RECONCILIATION') as ReportType;
    const format = ((req.query.format as string) || 'xlsx').toLowerCase();

    if (!(reportType in REPORT_TITLES)) {
      return res.status(400).json({ error: 'Invalid reportType' });
    }
    if (format !== 'xlsx' && format !== 'pdf') {
      return res.status(400).json({ error: 'format must be xlsx or pdf' });
    }

    const [job] = await db
      .select()
      .from(reconciliationJobs)
      .where(and(eq(reconciliationJobs.id, jobId), eq(reconciliationJobs.organizationId, orgId)))
      .limit(1);
    if (!job) return res.status(404).json({ error: 'Reconciliation job not found' });

    const [[comp], groups, records, intTxns, extTxns, jobDiscs, jobAudits] = await Promise.all([
      db.select().from(companies).where(eq(companies.id, job.companyId)).limit(1),
      db.select().from(matchGroups).where(and(eq(matchGroups.jobId, jobId), eq(matchGroups.organizationId, orgId))),
      db.select().from(matchRecords).where(and(eq(matchRecords.jobId, jobId), eq(matchRecords.organizationId, orgId))),
      db.select().from(ledgerTransactions).where(eq(ledgerTransactions.datasetId, job.internalDatasetId)),
      db.select().from(externalStatementTransactions).where(eq(externalStatementTransactions.datasetId, job.externalDatasetId)),
      db.select().from(discrepancies).where(and(eq(discrepancies.jobId, jobId), eq(discrepancies.organizationId, orgId))),
      db.select().from(auditLogs).where(eq(auditLogs.organizationId, orgId)).orderBy(desc(auditLogs.createdAt)).limit(100),
    ]);

    const activeGroupIds = new Set(groups.filter((g) => g.status !== 'REJECTED').map((g) => g.id));
    const matchedIntIds = new Set(
      records.filter((r) => activeGroupIds.has(r.matchGroupId) && r.ledgerTransactionId).map((r) => r.ledgerTransactionId!)
    );
    const matchedExtIds = new Set(
      records.filter((r) => activeGroupIds.has(r.matchGroupId) && r.externalTransactionId).map((r) => r.externalTransactionId!)
    );

    const payload: ReportPayload = {
      reportType,
      reportTitle: REPORT_TITLES[reportType],
      companyName: comp?.name ?? 'Company',
      companyGstin: comp?.gstin ?? '',
      financialYear: job.financialYear,
      reportingPeriod: job.periodStart && job.periodEnd ? `${job.periodStart} to ${job.periodEnd}` : 'All Dates',
      reconciliationRef: job.referenceCode,
      reconciliationName: job.name,
      reconciliationType: job.reconciliationType,
      generatedAtIso: new Date().toISOString(),
      openingBalanceInternal: job.internalOpeningBalance,
      openingBalanceExternal: job.externalOpeningBalance,
      closingBalanceInternal: job.internalClosingBalance,
      closingBalanceExternal: job.externalClosingBalance,
      totalDebit: job.totalInternalDebit,
      totalCredit: job.totalInternalCredit,
      matchedAmount: job.matchedAmount,
      unmatchedAmount: job.unmatchedAmount,
      discrepancyAmount: job.discrepancyAmount,
      accuracyPercent: job.accuracyPercent,
      brsSummary: (job.brsSummaryJson as BrsSummary | null) ?? null,
      matchedRows: groups
        .filter((g) => g.status !== 'REJECTED')
        .map((g) => ({
          groupId: g.id,
          status: g.status,
          matchType: g.matchType,
          ruleTier: g.ruleTier,
          confidence: g.confidenceScore,
          basis: g.matchBasis,
          internalTotal: g.internalTotal,
          externalTotal: g.externalTotal,
          difference: g.differenceAmount,
        })),
      unmatchedRows: [
        ...intTxns
          .filter((t) => !matchedIntIds.has(t.id))
          .map((t) => ({
            side: 'INTERNAL' as const,
            txnDate: t.txnDate,
            referenceNo: t.invoiceNo || t.referenceNo || t.voucherNo,
            particulars: t.particulars || t.narration,
            debit: t.debit,
            credit: t.credit,
          })),
        ...extTxns
          .filter((t) => !matchedExtIds.has(t.id))
          .map((t) => ({
            side: 'EXTERNAL' as const,
            txnDate: t.txnDate,
            referenceNo: t.invoiceNo || t.referenceNo || t.voucherNo,
            particulars: t.particulars || t.narration,
            debit: t.debit,
            credit: t.credit,
          })),
      ],
      discrepancyRows: jobDiscs.map((d) => ({
        txnDate: d.txnDate,
        referenceNo: d.referenceNo,
        particulars: d.particulars,
        category: d.category,
        internalAmount: d.internalAmount,
        externalAmount: d.externalAmount,
        differenceAmount: d.differenceAmount,
        resolutionStatus: d.resolutionStatus,
        suggestedAction: d.suggestedAction,
      })),
      auditRows: jobAudits.map((a) => ({
        timestamp: new Date(a.createdAt).toISOString(),
        actorEmail: a.actorEmail,
        action: a.action,
        entityType: a.entityType,
        summary: a.summary,
      })),
    };

    const safeFileBase = `${job.referenceCode}_${reportType.toLowerCase()}`;
    if (format === 'xlsx') {
      const buf = await generateExcelReport(payload);
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      res.setHeader('Content-Disposition', `attachment; filename="${safeFileBase}.xlsx"`);
      return res.send(buf);
    } else {
      const buf = await generatePdfReport(payload);
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `attachment; filename="${safeFileBase}.pdf"`);
      return res.send(buf);
    }
  } catch (error) {
    console.error('Report export failed:', error);
    res.status(500).json({ error: 'Failed to generate reconciliation report' });
  }
});

// Quick master entity lookup for reconciliation setup dropdowns
router.get('/organizations/:orgId/entities-summary', requireAuth, requireOrgRole('VIEWER'), async (req: AuthRequest, res) => {
  try {
    const orgId = req.orgContext!.organizationId;
    const [v, c, b, br] = await Promise.all([
      db.select().from(vendors).where(eq(vendors.organizationId, orgId)),
      db.select().from(customers).where(eq(customers.organizationId, orgId)),
      db.select().from(bankAccounts).where(eq(bankAccounts.organizationId, orgId)),
      db.select().from(branches).where(eq(branches.organizationId, orgId)),
    ]);
    res.json({ vendors: v, customers: c, bankAccounts: b, branches: br });
  } catch (error) {
    console.error('Entities summary failed:', error);
    res.status(500).json({ error: 'Failed to fetch entity masters' });
  }
});

export default router;
