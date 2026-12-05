import { Router, Request } from 'express';
import { and, count, desc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../../db/index.ts';
import {
  auditLogs,
  demoRequests,
  organizationMembers,
  organizations,
  payments,
  reconciliationJobs,
  subscriptionPlans,
  subscriptions,
  users,
} from '../../db/schema.ts';
import {
  AuthRequest,
  createNotification,
  ensureDefaultSubscriptionPlans,
  requireAuth,
  requireOrgRole,
  requireSuperAdmin,
  writeAuditLog,
} from '../middleware/auth.ts';
import {
  createRazorpayOrder,
  isRazorpayConfigured,
  verifyRazorpayPaymentSignature,
  verifyRazorpayWebhookSignature,
} from '../services/razorpayService.ts';
import { paisaToNumericString, parseToPaisa, sumPaisa } from '../accounting/money.ts';

const router = Router();

// Public Subscription Plans
router.get('/public/plans', async (_req, res) => {
  try {
    const plans = await ensureDefaultSubscriptionPlans();
    res.json({ plans: plans.filter((p) => p.isActive) });
  } catch (error) {
    console.error('Fetch public plans failed:', error);
    res.status(500).json({ error: 'Failed to fetch subscription plans' });
  }
});

// Public Demo Request Submission
router.post('/public/demo-request', async (req, res) => {
  try {
    const schema = z.object({
      fullName: z.string().min(2).max(120),
      workEmail: z.string().email(),
      companyName: z.string().min(2).max(150),
      phone: z.string().max(30).optional().default(''),
      monthlyVolume: z.string().max(80).optional().default(''),
      notes: z.string().max(1000).optional().default(''),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Please complete all required contact fields with a valid work email.' });
    }

    const [created] = await db.insert(demoRequests).values(parsed.data).returning();
    res.status(201).json({ demoRequest: created });
  } catch (error) {
    console.error('Demo request insert failed:', error);
    res.status(500).json({ error: 'Failed to submit demo request' });
  }
});

// Organization Billing Overview
router.get('/organizations/:orgId/billing', requireAuth, requireOrgRole('VIEWER'), async (req: AuthRequest, res) => {
  try {
    const orgId = req.orgContext!.organizationId;
    const plans = await ensureDefaultSubscriptionPlans();
    const [sub] = await db
      .select()
      .from(subscriptions)
      .where(eq(subscriptions.organizationId, orgId))
      .limit(1);
    const history = await db
      .select()
      .from(payments)
      .where(eq(payments.organizationId, orgId))
      .orderBy(desc(payments.createdAt));

    res.json({
      subscription: sub ?? null,
      plans: plans.filter((p) => p.isActive),
      payments: history,
      razorpayConfigured: isRazorpayConfigured(),
    });
  } catch (error) {
    console.error('Billing overview failed:', error);
    res.status(500).json({ error: 'Failed to fetch billing details' });
  }
});

// Create Razorpay Checkout Order (Server-Side Price Resolution — Never Trust Client Price)
router.post('/organizations/:orgId/billing/checkout', requireAuth, requireOrgRole('ORG_ADMIN'), async (req: AuthRequest, res) => {
  try {
    const schema = z.object({
      planCode: z.enum(['STARTER', 'PROFESSIONAL', 'BUSINESS']),
      billingCycle: z.enum(['MONTHLY', 'ANNUAL']),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Invalid plan or billing cycle' });

    const orgId = req.orgContext!.organizationId;
    const [plan] = await db
      .select()
      .from(subscriptionPlans)
      .where(eq(subscriptionPlans.code, parsed.data.planCode))
      .limit(1);
    if (!plan) return res.status(404).json({ error: 'Subscription plan not found' });

    const [sub] = await db
      .select()
      .from(subscriptions)
      .where(eq(subscriptions.organizationId, orgId))
      .limit(1);
    if (!sub) return res.status(404).json({ error: 'Organization subscription record missing' });

    const amountStr = parsed.data.billingCycle === 'ANNUAL' ? plan.annualPriceInr : plan.monthlyPriceInr;
    const amountPaisa = Number(parseToPaisa(amountStr));
    const invoiceNumber = `LF-${orgId}-${Date.now().toString(36).toUpperCase()}`;

    const rzpOrder = await createRazorpayOrder({
      amountPaisa,
      receipt: invoiceNumber,
      notes: {
        organizationId: String(orgId),
        planCode: plan.code,
        billingCycle: parsed.data.billingCycle,
      },
    });

    const [payment] = await db
      .insert(payments)
      .values({
        organizationId: orgId,
        subscriptionId: sub.id,
        invoiceNumber,
        planCode: plan.code,
        billingCycle: parsed.data.billingCycle,
        amountInr: amountStr,
        currency: 'INR',
        status: 'CREATED',
        razorpayOrderId: rzpOrder.orderId || null,
        razorpaySignatureVerified: false,
      })
      .returning();

    res.status(201).json({
      payment,
      razorpay: rzpOrder,
      message:
        rzpOrder.mode === 'UNCONFIGURED'
          ? 'Invoice created. Configure RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET, and RAZORPAY_WEBHOOK_SECRET in server secrets to accept live Razorpay checkout and webhook activation.'
          : 'Razorpay order created. Complete checkout to verify payment via server signature.',
    });
  } catch (error) {
    console.error('Billing checkout failed:', error);
    res.status(500).json({ error: error instanceof Error ? error.message : 'Checkout initiation failed' });
  }
});

// Verify Razorpay Payment Signature Server-Side (Never grant paid entitlements without HMAC verification)
router.post('/organizations/:orgId/billing/verify-payment', requireAuth, requireOrgRole('ORG_ADMIN'), async (req: AuthRequest, res) => {
  try {
    const schema = z.object({
      razorpayOrderId: z.string().min(4),
      razorpayPaymentId: z.string().min(4),
      razorpaySignature: z.string().min(16),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Missing Razorpay verification parameters' });

    const valid = verifyRazorpayPaymentSignature({
      orderId: parsed.data.razorpayOrderId,
      paymentId: parsed.data.razorpayPaymentId,
      signature: parsed.data.razorpaySignature,
    });

    if (!valid) {
      return res.status(400).json({ error: 'Razorpay signature verification failed. Subscription was not activated.' });
    }

    const orgId = req.orgContext!.organizationId;
    const [payment] = await db
      .select()
      .from(payments)
      .where(and(eq(payments.razorpayOrderId, parsed.data.razorpayOrderId), eq(payments.organizationId, orgId)))
      .limit(1);
    if (!payment) return res.status(404).json({ error: 'Matching payment order not found' });

    const now = new Date();
    const durationDays = payment.billingCycle === 'ANNUAL' ? 365 : 30;
    const periodEnd = new Date(now.getTime() + durationDays * 86400000);

    await db.transaction(async (tx) => {
      await tx
        .update(payments)
        .set({
          status: 'PAID',
          razorpayPaymentId: parsed.data.razorpayPaymentId,
          razorpaySignatureVerified: true,
          paidAt: now,
        })
        .where(eq(payments.id, payment.id));

      await tx
        .update(subscriptions)
        .set({
          planCode: payment.planCode,
          billingCycle: payment.billingCycle,
          status: 'ACTIVE',
          currentPeriodStart: now,
          currentPeriodEnd: periodEnd,
          cancelAtPeriodEnd: false,
          updatedAt: now,
        })
        .where(eq(subscriptions.id, payment.subscriptionId));
    });

    await writeAuditLog({
      organizationId: orgId,
      actorUserId: req.authUser!.id,
      actorEmail: req.authUser!.email,
      action: 'SUBSCRIPTION_ACTIVATED',
      entityType: 'subscription',
      entityId: payment.subscriptionId,
      summary: `Verified Razorpay payment ${parsed.data.razorpayPaymentId} and activated ${payment.planCode} (${payment.billingCycle})`,
    });

    res.json({ verified: true, planCode: payment.planCode, status: 'ACTIVE' });
  } catch (error) {
    console.error('Payment verification error:', error);
    res.status(500).json({ error: 'Payment verification failed' });
  }
});

// Cancel or Resume Subscription Renewal
router.post('/organizations/:orgId/billing/cancel', requireAuth, requireOrgRole('ORG_OWNER'), async (req: AuthRequest, res) => {
  try {
    const orgId = req.orgContext!.organizationId;
    const cancel = req.body.cancel !== false;
    const [updated] = await db
      .update(subscriptions)
      .set({
        cancelAtPeriodEnd: cancel,
        status: cancel ? 'CANCELLED' : 'ACTIVE',
        updatedAt: new Date(),
      })
      .where(eq(subscriptions.organizationId, orgId))
      .returning();

    if (!updated) return res.status(404).json({ error: 'Subscription not found' });

    await createNotification({
      organizationId: orgId,
      userId: req.authUser!.id,
      type: 'BILLING_ALERT',
      title: cancel ? 'Subscription Cancellation Scheduled' : 'Subscription Reactivated',
      message: cancel
        ? `Your ${updated.planCode} plan will not auto-renew after the current billing period.`
        : `Auto-renewal has been restored for your ${updated.planCode} plan.`,
      linkPath: 'billing',
    });

    res.json({ subscription: updated });
  } catch (error) {
    console.error('Cancel subscription failed:', error);
    res.status(500).json({ error: 'Failed to update subscription status' });
  }
});

// Razorpay Server-Side Webhook Endpoint (HMAC-SHA256 Verified)
router.post('/webhooks/razorpay', async (req: Request & { rawBody?: Buffer }, res) => {
  try {
    const signature = String(req.headers['x-razorpay-signature'] || '');
    const rawBody = req.rawBody || Buffer.from(JSON.stringify(req.body ?? {}));

    const valid = verifyRazorpayWebhookSignature({ rawBody, signature });
    if (!valid) {
      return res.status(401).json({ error: 'Invalid Razorpay webhook signature' });
    }

    const event = req.body as {
      event?: string;
      payload?: {
        payment?: {
          entity?: {
            id?: string;
            order_id?: string;
            status?: string;
          };
        };
      };
    };

    const eventType = event.event || '';
    const paymentEntity = event.payload?.payment?.entity;

    if (eventType === 'payment.captured' && paymentEntity?.order_id) {
      const [payment] = await db
        .select()
        .from(payments)
        .where(eq(payments.razorpayOrderId, paymentEntity.order_id))
        .limit(1);

      if (payment && payment.status !== 'PAID') {
        const now = new Date();
        const periodEnd = new Date(now.getTime() + (payment.billingCycle === 'ANNUAL' ? 365 : 30) * 86400000);
        await db.transaction(async (tx) => {
          await tx
            .update(payments)
            .set({
              status: 'PAID',
              razorpayPaymentId: paymentEntity.id || null,
              razorpaySignatureVerified: true,
              webhookEventId: eventType,
              paidAt: now,
            })
            .where(eq(payments.id, payment.id));

          await tx
            .update(subscriptions)
            .set({
              planCode: payment.planCode,
              billingCycle: payment.billingCycle,
              status: 'ACTIVE',
              currentPeriodStart: now,
              currentPeriodEnd: periodEnd,
              updatedAt: now,
            })
            .where(eq(subscriptions.id, payment.subscriptionId));
        });
      }
    } else if (eventType === 'payment.failed' && paymentEntity?.order_id) {
      await db
        .update(payments)
        .set({ status: 'FAILED', webhookEventId: eventType })
        .where(eq(payments.razorpayOrderId, paymentEntity.order_id));
    }

    res.json({ received: true });
  } catch (error) {
    console.error('Razorpay webhook error:', error);
    res.status(500).json({ error: 'Webhook processing failed' });
  }
});

// ================= SUPER ADMIN PANEL (ISOLATED FROM CUSTOMER ACCOUNTING LEDGERS) =================

router.get('/admin/overview', requireAuth, requireSuperAdmin, async (_req, res) => {
  try {
    const [orgCountRows, userCountRows, allSubs, allPlans, jobCountRows, demoCountRows] = await Promise.all([
      db.select({ c: count() }).from(organizations),
      db.select({ c: count() }).from(users),
      db.select().from(subscriptions),
      ensureDefaultSubscriptionPlans(),
      db.select({ c: count() }).from(reconciliationJobs),
      db.select({ c: count() }).from(demoRequests),
    ]);

    const planPriceMap = new Map(allPlans.map((p) => [p.code, p]));
    const activeSubs = allSubs.filter((s) => s.status === 'ACTIVE');
    const trialingSubs = allSubs.filter((s) => s.status === 'TRIALING');
    const cancelledSubs = allSubs.filter((s) => s.status === 'CANCELLED');

    const mrrPaisa = sumPaisa(
      activeSubs.map((s) => {
        const plan = planPriceMap.get(s.planCode);
        if (!plan) return 0n;
        if (s.billingCycle === 'ANNUAL') {
          return parseToPaisa(plan.annualPriceInr) / 12n;
        }
        return parseToPaisa(plan.monthlyPriceInr);
      })
    );

    res.json({
      metrics: {
        totalOrganizations: Number(orgCountRows[0]?.c ?? 0),
        totalUsers: Number(userCountRows[0]?.c ?? 0),
        activeSubscriptions: activeSubs.length,
        trialingSubscriptions: trialingSubs.length,
        cancelledSubscriptions: cancelledSubs.length,
        monthlyRecurringRevenueInr: paisaToNumericString(mrrPaisa),
        totalReconciliationsProcessed: Number(jobCountRows[0]?.c ?? 0),
        totalDemoRequests: Number(demoCountRows[0]?.c ?? 0),
      },
      systemHealth: {
        databaseConnected: true,
        aiServiceConfigured: Boolean(process.env.GEMINI_API_KEY),
        razorpayConfigured: isRazorpayConfigured(),
        uptimeSeconds: Math.round(process.uptime()),
      },
    });
  } catch (error) {
    console.error('Admin overview failed:', error);
    res.status(500).json({ error: 'Failed to load platform overview' });
  }
});

router.get('/admin/organizations', requireAuth, requireSuperAdmin, async (_req, res) => {
  try {
    const [orgs, subs, members] = await Promise.all([
      db.select().from(organizations).orderBy(desc(organizations.createdAt)),
      db.select().from(subscriptions),
      db.select().from(organizationMembers),
    ]);
    const subMap = new Map(subs.map((s) => [s.organizationId, s]));

    res.json({
      organizations: orgs.map((o) => ({
        id: o.id,
        name: o.name,
        slug: o.slug,
        currency: o.currency,
        aiEnabled: o.aiEnabled,
        dataRetentionDays: o.dataRetentionDays,
        memberCount: members.filter((m) => m.organizationId === o.id && m.status === 'ACTIVE').length,
        planCode: subMap.get(o.id)?.planCode ?? 'NONE',
        subscriptionStatus: subMap.get(o.id)?.status ?? 'NONE',
        createdAt: o.createdAt,
      })),
    });
  } catch (error) {
    console.error('Admin orgs failed:', error);
    res.status(500).json({ error: 'Failed to load organizations' });
  }
});

router.get('/admin/users', requireAuth, requireSuperAdmin, async (_req, res) => {
  try {
    const allUsers = await db
      .select({
        id: users.id,
        email: users.email,
        fullName: users.fullName,
        isSuperAdmin: users.isSuperAdmin,
        createdAt: users.createdAt,
      })
      .from(users)
      .orderBy(desc(users.createdAt))
      .limit(200);
    res.json({ users: allUsers });
  } catch (error) {
    console.error('Admin users failed:', error);
    res.status(500).json({ error: 'Failed to load platform users' });
  }
});

router.get('/admin/plans', requireAuth, requireSuperAdmin, async (_req, res) => {
  try {
    const plans = await ensureDefaultSubscriptionPlans();
    res.json({ plans });
  } catch (error) {
    console.error('Admin plans failed:', error);
    res.status(500).json({ error: 'Failed to load plans' });
  }
});

router.patch('/admin/plans/:code', requireAuth, requireSuperAdmin, async (req: AuthRequest, res) => {
  try {
    const schema = z.object({
      monthlyPriceInr: z.string().optional(),
      annualPriceInr: z.string().optional(),
      maxCompanies: z.number().int().positive().optional(),
      maxUsers: z.number().int().positive().optional(),
      maxReconciliationsPerMonth: z.number().int().positive().optional(),
      isActive: z.boolean().optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Invalid plan update' });

    const code = req.params.code.toUpperCase();
    const updateData: Record<string, unknown> = { ...parsed.data, updatedAt: new Date() };
    if (parsed.data.monthlyPriceInr) {
      updateData.monthlyPriceInr = paisaToNumericString(parseToPaisa(parsed.data.monthlyPriceInr));
    }
    if (parsed.data.annualPriceInr) {
      updateData.annualPriceInr = paisaToNumericString(parseToPaisa(parsed.data.annualPriceInr));
    }

    const [updated] = await db
      .update(subscriptionPlans)
      .set(updateData)
      .where(eq(subscriptionPlans.code, code))
      .returning();

    if (!updated) return res.status(404).json({ error: 'Plan not found' });

    await writeAuditLog({
      organizationId: null,
      actorUserId: req.authUser!.id,
      actorEmail: req.authUser!.email,
      action: 'PLAN_CONFIG_UPDATED',
      entityType: 'subscription_plan',
      entityId: code,
      summary: `Super Admin updated plan ${code} pricing/limits`,
      metadata: parsed.data,
    });

    res.json({ plan: updated });
  } catch (error) {
    console.error('Admin plan update failed:', error);
    res.status(500).json({ error: 'Failed to update subscription plan' });
  }
});

router.get('/admin/audit-logs', requireAuth, requireSuperAdmin, async (_req, res) => {
  try {
    const logs = await db.select().from(auditLogs).orderBy(desc(auditLogs.createdAt)).limit(100);
    res.json({ auditLogs: logs });
  } catch (error) {
    console.error('Admin audit logs failed:', error);
    res.status(500).json({ error: 'Failed to fetch platform audit logs' });
  }
});

export default router;
