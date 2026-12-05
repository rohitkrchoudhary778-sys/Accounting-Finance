import { Request, Response, NextFunction } from 'express';
import { and, eq } from 'drizzle-orm';
import { adminAuth } from '../../lib/firebase-admin.ts';
import { db } from '../../db/index.ts';
import {
  auditLogs,
  notifications,
  organizationMembers,
  subscriptionPlans,
  users,
} from '../../db/schema.ts';

export type OrgRole =
  | 'SUPER_ADMIN'
  | 'ORG_OWNER'
  | 'ORG_ADMIN'
  | 'FINANCE_MANAGER'
  | 'ACCOUNTANT'
  | 'VIEWER';

export const ROLE_RANK: Record<OrgRole, number> = {
  VIEWER: 1,
  ACCOUNTANT: 2,
  FINANCE_MANAGER: 3,
  ORG_ADMIN: 4,
  ORG_OWNER: 5,
  SUPER_ADMIN: 6,
};

export interface DbUser {
  id: number;
  uid: string;
  email: string;
  fullName: string;
  avatarUrl: string | null;
  isSuperAdmin: boolean;
}

export interface AuthRequest extends Request {
  authUser?: DbUser;
  orgContext?: {
    organizationId: number;
    role: OrgRole;
  };
}

const DEFAULT_SUPER_ADMIN_EMAIL = (
  process.env.SUPER_ADMIN_EMAIL || 'rohitkrchoudhary778@gmail.com'
).toLowerCase();

export async function getOrCreateDbUser(params: {
  uid: string;
  email: string;
  fullName?: string;
  avatarUrl?: string;
}): Promise<DbUser> {
  const emailLower = params.email.toLowerCase();
  const shouldBeSuperAdmin = emailLower === DEFAULT_SUPER_ADMIN_EMAIL;

  try {
    const inserted = await db
      .insert(users)
      .values({
        uid: params.uid,
        email: emailLower,
        fullName: params.fullName || emailLower.split('@')[0],
        avatarUrl: params.avatarUrl || null,
        isSuperAdmin: shouldBeSuperAdmin,
      })
      .onConflictDoUpdate({
        target: users.uid,
        set: {
          email: emailLower,
          fullName: params.fullName || emailLower.split('@')[0],
          avatarUrl: params.avatarUrl || null,
          updatedAt: new Date(),
        },
      })
      .returning();

    const user = inserted[0];

    // Activate any pending organization invitations matching this user's email
    await db
      .update(organizationMembers)
      .set({
        userId: user.id,
        status: 'ACTIVE',
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(organizationMembers.invitedEmail, emailLower),
          eq(organizationMembers.status, 'INVITED')
        )
      );

    return {
      id: user.id,
      uid: user.uid,
      email: user.email,
      fullName: user.fullName,
      avatarUrl: user.avatarUrl,
      isSuperAdmin: user.isSuperAdmin || shouldBeSuperAdmin,
    };
  } catch (error) {
    console.error('Database user synchronization failed:', error);
    throw new Error('Authentication profile sync failed. Please retry.', { cause: error });
  }
}

export const requireAuth = async (req: AuthRequest, res: Response, next: NextFunction) => {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'Unauthorized: Missing authentication token' });
  }

  const token = authHeader.slice('Bearer '.length).trim();
  try {
    const decoded = await adminAuth.verifyIdToken(token);
    if (!decoded.email) {
      return res.status(401).json({ error: 'Unauthorized: Authenticated account requires an email address' });
    }
    const dbUser = await getOrCreateDbUser({
      uid: decoded.uid,
      email: decoded.email,
      fullName: decoded.name || '',
      avatarUrl: decoded.picture || undefined,
    });
    req.authUser = dbUser;
    next();
  } catch (error) {
    console.error('Firebase token verification error:', error);
    return res.status(401).json({ error: 'Unauthorized: Invalid or expired session token' });
  }
};

export function requireOrgRole(minRole: OrgRole) {
  return async (req: AuthRequest, res: Response, next: NextFunction) => {
    try {
      if (!req.authUser) {
        return res.status(401).json({ error: 'Unauthorized' });
      }
      const orgId = Number(req.params.orgId);
      if (!Number.isInteger(orgId) || orgId <= 0) {
        return res.status(400).json({ error: 'Invalid organization identifier' });
      }

      const [membership] = await db
        .select()
        .from(organizationMembers)
        .where(
          and(
            eq(organizationMembers.organizationId, orgId),
            eq(organizationMembers.userId, req.authUser.id),
            eq(organizationMembers.status, 'ACTIVE')
          )
        )
        .limit(1);

      if (!membership) {
        return res.status(403).json({
          error: 'Forbidden: You do not have access to this organization',
        });
      }

      const memberRole = membership.role as OrgRole;
      if ((ROLE_RANK[memberRole] ?? 0) < ROLE_RANK[minRole]) {
        return res.status(403).json({
          error: `Forbidden: Requires ${minRole} permission or higher`,
        });
      }

      req.orgContext = {
        organizationId: orgId,
        role: memberRole,
      };
      next();
    } catch (error) {
      console.error('Organization authorization check failed:', error);
      return res.status(500).json({ error: 'Failed to verify organization access' });
    }
  };
}

export const requireSuperAdmin = (req: AuthRequest, res: Response, next: NextFunction) => {
  if (!req.authUser?.isSuperAdmin) {
    return res.status(403).json({ error: 'Forbidden: Platform Super Admin privileges required' });
  }
  next();
};

export async function writeAuditLog(params: {
  organizationId: number | null;
  actorUserId: number | null;
  actorEmail: string;
  action: string;
  entityType: string;
  entityId?: string | number;
  summary: string;
  metadata?: Record<string, unknown>;
}) {
  try {
    await db.insert(auditLogs).values({
      organizationId: params.organizationId,
      actorUserId: params.actorUserId,
      actorEmail: params.actorEmail,
      action: params.action,
      entityType: params.entityType,
      entityId: params.entityId !== undefined ? String(params.entityId) : '',
      summary: params.summary,
      metadataJson: params.metadata ?? {},
    });
  } catch (err) {
    console.error('Audit log write failed:', err);
  }
}

export async function createNotification(params: {
  organizationId: number;
  userId: number;
  type: 'RECON_COMPLETED' | 'DISCREPANCY_ASSIGNED' | 'FOLLOW_UP_REMINDER' | 'BILLING_ALERT';
  title: string;
  message: string;
  linkPath?: string;
}) {
  try {
    await db.insert(notifications).values({
      organizationId: params.organizationId,
      userId: params.userId,
      type: params.type,
      title: params.title,
      message: params.message,
      linkPath: params.linkPath ?? 'dashboard',
    });
  } catch (err) {
    console.error('Notification creation failed:', err);
  }
}

export async function ensureDefaultSubscriptionPlans() {
  const existing = await db.select().from(subscriptionPlans);
  if (existing.length >= 3) return existing;

  const defaults = [
    {
      code: 'STARTER',
      name: 'Starter',
      audienceTagline: 'For growing SMEs & single-entity accounting teams',
      monthlyPriceInr: '999.00',
      annualPriceInr: '9990.00',
      maxCompanies: 2,
      maxUsers: 5,
      maxReconciliationsPerMonth: 25,
      featuresJson: [
        'Up to 2 Companies & 5 Team Members',
        '25 Reconciliations / month',
        'Excel, CSV & PDF Imports with Column Mapping',
        'Vendor & Customer Reconciliation',
        'Excel & PDF Audit Reports',
      ],
    },
    {
      code: 'PROFESSIONAL',
      name: 'Professional',
      audienceTagline: 'For multi-company finance departments & CA practices',
      monthlyPriceInr: '2499.00',
      annualPriceInr: '24990.00',
      maxCompanies: 10,
      maxUsers: 20,
      maxReconciliationsPerMonth: 150,
      featuresJson: [
        'Up to 10 Companies & 20 Team Members',
        '150 Reconciliations / month',
        'Vendor, Customer & Dedicated Bank BRS Engine',
        'Discrepancy Assignments, Comments & Proofs',
        'Optional AI Discrepancy Explanations & OCR',
      ],
    },
    {
      code: 'BUSINESS',
      name: 'Business',
      audienceTagline: 'For manufacturing groups, distributors & multi-branch networks',
      monthlyPriceInr: '4999.00',
      annualPriceInr: '49990.00',
      maxCompanies: 50,
      maxUsers: 100,
      maxReconciliationsPerMonth: 1000,
      featuresJson: [
        'Up to 50 Companies & 100 Team Members',
        '1,000 Reconciliations / month',
        'Full Branch & Intercompany Reconciliation Suite',
        'Full Audit Trail & 7-Year Data Retention Controls',
        'Priority Support & Custom Rule Presets',
      ],
    },
  ];

  for (const plan of defaults) {
    await db
      .insert(subscriptionPlans)
      .values(plan)
      .onConflictDoNothing({ target: subscriptionPlans.code });
  }

  return await db.select().from(subscriptionPlans);
}
