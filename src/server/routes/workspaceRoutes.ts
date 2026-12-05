import { Router } from 'express';
import { and, desc, eq, inArray } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../../db/index.ts';
import {
  auditLogs,
  bankAccounts,
  branches,
  companies,
  customers,
  discrepancies,
  importedDatasets,
  notifications,
  organizationMembers,
  organizations,
  reconciliationJobs,
  reconciliationRules,
  subscriptions,
  uploadedFiles,
  users,
  vendors,
} from '../../db/schema.ts';
import {
  AuthRequest,
  ensureDefaultSubscriptionPlans,
  requireAuth,
  requireOrgRole,
  writeAuditLog,
} from '../middleware/auth.ts';
import { absPaisa, computeAccuracyPercent, paisaToNumericString, parseToPaisa, sumPaisa } from '../accounting/money.ts';

const router = Router();

const createOrgSchema = z.object({
  name: z.string().min(2).max(120),
  currency: z.string().min(3).max(8).default('INR'),
  timezone: z.string().min(3).max(60).default('Asia/Kolkata'),
  financialYearStartMonth: z.number().int().min(1).max(12).default(4),
  aiEnabled: z.boolean().default(true),
});

const updateOrgSchema = z.object({
  name: z.string().min(2).max(120).optional(),
  currency: z.string().min(3).max(8).optional(),
  timezone: z.string().min(3).max(60).optional(),
  financialYearStartMonth: z.number().int().min(1).max(12).optional(),
  aiEnabled: z.boolean().optional(),
  dataRetentionDays: z.number().int().min(90).max(3650).optional(),
});

const companySchema = z.object({
  name: z.string().min(2).max(150),
  gstin: z.string().max(20).optional().default(''),
  pan: z.string().max(15).optional().default(''),
  financialYear: z.string().min(4).max(15).default('2025-26'),
  currency: z.string().min(3).max(8).default('INR'),
  timezone: z.string().min(3).max(60).default('Asia/Kolkata'),
  address: z.string().max(300).optional().default(''),
});

const partySchema = z.object({
  companyId: z.number().int().positive(),
  code: z.string().min(1).max(40),
  name: z.string().min(2).max(150),
  gstin: z.string().max(20).optional().default(''),
  contactPerson: z.string().max(120).optional().default(''),
  email: z.string().max(150).optional().default(''),
  phone: z.string().max(30).optional().default(''),
  openingBalance: z.string().optional().default('0.00'),
  closingBalance: z.string().optional().default('0.00'),
});

const bankAccountSchema = z.object({
  companyId: z.number().int().positive(),
  bankName: z.string().min(2).max(120),
  accountNumberMasked: z.string().min(4).max(30),
  ifscCode: z.string().max(20).optional().default(''),
  branchName: z.string().max(120).optional().default(''),
  accountType: z.string().max(30).optional().default('CURRENT'),
  openingBalance: z.string().optional().default('0.00'),
  closingBalance: z.string().optional().default('0.00'),
});

const branchSchema = z.object({
  companyId: z.number().int().positive(),
  code: z.string().min(1).max(30),
  name: z.string().min(2).max(120),
  city: z.string().max(80).optional().default(''),
  gstin: z.string().max(20).optional().default(''),
  isHeadOffice: z.boolean().optional().default(false),
  openingBalance: z.string().optional().default('0.00'),
});

const ruleSchema = z.object({
  name: z.string().min(2).max(100),
  scope: z.enum(['ALL', 'VENDOR', 'CUSTOMER', 'BANK', 'BRANCH']).default('ALL'),
  dateToleranceDays: z.number().int().min(0).max(60).default(3),
  amountTolerance: z.string().default('1.00'),
  allowPartialPayments: z.boolean().default(true),
  allowConsolidatedPayments: z.boolean().default(true),
  allowSplitTransactions: z.boolean().default(true),
  useNarrationSimilarity: z.boolean().default(true),
  minNarrationScore: z.string().default('0.55'),
  invertCounterpartySides: z.boolean().default(true),
  isDefault: z.boolean().default(false),
});

// Current User Bootstrap
router.get('/me', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = req.authUser!;
    const memberships = await db
      .select({
        membershipId: organizationMembers.id,
        organizationId: organizations.id,
        organizationName: organizations.name,
        slug: organizations.slug,
        currency: organizations.currency,
        timezone: organizations.timezone,
        financialYearStartMonth: organizations.financialYearStartMonth,
        aiEnabled: organizations.aiEnabled,
        dataRetentionDays: organizations.dataRetentionDays,
        role: organizationMembers.role,
        status: organizationMembers.status,
      })
      .from(organizationMembers)
      .innerJoin(organizations, eq(organizationMembers.organizationId, organizations.id))
      .where(
        and(
          eq(organizationMembers.userId, user.id),
          eq(organizationMembers.status, 'ACTIVE')
        )
      );

    res.json({
      user,
      organizations: memberships,
    });
  } catch (error) {
    console.error('Failed to fetch /api/me:', error);
    res.status(500).json({ error: 'Failed to load user workspace profile' });
  }
});

// Create Organization (auto-seeds trial subscription + default reconciliation rule)
router.post('/organizations', requireAuth, async (req: AuthRequest, res) => {
  try {
    const parsed = createOrgSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid organization details', details: parsed.error.flatten() });
    }

    await ensureDefaultSubscriptionPlans();
    const user = req.authUser!;
    const slugBase = parsed.data.name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/(^-|-$)/g, '')
      .slice(0, 40);
    const slug = `${slugBase || 'org'}-${Date.now().toString(36)}`;

    const now = new Date();
    const trialEnd = new Date(now.getTime() + 14 * 86400000);

    const created = await db.transaction(async (tx) => {
      const [org] = await tx
        .insert(organizations)
        .values({
          name: parsed.data.name,
          slug,
          currency: parsed.data.currency,
          timezone: parsed.data.timezone,
          financialYearStartMonth: parsed.data.financialYearStartMonth,
          aiEnabled: parsed.data.aiEnabled,
          ownerUserId: user.id,
        })
        .returning();

      await tx.insert(organizationMembers).values({
        organizationId: org.id,
        userId: user.id,
        invitedEmail: user.email,
        role: 'ORG_OWNER',
        status: 'ACTIVE',
      });

      await tx.insert(subscriptions).values({
        organizationId: org.id,
        planCode: 'PROFESSIONAL',
        billingCycle: 'MONTHLY',
        status: 'TRIALING',
        trialEndsAt: trialEnd,
        currentPeriodStart: now,
        currentPeriodEnd: trialEnd,
      });

      await tx.insert(reconciliationRules).values({
        organizationId: org.id,
        name: 'Standard Indian Accounting Rule (3d / ₹1 tolerance)',
        scope: 'ALL',
        dateToleranceDays: 3,
        amountTolerance: '1.00',
        allowPartialPayments: true,
        allowConsolidatedPayments: true,
        allowSplitTransactions: true,
        useNarrationSimilarity: true,
        minNarrationScore: '0.55',
        invertCounterpartySides: true,
        isDefault: true,
      });

      return org;
    });

    await writeAuditLog({
      organizationId: created.id,
      actorUserId: user.id,
      actorEmail: user.email,
      action: 'ORGANIZATION_CREATED',
      entityType: 'organization',
      entityId: created.id,
      summary: `Created organization "${created.name}" with 14-day Professional trial`,
    });

    res.status(201).json({ organization: created });
  } catch (error) {
    console.error('Create organization failed:', error);
    res.status(500).json({ error: 'Failed to create organization' });
  }
});

// Update Organization Settings (including AI toggle & retention policy)
router.patch('/organizations/:orgId', requireAuth, requireOrgRole('ORG_ADMIN'), async (req: AuthRequest, res) => {
  try {
    const parsed = updateOrgSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid organization update payload' });
    }
    const orgId = req.orgContext!.organizationId;
    const [updated] = await db
      .update(organizations)
      .set({ ...parsed.data, updatedAt: new Date() })
      .where(eq(organizations.id, orgId))
      .returning();

    await writeAuditLog({
      organizationId: orgId,
      actorUserId: req.authUser!.id,
      actorEmail: req.authUser!.email,
      action: 'ORGANIZATION_UPDATED',
      entityType: 'organization',
      entityId: orgId,
      summary: `Updated organization settings (${Object.keys(parsed.data).join(', ')})`,
      metadata: parsed.data,
    });

    res.json({ organization: updated });
  } catch (error) {
    console.error('Update org failed:', error);
    res.status(500).json({ error: 'Failed to update organization settings' });
  }
});

// Organization Members & Invitations
router.get('/organizations/:orgId/members', requireAuth, requireOrgRole('VIEWER'), async (req: AuthRequest, res) => {
  try {
    const orgId = req.orgContext!.organizationId;
    const rows = await db
      .select({
        id: organizationMembers.id,
        userId: organizationMembers.userId,
        invitedEmail: organizationMembers.invitedEmail,
        role: organizationMembers.role,
        status: organizationMembers.status,
        fullName: users.fullName,
        createdAt: organizationMembers.createdAt,
      })
      .from(organizationMembers)
      .leftJoin(users, eq(organizationMembers.userId, users.id))
      .where(eq(organizationMembers.organizationId, orgId))
      .orderBy(desc(organizationMembers.createdAt));

    res.json({ members: rows });
  } catch (error) {
    console.error('List members failed:', error);
    res.status(500).json({ error: 'Failed to fetch team members' });
  }
});

router.post('/organizations/:orgId/members', requireAuth, requireOrgRole('ORG_ADMIN'), async (req: AuthRequest, res) => {
  try {
    const schema = z.object({
      email: z.string().email(),
      role: z.enum(['ORG_ADMIN', 'FINANCE_MANAGER', 'ACCOUNTANT', 'VIEWER']),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Provide a valid email address and role' });
    }

    const orgId = req.orgContext!.organizationId;
    const emailLower = parsed.data.email.toLowerCase();

    const [existingUser] = await db.select().from(users).where(eq(users.email, emailLower)).limit(1);

    const [member] = await db
      .insert(organizationMembers)
      .values({
        organizationId: orgId,
        userId: existingUser ? existingUser.id : null,
        invitedEmail: emailLower,
        role: parsed.data.role,
        status: existingUser ? 'ACTIVE' : 'INVITED',
      })
      .onConflictDoUpdate({
        target: [organizationMembers.organizationId, organizationMembers.invitedEmail],
        set: {
          role: parsed.data.role,
          status: existingUser ? 'ACTIVE' : 'INVITED',
          userId: existingUser ? existingUser.id : null,
          updatedAt: new Date(),
        },
      })
      .returning();

    await writeAuditLog({
      organizationId: orgId,
      actorUserId: req.authUser!.id,
      actorEmail: req.authUser!.email,
      action: 'MEMBER_INVITED',
      entityType: 'organization_member',
      entityId: member.id,
      summary: `Invited ${emailLower} with role ${parsed.data.role}`,
    });

    res.status(201).json({ member });
  } catch (error) {
    console.error('Invite member failed:', error);
    res.status(500).json({ error: 'Failed to invite team member' });
  }
});

router.patch('/organizations/:orgId/members/:memberId', requireAuth, requireOrgRole('ORG_ADMIN'), async (req: AuthRequest, res) => {
  try {
    const orgId = req.orgContext!.organizationId;
    const memberId = Number(req.params.memberId);
    const schema = z.object({
      role: z.enum(['ORG_ADMIN', 'FINANCE_MANAGER', 'ACCOUNTANT', 'VIEWER']).optional(),
      status: z.enum(['ACTIVE', 'REVOKED']).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Invalid member update' });

    const [updated] = await db
      .update(organizationMembers)
      .set({ ...parsed.data, updatedAt: new Date() })
      .where(and(eq(organizationMembers.id, memberId), eq(organizationMembers.organizationId, orgId)))
      .returning();

    if (!updated) return res.status(404).json({ error: 'Member not found' });

    await writeAuditLog({
      organizationId: orgId,
      actorUserId: req.authUser!.id,
      actorEmail: req.authUser!.email,
      action: 'MEMBER_UPDATED',
      entityType: 'organization_member',
      entityId: memberId,
      summary: `Updated member ${updated.invitedEmail} (${parsed.data.role || updated.role}, ${parsed.data.status || updated.status})`,
    });

    res.json({ member: updated });
  } catch (error) {
    console.error('Update member failed:', error);
    res.status(500).json({ error: 'Failed to update member' });
  }
});

// Companies CRUD
router.get('/organizations/:orgId/companies', requireAuth, requireOrgRole('VIEWER'), async (req: AuthRequest, res) => {
  try {
    const orgId = req.orgContext!.organizationId;
    const list = await db
      .select()
      .from(companies)
      .where(eq(companies.organizationId, orgId))
      .orderBy(desc(companies.createdAt));
    res.json({ companies: list });
  } catch (error) {
    console.error('List companies failed:', error);
    res.status(500).json({ error: 'Failed to fetch companies' });
  }
});

router.post('/organizations/:orgId/companies', requireAuth, requireOrgRole('FINANCE_MANAGER'), async (req: AuthRequest, res) => {
  try {
    const parsed = companySchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid company fields', details: parsed.error.flatten() });
    }
    const orgId = req.orgContext!.organizationId;
    const [created] = await db
      .insert(companies)
      .values({ ...parsed.data, organizationId: orgId })
      .returning();

    await writeAuditLog({
      organizationId: orgId,
      actorUserId: req.authUser!.id,
      actorEmail: req.authUser!.email,
      action: 'COMPANY_CREATED',
      entityType: 'company',
      entityId: created.id,
      summary: `Created company "${created.name}" (FY ${created.financialYear})`,
    });

    res.status(201).json({ company: created });
  } catch (error) {
    console.error('Create company failed:', error);
    res.status(500).json({ error: 'Failed to create company' });
  }
});

router.delete('/organizations/:orgId/companies/:companyId', requireAuth, requireOrgRole('ORG_ADMIN'), async (req: AuthRequest, res) => {
  try {
    const orgId = req.orgContext!.organizationId;
    const companyId = Number(req.params.companyId);
    const [deleted] = await db
      .delete(companies)
      .where(and(eq(companies.id, companyId), eq(companies.organizationId, orgId)))
      .returning();
    if (!deleted) return res.status(404).json({ error: 'Company not found' });

    await writeAuditLog({
      organizationId: orgId,
      actorUserId: req.authUser!.id,
      actorEmail: req.authUser!.email,
      action: 'COMPANY_DELETED',
      entityType: 'company',
      entityId: companyId,
      summary: `Deleted company "${deleted.name}"`,
    });
    res.json({ deleted: true });
  } catch (error) {
    console.error('Delete company failed:', error);
    res.status(500).json({ error: 'Failed to delete company' });
  }
});

// Vendors CRUD + Reconciliation Summary
router.get('/organizations/:orgId/vendors', requireAuth, requireOrgRole('VIEWER'), async (req: AuthRequest, res) => {
  try {
    const orgId = req.orgContext!.organizationId;
    const companyId = req.query.companyId ? Number(req.query.companyId) : undefined;
    const conds = [eq(vendors.organizationId, orgId)];
    if (companyId) conds.push(eq(vendors.companyId, companyId));

    const vendorRows = await db.select().from(vendors).where(and(...conds)).orderBy(desc(vendors.createdAt));
    const jobs = await db
      .select()
      .from(reconciliationJobs)
      .where(and(eq(reconciliationJobs.organizationId, orgId), eq(reconciliationJobs.reconciliationType, 'VENDOR')))
      .orderBy(desc(reconciliationJobs.createdAt));

    const enriched = vendorRows.map((v) => {
      const vJobs = jobs.filter((j) => j.vendorId === v.id);
      const latest = vJobs[0] ?? null;
      return {
        ...v,
        reconciliationCount: vJobs.length,
        latestStatus: latest?.status ?? 'NOT_RECONCILED',
        latestAccuracy: latest?.accuracyPercent ?? null,
        latestDiscrepancyAmount: latest?.discrepancyAmount ?? '0.00',
        latestJobId: latest?.id ?? null,
      };
    });

    res.json({ vendors: enriched });
  } catch (error) {
    console.error('List vendors failed:', error);
    res.status(500).json({ error: 'Failed to fetch vendors' });
  }
});

router.post('/organizations/:orgId/vendors', requireAuth, requireOrgRole('ACCOUNTANT'), async (req: AuthRequest, res) => {
  try {
    const parsed = partySchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Invalid vendor details' });
    const orgId = req.orgContext!.organizationId;

    const [created] = await db
      .insert(vendors)
      .values({
        organizationId: orgId,
        companyId: parsed.data.companyId,
        vendorCode: parsed.data.code,
        name: parsed.data.name,
        gstin: parsed.data.gstin,
        contactPerson: parsed.data.contactPerson,
        email: parsed.data.email,
        phone: parsed.data.phone,
        openingBalance: paisaToNumericString(parseToPaisa(parsed.data.openingBalance)),
        closingBalance: paisaToNumericString(parseToPaisa(parsed.data.closingBalance)),
      })
      .returning();

    res.status(201).json({ vendor: created });
  } catch (error) {
    console.error('Create vendor failed:', error);
    res.status(500).json({ error: 'Failed to create vendor' });
  }
});

router.delete('/organizations/:orgId/vendors/:id', requireAuth, requireOrgRole('FINANCE_MANAGER'), async (req: AuthRequest, res) => {
  try {
    const orgId = req.orgContext!.organizationId;
    const id = Number(req.params.id);
    await db.delete(vendors).where(and(eq(vendors.id, id), eq(vendors.organizationId, orgId)));
    res.json({ deleted: true });
  } catch (error) {
    console.error('Delete vendor failed:', error);
    res.status(500).json({ error: 'Failed to delete vendor' });
  }
});

// Customers CRUD + Reconciliation Summary
router.get('/organizations/:orgId/customers', requireAuth, requireOrgRole('VIEWER'), async (req: AuthRequest, res) => {
  try {
    const orgId = req.orgContext!.organizationId;
    const companyId = req.query.companyId ? Number(req.query.companyId) : undefined;
    const conds = [eq(customers.organizationId, orgId)];
    if (companyId) conds.push(eq(customers.companyId, companyId));

    const custRows = await db.select().from(customers).where(and(...conds)).orderBy(desc(customers.createdAt));
    const jobs = await db
      .select()
      .from(reconciliationJobs)
      .where(and(eq(reconciliationJobs.organizationId, orgId), eq(reconciliationJobs.reconciliationType, 'CUSTOMER')))
      .orderBy(desc(reconciliationJobs.createdAt));

    const enriched = custRows.map((c) => {
      const cJobs = jobs.filter((j) => j.customerId === c.id);
      const latest = cJobs[0] ?? null;
      return {
        ...c,
        reconciliationCount: cJobs.length,
        latestStatus: latest?.status ?? 'NOT_RECONCILED',
        latestAccuracy: latest?.accuracyPercent ?? null,
        latestDiscrepancyAmount: latest?.discrepancyAmount ?? '0.00',
        latestJobId: latest?.id ?? null,
      };
    });

    res.json({ customers: enriched });
  } catch (error) {
    console.error('List customers failed:', error);
    res.status(500).json({ error: 'Failed to fetch customers' });
  }
});

router.post('/organizations/:orgId/customers', requireAuth, requireOrgRole('ACCOUNTANT'), async (req: AuthRequest, res) => {
  try {
    const parsed = partySchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Invalid customer details' });
    const orgId = req.orgContext!.organizationId;

    const [created] = await db
      .insert(customers)
      .values({
        organizationId: orgId,
        companyId: parsed.data.companyId,
        customerCode: parsed.data.code,
        name: parsed.data.name,
        gstin: parsed.data.gstin,
        contactPerson: parsed.data.contactPerson,
        email: parsed.data.email,
        phone: parsed.data.phone,
        openingBalance: paisaToNumericString(parseToPaisa(parsed.data.openingBalance)),
        closingBalance: paisaToNumericString(parseToPaisa(parsed.data.closingBalance)),
      })
      .returning();

    res.status(201).json({ customer: created });
  } catch (error) {
    console.error('Create customer failed:', error);
    res.status(500).json({ error: 'Failed to create customer' });
  }
});

router.delete('/organizations/:orgId/customers/:id', requireAuth, requireOrgRole('FINANCE_MANAGER'), async (req: AuthRequest, res) => {
  try {
    const orgId = req.orgContext!.organizationId;
    const id = Number(req.params.id);
    await db.delete(customers).where(and(eq(customers.id, id), eq(customers.organizationId, orgId)));
    res.json({ deleted: true });
  } catch (error) {
    console.error('Delete customer failed:', error);
    res.status(500).json({ error: 'Failed to delete customer' });
  }
});

// Bank Accounts CRUD
router.get('/organizations/:orgId/bank-accounts', requireAuth, requireOrgRole('VIEWER'), async (req: AuthRequest, res) => {
  try {
    const orgId = req.orgContext!.organizationId;
    const companyId = req.query.companyId ? Number(req.query.companyId) : undefined;
    const conds = [eq(bankAccounts.organizationId, orgId)];
    if (companyId) conds.push(eq(bankAccounts.companyId, companyId));

    const accounts = await db.select().from(bankAccounts).where(and(...conds)).orderBy(desc(bankAccounts.createdAt));
    const jobs = await db
      .select()
      .from(reconciliationJobs)
      .where(and(eq(reconciliationJobs.organizationId, orgId), eq(reconciliationJobs.reconciliationType, 'BANK')))
      .orderBy(desc(reconciliationJobs.createdAt));

    const enriched = accounts.map((a) => {
      const aJobs = jobs.filter((j) => j.bankAccountId === a.id);
      const latest = aJobs[0] ?? null;
      return {
        ...a,
        reconciliationCount: aJobs.length,
        latestStatus: latest?.status ?? 'NOT_RECONCILED',
        latestAccuracy: latest?.accuracyPercent ?? null,
        latestJobId: latest?.id ?? null,
        latestBrsSummary: latest?.brsSummaryJson ?? null,
      };
    });

    res.json({ bankAccounts: enriched });
  } catch (error) {
    console.error('List bank accounts failed:', error);
    res.status(500).json({ error: 'Failed to fetch bank accounts' });
  }
});

router.post('/organizations/:orgId/bank-accounts', requireAuth, requireOrgRole('ACCOUNTANT'), async (req: AuthRequest, res) => {
  try {
    const parsed = bankAccountSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Invalid bank account details' });
    const orgId = req.orgContext!.organizationId;

    const [created] = await db
      .insert(bankAccounts)
      .values({
        organizationId: orgId,
        companyId: parsed.data.companyId,
        bankName: parsed.data.bankName,
        accountNumberMasked: parsed.data.accountNumberMasked,
        ifscCode: parsed.data.ifscCode,
        branchName: parsed.data.branchName,
        accountType: parsed.data.accountType,
        openingBalance: paisaToNumericString(parseToPaisa(parsed.data.openingBalance)),
        closingBalance: paisaToNumericString(parseToPaisa(parsed.data.closingBalance)),
      })
      .returning();

    res.status(201).json({ bankAccount: created });
  } catch (error) {
    console.error('Create bank account failed:', error);
    res.status(500).json({ error: 'Failed to create bank account' });
  }
});

// Branches CRUD
router.get('/organizations/:orgId/branches', requireAuth, requireOrgRole('VIEWER'), async (req: AuthRequest, res) => {
  try {
    const orgId = req.orgContext!.organizationId;
    const companyId = req.query.companyId ? Number(req.query.companyId) : undefined;
    const conds = [eq(branches.organizationId, orgId)];
    if (companyId) conds.push(eq(branches.companyId, companyId));

    const branchRows = await db.select().from(branches).where(and(...conds)).orderBy(desc(branches.createdAt));
    const jobs = await db
      .select()
      .from(reconciliationJobs)
      .where(and(eq(reconciliationJobs.organizationId, orgId), eq(reconciliationJobs.reconciliationType, 'BRANCH')))
      .orderBy(desc(reconciliationJobs.createdAt));

    const enriched = branchRows.map((b) => {
      const bJobs = jobs.filter((j) => j.branchId === b.id || j.counterpartyBranchId === b.id);
      const latest = bJobs[0] ?? null;
      return {
        ...b,
        reconciliationCount: bJobs.length,
        latestStatus: latest?.status ?? 'NOT_RECONCILED',
        latestAccuracy: latest?.accuracyPercent ?? null,
        latestDiscrepancyAmount: latest?.discrepancyAmount ?? '0.00',
        latestJobId: latest?.id ?? null,
      };
    });

    res.json({ branches: enriched });
  } catch (error) {
    console.error('List branches failed:', error);
    res.status(500).json({ error: 'Failed to fetch branches' });
  }
});

router.post('/organizations/:orgId/branches', requireAuth, requireOrgRole('ACCOUNTANT'), async (req: AuthRequest, res) => {
  try {
    const parsed = branchSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Invalid branch details' });
    const orgId = req.orgContext!.organizationId;

    const [created] = await db
      .insert(branches)
      .values({
        organizationId: orgId,
        companyId: parsed.data.companyId,
        code: parsed.data.code,
        name: parsed.data.name,
        city: parsed.data.city,
        gstin: parsed.data.gstin,
        isHeadOffice: parsed.data.isHeadOffice,
        openingBalance: paisaToNumericString(parseToPaisa(parsed.data.openingBalance)),
      })
      .returning();

    res.status(201).json({ branch: created });
  } catch (error) {
    console.error('Create branch failed:', error);
    res.status(500).json({ error: 'Failed to create branch' });
  }
});

// Reconciliation Rules
router.get('/organizations/:orgId/rules', requireAuth, requireOrgRole('VIEWER'), async (req: AuthRequest, res) => {
  try {
    const orgId = req.orgContext!.organizationId;
    const rules = await db
      .select()
      .from(reconciliationRules)
      .where(eq(reconciliationRules.organizationId, orgId))
      .orderBy(desc(reconciliationRules.isDefault), desc(reconciliationRules.createdAt));
    res.json({ rules });
  } catch (error) {
    console.error('List rules failed:', error);
    res.status(500).json({ error: 'Failed to fetch reconciliation rules' });
  }
});

router.post('/organizations/:orgId/rules', requireAuth, requireOrgRole('FINANCE_MANAGER'), async (req: AuthRequest, res) => {
  try {
    const parsed = ruleSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Invalid rule configuration' });
    const orgId = req.orgContext!.organizationId;

    const [created] = await db
      .insert(reconciliationRules)
      .values({
        organizationId: orgId,
        ...parsed.data,
        amountTolerance: paisaToNumericString(absPaisa(parseToPaisa(parsed.data.amountTolerance))),
      })
      .returning();

    res.status(201).json({ rule: created });
  } catch (error) {
    console.error('Create rule failed:', error);
    res.status(500).json({ error: 'Failed to create reconciliation rule' });
  }
});

// Live Database-Backed Dashboard (Zero Fabricated Metrics!)
router.get('/organizations/:orgId/dashboard', requireAuth, requireOrgRole('VIEWER'), async (req: AuthRequest, res) => {
  try {
    const orgId = req.orgContext!.organizationId;
    const companyIdFilter = req.query.companyId ? Number(req.query.companyId) : undefined;
    const financialYearFilter = typeof req.query.financialYear === 'string' && req.query.financialYear !== 'ALL' ? req.query.financialYear : undefined;
    const typeFilter = typeof req.query.type === 'string' && req.query.type !== 'ALL' ? req.query.type : undefined;
    const statusFilter = typeof req.query.status === 'string' && req.query.status !== 'ALL' ? req.query.status : undefined;

    const jobConds = [eq(reconciliationJobs.organizationId, orgId)];
    if (companyIdFilter) jobConds.push(eq(reconciliationJobs.companyId, companyIdFilter));
    if (financialYearFilter) jobConds.push(eq(reconciliationJobs.financialYear, financialYearFilter));
    if (typeFilter) jobConds.push(eq(reconciliationJobs.reconciliationType, typeFilter));
    if (statusFilter) jobConds.push(eq(reconciliationJobs.status, statusFilter));

    const [jobs, orgCompanies, orgVendors, recentUploads, orgDiscrepancies] = await Promise.all([
      db.select().from(reconciliationJobs).where(and(...jobConds)).orderBy(desc(reconciliationJobs.createdAt)),
      db.select().from(companies).where(eq(companies.organizationId, orgId)),
      db.select().from(vendors).where(eq(vendors.organizationId, orgId)),
      db
        .select({
          id: uploadedFiles.id,
          originalFileName: uploadedFiles.originalFileName,
          fileType: uploadedFiles.fileType,
          datasetKind: uploadedFiles.datasetKind,
          validRowCount: uploadedFiles.validRowCount,
          errorRowCount: uploadedFiles.errorRowCount,
          createdAt: uploadedFiles.createdAt,
        })
        .from(uploadedFiles)
        .where(eq(uploadedFiles.organizationId, orgId))
        .orderBy(desc(uploadedFiles.createdAt))
        .limit(8),
      db
        .select()
        .from(discrepancies)
        .where(eq(discrepancies.organizationId, orgId))
        .orderBy(desc(discrepancies.createdAt)),
    ]);

    const jobIds = new Set(jobs.map((j) => j.id));
    const filteredDiscrepancies = orgDiscrepancies.filter((d) => jobIds.has(d.jobId));

    const totalReconciliations = jobs.length;
    const completedReconciliations = jobs.filter((j) => j.status === 'COMPLETED').length;
    const pendingReconciliations = jobs.filter((j) => j.status !== 'COMPLETED').length;
    const totalMatchedTransactions = jobs.reduce((acc, j) => acc + j.matchedCount, 0);
    const totalUnmatchedTransactions = jobs.reduce(
      (acc, j) => acc + j.unmatchedInternalCount + j.unmatchedExternalCount,
      0
    );
    const totalDiscrepancyPaisa = sumPaisa(jobs.map((j) => absPaisa(parseToPaisa(j.discrepancyAmount))));
    const totalMatchedAmountPaisa = sumPaisa(jobs.map((j) => absPaisa(parseToPaisa(j.matchedAmount))));
    const accuracyPercent = computeAccuracyPercent(
      totalMatchedTransactions,
      totalMatchedTransactions + totalUnmatchedTransactions
    );

    // Monthly Activity & Discrepancy Trends (grouped by YYYY-MM from createdAt)
    const monthMap = new Map<
      string,
      { month: string; reconciliations: number; matched: number; unmatched: number; discrepancyAmount: bigint }
    >();
    for (const j of jobs) {
      const mKey = new Date(j.createdAt).toISOString().slice(0, 7);
      const existing = monthMap.get(mKey) ?? {
        month: mKey,
        reconciliations: 0,
        matched: 0,
        unmatched: 0,
        discrepancyAmount: 0n,
      };
      existing.reconciliations += 1;
      existing.matched += j.matchedCount;
      existing.unmatched += j.unmatchedInternalCount + j.unmatchedExternalCount;
      existing.discrepancyAmount += absPaisa(parseToPaisa(j.discrepancyAmount));
      monthMap.set(mKey, existing);
    }

    const monthlyActivity = Array.from(monthMap.values())
      .sort((a, b) => a.month.localeCompare(b.month))
      .map((m) => ({
        month: m.month,
        reconciliations: m.reconciliations,
        matched: m.matched,
        unmatched: m.unmatched,
        discrepancyAmount: Number(paisaToNumericString(m.discrepancyAmount)),
      }));

    // Vendor-wise Discrepancies
    const vendorMap = new Map(orgVendors.map((v) => [v.id, v.name]));
    const vendorDiscAgg = new Map<string, { name: string; discrepancyAmount: bigint; count: number }>();
    for (const j of jobs) {
      if (j.reconciliationType !== 'VENDOR' || !j.vendorId) continue;
      const vName = vendorMap.get(j.vendorId) ?? `Vendor #${j.vendorId}`;
      const cur = vendorDiscAgg.get(vName) ?? { name: vName, discrepancyAmount: 0n, count: 0 };
      cur.discrepancyAmount += absPaisa(parseToPaisa(j.discrepancyAmount));
      cur.count += j.unmatchedInternalCount + j.unmatchedExternalCount;
      vendorDiscAgg.set(vName, cur);
    }
    const vendorDiscrepancies = Array.from(vendorDiscAgg.values())
      .map((v) => ({
        vendor: v.name,
        discrepancyAmount: Number(paisaToNumericString(v.discrepancyAmount)),
        unmatchedCount: v.count,
      }))
      .sort((a, b) => b.discrepancyAmount - a.discrepancyAmount)
      .slice(0, 8);

    // Company-wise Reconciliation Performance
    const companyPerformance = orgCompanies.map((c) => {
      const cJobs = jobs.filter((j) => j.companyId === c.id);
      const m = cJobs.reduce((a, j) => a + j.matchedCount, 0);
      const u = cJobs.reduce((a, j) => a + j.unmatchedInternalCount + j.unmatchedExternalCount, 0);
      return {
        company: c.name,
        jobs: cJobs.length,
        accuracy: Number(computeAccuracyPercent(m, m + u)),
      };
    });

    res.json({
      summary: {
        totalReconciliations,
        completedReconciliations,
        pendingReconciliations,
        unmatchedTransactions: totalUnmatchedTransactions,
        totalDiscrepancyAmount: paisaToNumericString(totalDiscrepancyPaisa),
        totalMatchedTransactions,
        totalMatchedAmount: paisaToNumericString(totalMatchedAmountPaisa),
        reconciliationAccuracyPercent: accuracyPercent,
      },
      charts: {
        monthlyActivity,
        matchedVsUnmatched: [
          { name: 'Matched', value: totalMatchedTransactions },
          { name: 'Unmatched', value: totalUnmatchedTransactions },
        ],
        vendorDiscrepancies,
        companyPerformance,
      },
      recentActivity: {
        recentUploads,
        recentReconciliations: jobs.slice(0, 6),
        pendingReviews: jobs.filter((j) => j.status === 'IN_REVIEW').slice(0, 6),
        recentDiscrepancies: filteredDiscrepancies.slice(0, 8),
      },
    });
  } catch (error) {
    console.error('Dashboard aggregation failed:', error);
    res.status(500).json({ error: 'Failed to load dashboard analytics' });
  }
});

// Notifications
router.get('/organizations/:orgId/notifications', requireAuth, requireOrgRole('VIEWER'), async (req: AuthRequest, res) => {
  try {
    const orgId = req.orgContext!.organizationId;
    const rows = await db
      .select()
      .from(notifications)
      .where(and(eq(notifications.organizationId, orgId), eq(notifications.userId, req.authUser!.id)))
      .orderBy(desc(notifications.createdAt))
      .limit(30);
    res.json({ notifications: rows });
  } catch (error) {
    console.error('List notifications failed:', error);
    res.status(500).json({ error: 'Failed to fetch notifications' });
  }
});

router.patch('/organizations/:orgId/notifications/:id/read', requireAuth, requireOrgRole('VIEWER'), async (req: AuthRequest, res) => {
  try {
    const orgId = req.orgContext!.organizationId;
    const id = Number(req.params.id);
    await db
      .update(notifications)
      .set({ isRead: true })
      .where(
        and(
          eq(notifications.id, id),
          eq(notifications.organizationId, orgId),
          eq(notifications.userId, req.authUser!.id)
        )
      );
    res.json({ ok: true });
  } catch (error) {
    console.error('Mark notification read failed:', error);
    res.status(500).json({ error: 'Failed to update notification' });
  }
});

router.post('/organizations/:orgId/notifications/read-all', requireAuth, requireOrgRole('VIEWER'), async (req: AuthRequest, res) => {
  try {
    const orgId = req.orgContext!.organizationId;
    await db
      .update(notifications)
      .set({ isRead: true })
      .where(and(eq(notifications.organizationId, orgId), eq(notifications.userId, req.authUser!.id)));
    res.json({ ok: true });
  } catch (error) {
    console.error('Mark all notifications read failed:', error);
    res.status(500).json({ error: 'Failed to mark notifications read' });
  }
});

// Organization Audit Logs
router.get('/organizations/:orgId/audit-logs', requireAuth, requireOrgRole('FINANCE_MANAGER'), async (req: AuthRequest, res) => {
  try {
    const orgId = req.orgContext!.organizationId;
    const logs = await db
      .select()
      .from(auditLogs)
      .where(eq(auditLogs.organizationId, orgId))
      .orderBy(desc(auditLogs.createdAt))
      .limit(100);
    res.json({ auditLogs: logs });
  } catch (error) {
    console.error('Audit logs fetch failed:', error);
    res.status(500).json({ error: 'Failed to fetch audit trail' });
  }
});

// Imported datasets summary for quick reference
router.get('/organizations/:orgId/datasets', requireAuth, requireOrgRole('VIEWER'), async (req: AuthRequest, res) => {
  try {
    const orgId = req.orgContext!.organizationId;
    const companyId = req.query.companyId ? Number(req.query.companyId) : undefined;
    const conds = [eq(importedDatasets.organizationId, orgId)];
    if (companyId) conds.push(eq(importedDatasets.companyId, companyId));

    const list = await db
      .select()
      .from(importedDatasets)
      .where(and(...conds))
      .orderBy(desc(importedDatasets.createdAt));

    const fileIds = list.map((d) => d.uploadedFileId);
    const files = fileIds.length
      ? await db.select().from(uploadedFiles).where(inArray(uploadedFiles.id, fileIds))
      : [];
    const fileMap = new Map(files.map((f) => [f.id, f]));

    res.json({
      datasets: list.map((d) => ({
        ...d,
        originalFileName: fileMap.get(d.uploadedFileId)?.originalFileName ?? '',
        fileType: fileMap.get(d.uploadedFileId)?.fileType ?? '',
        errorRowCount: fileMap.get(d.uploadedFileId)?.errorRowCount ?? 0,
      })),
    });
  } catch (error) {
    console.error('List datasets failed:', error);
    res.status(500).json({ error: 'Failed to fetch imported datasets' });
  }
});

export default router;
