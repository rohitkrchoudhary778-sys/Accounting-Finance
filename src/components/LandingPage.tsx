import React, { useEffect, useState } from 'react';
import {
  ArrowRight,
  Building2,
  Check,
  ChevronDown,
  FileSpreadsheet,
  GitCompareArrows,
  Landmark,
  Lock,
  Scale,
  ShieldCheck,
} from 'lucide-react';
import { apiRequest } from '../lib/api';
import { formatCurrencyINR } from '../lib/format';
import type { SubscriptionPlanItem } from '../types/ledgerflow';

interface LandingPageProps {
  onStartAuth: () => void;
  authBusy: boolean;
}

const HERO_IMAGE_URL = '/src/assets/images/hero_finance_architecture_1796464976001.jpg';

const FAQS = [
  {
    q: 'Does LedgerFlow replace Tally Prime or Zoho Books?',
    a: 'No. LedgerFlow works alongside your existing accounting system. Export ledgers from Tally Prime, Zoho Books, Busy, SAP, or Excel and reconcile them against external vendor, customer, bank, and branch statements without changing your core ERP.',
  },
  {
    q: 'How does LedgerFlow prevent wrong automatic matches?',
    a: 'Only deterministic exact matches (exact reference/voucher and exact amount, or unique exact amount and date) are auto-confirmed. Tolerance matches, narration matches, partial payments, and consolidated settlements are always flagged as Proposed for mandatory accountant review.',
  },
  {
    q: 'Are original imported transactions ever overwritten?',
    a: 'Never. Imported ledger rows and external statement rows are stored immutably in PostgreSQL with exact NUMERIC(18,2) precision, SHA-256 file checksums, and preserved unrecognized columns. Every manual decision writes a timestamped audit trail record.',
  },
  {
    q: 'Can CA firms manage multiple client companies under one organization?',
    a: 'Yes. Each organization supports multiple companies with independent GSTIN, PAN, financial years, vendor/customer masters, and role-based access control across 6 granular roles—with strict tenant isolation.',
  },
  {
    q: 'Can we disable AI-assisted features for strict compliance policies?',
    a: 'Yes. AI discrepancy explanations, OCR extraction, and follow-up email drafting are strictly optional, read-only, and controlled by a single organization-level toggle in Settings.',
  },
];

export const LandingPage: React.FC<LandingPageProps> = ({ onStartAuth, authBusy }) => {
  const [plans, setPlans] = useState<SubscriptionPlanItem[]>([]);
  const [billingCycle, setBillingCycle] = useState<'MONTHLY' | 'ANNUAL'>('MONTHLY');
  const [openFaq, setOpenFaq] = useState<number | null>(0);
  const [imgFailed, setImgFailed] = useState(false);

  const [demoForm, setDemoForm] = useState({
    fullName: '',
    workEmail: '',
    companyName: '',
    phone: '',
    monthlyVolume: '500–2,500 entries / month',
    notes: '',
  });
  const [demoSubmitting, setDemoSubmitting] = useState(false);
  const [demoDone, setDemoDone] = useState(false);
  const [demoError, setDemoError] = useState('');

  useEffect(() => {
    apiRequest<{ plans: SubscriptionPlanItem[] }>('/api/public/plans', { skipAuth: true })
      .then((res) => setPlans(res.plans))
      .catch(() => {
        // Fallback rendered gracefully if DB hasn't been hit yet
      });
  }, []);

  const handleDemoSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setDemoError('');
    setDemoSubmitting(true);
    try {
      await apiRequest('/api/public/demo-request', {
        method: 'POST',
        body: demoForm,
        skipAuth: true,
      });
      setDemoDone(true);
    } catch (err) {
      setDemoError(err instanceof Error ? err.message : 'Unable to submit request.');
    } finally {
      setDemoSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      {/* Strict 3-Zone Top Bar Contract */}
      <header className="sticky top-0 z-30 bg-white/95 backdrop-blur border-b border-slate-200">
        <div className="max-w-7xl mx-auto px-6 h-16 flex items-center justify-between gap-8">
          <a
            href="#top"
            className="text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0"
            style={{ fontFamily: 'var(--font-display)' }}
          >
            LedgerFlow
          </a>

          <nav className="hidden md:flex items-center gap-8 text-sm font-medium text-slate-600">
            <a href="#workflow" className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0">
              How It Works
            </a>
            <a href="#modules" className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0">
              Workflows
            </a>
            <a href="#pricing" className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0">
              Pricing
            </a>
            <a href="#security" className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0">
              Security
            </a>
          </nav>

          <div className="shrink-0">
            <button
              type="button"
              onClick={onStartAuth}
              disabled={authBusy}
              className="px-4 py-2 text-sm font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60"
            >
              {authBusy ? 'Connecting...' : 'Start Free Trial'}
            </button>
          </div>
        </div>
      </header>

      {/* Hero Section */}
      <section id="top" className="bg-white border-b border-slate-200">
        <div className="max-w-7xl mx-auto px-6 py-16 lg:py-24 grid grid-cols-1 lg:grid-cols-12 gap-12 items-stretch">
          <div className="lg:col-span-6 flex flex-col justify-center">
            <p className="text-xs font-medium text-teal-700 tracking-normal mb-4">
              Built for Indian SMEs, Manufacturing, Distributors & CA Practices
            </p>
            <h1 className="text-4xl lg:text-[3.25rem] font-bold tracking-tight text-slate-900 leading-[1.1] text-balance mb-6">
              Stop Reconciling Manually. Start Closing Faster.
            </h1>
            <p className="text-base lg:text-lg text-slate-600 leading-relaxed max-w-xl mb-8">
              Automate vendor, customer, bank, and inter-branch reconciliation with deterministic
              integer-paisa matching, structured discrepancy tracking, and audit-ready Excel and PDF
              reports. Compatible with exports from Tally Prime, Zoho Books, and Excel.
            </p>

            <div className="flex flex-wrap items-center gap-4 mb-10">
              <button
                type="button"
                onClick={onStartAuth}
                disabled={authBusy}
                className="inline-flex items-center gap-2 px-6 py-3 text-sm font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60"
              >
                <span>{authBusy ? 'Signing in...' : 'Start Free Trial'}</span>
                <ArrowRight className="w-4 h-4" />
              </button>
              <a
                href="#demo"
                className="inline-flex items-center gap-2 px-6 py-3 text-sm font-semibold text-slate-800 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                Book a Demo
              </a>
              <button
                type="button"
                onClick={onStartAuth}
                className="text-sm font-medium text-slate-600 hover:text-slate-900 underline underline-offset-4 px-2 py-2 cursor-pointer whitespace-nowrap shrink-0"
              >
                Sign in with Google
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-slate-500 pt-6 border-t border-slate-100">
              <span>14-day free trial</span>
              <span aria-hidden="true">·</span>
              <span>Indian DD-MM-YYYY date engine</span>
              <span aria-hidden="true">·</span>
              <span>Exact paisa decimal arithmetic</span>
              <span aria-hidden="true">·</span>
              <span>Immutable source ledgers</span>
            </div>
          </div>

          <div className="lg:col-span-6 flex">
            <div className="w-full rounded-xl overflow-hidden border border-slate-200 bg-slate-900 flex flex-col">
              <div className="relative flex-1 min-h-[260px]">
                {!imgFailed ? (
                  <img
                    src={HERO_IMAGE_URL}
                    alt="Modern Indian corporate finance and audit office workspace"
                    referrerPolicy="no-referrer"
                    onError={() => setImgFailed(true)}
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <div className="w-full h-full bg-slate-900 flex items-center justify-center p-8 text-slate-300 text-sm">
                    Enterprise Financial Reconciliation Architecture
                  </div>
                )}
                <div className="absolute inset-0 bg-gradient-to-t from-slate-950/90 via-slate-950/30 to-transparent" />
                <div className="absolute bottom-0 inset-x-0 p-6 text-white">
                  <p className="text-xs text-slate-300 mb-1">Deterministic Weighted Matching Engine</p>
                  <p className="text-sm font-medium text-white">
                    6-tier invoice, voucher, tolerance, narration, partial & consolidated payment reconciliation with full audit trail.
                  </p>
                </div>
              </div>
              <div className="bg-slate-950 px-6 py-4 grid grid-cols-3 gap-4 border-t border-slate-800">
                <div>
                  <p className="text-xs text-slate-400">Precision</p>
                  <p className="text-sm font-mono tabular-nums text-white mt-0.5">NUMERIC(18,2)</p>
                </div>
                <div>
                  <p className="text-xs text-slate-400">Formats</p>
                  <p className="text-sm font-mono text-white mt-0.5">XLSX · CSV · PDF</p>
                </div>
                <div>
                  <p className="text-xs text-slate-400">Exports</p>
                  <p className="text-sm font-mono text-white mt-0.5">10 Audit Reports</p>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* How It Works */}
      <section id="workflow" className="max-w-7xl mx-auto px-6 py-20">
        <div className="max-w-2xl mb-12">
          <p className="text-xs font-medium text-teal-700 mb-2">End-to-End Reconciliation Flow</p>
          <h2 className="text-3xl font-bold tracking-tight text-slate-900 text-balance">
            From raw Tally or vendor exports to signed-off audit reports in four steps.
          </h2>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6">
          {[
            {
              num: '01.',
              title: 'Upload Books & Statements',
              desc: 'Ingest internal ledgers and external vendor, customer, bank, or branch files in XLSX, CSV, text PDF, or scanned PDF.',
            },
            {
              num: '02.',
              title: 'Map Columns & Validate',
              desc: 'Map non-standard headers like Vch No or Withdrawal Amt. Unrecognized columns are preserved and invalid dates are reported row-by-row.',
            },
            {
              num: '03.',
              title: 'Run Deterministic Matching',
              desc: 'Match invoices, vouchers, date tolerances, partial payments, and consolidated settlements with confidence scores and clear explanations.',
            },
            {
              num: '04.',
              title: 'Resolve & Export Reports',
              desc: 'Assign discrepancies, record review notes, attach proof documents, and export formatted Excel and PDF schedules.',
            },
          ].map((step) => (
            <div key={step.num} className="bg-white border border-slate-200 rounded-lg p-6">
              <p className="text-sm font-mono font-semibold text-teal-700 mb-3">{step.num}</p>
              <h3 className="text-base font-semibold text-slate-900 mb-2">{step.title}</h3>
              <p className="text-sm text-slate-600 leading-relaxed">{step.desc}</p>
            </div>
          ))}
        </div>
      </section>

      {/* Supported Accounting Workflows (Asymmetric Bento) */}
      <section id="modules" className="bg-white border-y border-slate-200">
        <div className="max-w-7xl mx-auto px-6 py-20">
          <div className="max-w-2xl mb-12">
            <p className="text-xs font-medium text-teal-700 mb-2">Specialized Reconciliation Modules</p>
            <h2 className="text-3xl font-bold tracking-tight text-slate-900 text-balance">
              Purpose-built workflows for every ledger on your trial balance.
            </h2>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            <div className="lg:col-span-2 bg-slate-50 border border-slate-200 rounded-lg p-7">
              <div className="flex items-center gap-3 mb-3">
                <Scale className="w-5 h-5 text-slate-900" />
                <h3 className="text-lg font-semibold text-slate-900">Vendor & Customer Reconciliation</h3>
              </div>
              <p className="text-sm text-slate-600 leading-relaxed mb-5">
                Maintain GSTIN-tagged vendor and customer masters with opening and closing balances.
                Automatically surface missing purchase invoices, duplicate billings, short payments
                caused by TDS deductions, unadjusted credit notes, and multi-invoice settlements.
              </p>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-4 pt-4 border-t border-slate-200 text-xs text-slate-700">
                <div>Mirror Dr/Cr polarity matching</div>
                <div>Duplicate & reversal flagging</div>
                <div>Approval-gated follow-up drafts</div>
              </div>
            </div>

            <div className="bg-slate-900 text-white rounded-lg p-7">
              <div className="flex items-center gap-3 mb-3">
                <Landmark className="w-5 h-5 text-teal-400" />
                <h3 className="text-lg font-semibold">Bank Reconciliation (BRS)</h3>
              </div>
              <p className="text-sm text-slate-300 leading-relaxed mb-5">
                Dedicated Cash Book vs Bank Statement schedule—never treated as a generic vendor
                comparison. Separates unpresented cheques, deposits in transit, bank charges, and
                interest credits automatically.
              </p>
              <p className="text-xs font-mono text-teal-300">
                Cash Book + Unpresented - Deposits - Charges = Passbook
              </p>
            </div>

            <div className="bg-slate-50 border border-slate-200 rounded-lg p-7">
              <div className="flex items-center gap-3 mb-3">
                <Building2 className="w-5 h-5 text-slate-900" />
                <h3 className="text-lg font-semibold text-slate-900">Branch & Intercompany</h3>
              </div>
              <p className="text-sm text-slate-600 leading-relaxed">
                Reconcile Head Office against plant and depot ledgers, flag goods-in-transit stock
                transfers, and generate consolidated branch-wise variance summaries.
              </p>
            </div>

            <div className="bg-slate-50 border border-slate-200 rounded-lg p-7">
              <div className="flex items-center gap-3 mb-3">
                <GitCompareArrows className="w-5 h-5 text-slate-900" />
                <h3 className="text-lg font-semibold text-slate-900">10-Category Discrepancy Tracker</h3>
              </div>
              <p className="text-sm text-slate-600 leading-relaxed">
                Assign variances to accountants, schedule follow-up dates, attach voucher PDFs,
                log comments, and track resolution status from Open through Resolved or Reopened.
              </p>
            </div>

            <div className="bg-slate-50 border border-slate-200 rounded-lg p-7">
              <div className="flex items-center gap-3 mb-3">
                <FileSpreadsheet className="w-5 h-5 text-slate-900" />
                <h3 className="text-lg font-semibold text-slate-900">10 Formatted Excel & PDF Reports</h3>
              </div>
              <p className="text-sm text-slate-600 leading-relaxed">
                Download audit-ready Excel workbooks with Indian currency formatting and auto-filters,
                or formal printable PDFs stamped with company GSTIN, FY, and opening/closing balances.
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* Pricing Section */}
      <section id="pricing" className="max-w-7xl mx-auto px-6 py-20">
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-6 mb-12">
          <div className="max-w-xl">
            <p className="text-xs font-medium text-teal-700 mb-2">Transparent INR Pricing</p>
            <h2 className="text-3xl font-bold tracking-tight text-slate-900 text-balance">
              Simple monthly or annual plans built for Indian finance teams.
            </h2>
          </div>

          <div className="inline-flex items-center p-1 bg-slate-200/80 rounded-lg self-start">
            <button
              type="button"
              onClick={() => setBillingCycle('MONTHLY')}
              className={`px-4 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                billingCycle === 'MONTHLY'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Monthly Billing
            </button>
            <button
              type="button"
              onClick={() => setBillingCycle('ANNUAL')}
              className={`px-4 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                billingCycle === 'ANNUAL'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Annual (2 Months Free)
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
          {(plans.length
            ? plans
            : [
                {
                  id: 1,
                  code: 'STARTER' as const,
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
                  isActive: true,
                },
                {
                  id: 2,
                  code: 'PROFESSIONAL' as const,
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
                  isActive: true,
                },
                {
                  id: 3,
                  code: 'BUSINESS' as const,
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
                  isActive: true,
                },
              ]
          ).map((plan) => {
            const isPro = plan.code === 'PROFESSIONAL';
            const price = billingCycle === 'ANNUAL' ? plan.annualPriceInr : plan.monthlyPriceInr;
            return (
              <div
                key={plan.code}
                className={`rounded-lg p-7 flex flex-col justify-between ${
                  isPro
                    ? 'bg-slate-900 text-white border border-slate-900'
                    : 'bg-white text-slate-900 border border-slate-200'
                }`}
              >
                <div>
                  <p className={`text-xs font-medium mb-1 ${isPro ? 'text-teal-300' : 'text-teal-700'}`}>
                    {plan.audienceTagline}
                  </p>
                  <h3 className="text-xl font-bold mb-4">{plan.name}</h3>
                  <div className="flex items-baseline gap-1.5 mb-6">
                    <span className="text-3xl font-bold font-mono tabular-nums">
                      {formatCurrencyINR(price).replace('.00', '')}
                    </span>
                    <span className={`text-xs ${isPro ? 'text-slate-400' : 'text-slate-500'}`}>
                      /{billingCycle === 'ANNUAL' ? 'year' : 'month'}
                    </span>
                  </div>

                  <div
                    className={`grid grid-cols-3 gap-2 py-3 mb-6 border-y text-xs font-mono tabular-nums ${
                      isPro ? 'border-slate-800 text-slate-300' : 'border-slate-100 text-slate-600'
                    }`}
                  >
                    <div>{plan.maxCompanies} Cos</div>
                    <div>{plan.maxUsers} Users</div>
                    <div>{plan.maxReconciliationsPerMonth}/mo</div>
                  </div>

                  <ul className="space-y-3 mb-8 text-sm">
                    {plan.featuresJson.map((f) => (
                      <li key={f} className="flex items-start gap-2.5">
                        <Check
                          className={`w-4 h-4 shrink-0 mt-0.5 ${isPro ? 'text-teal-400' : 'text-teal-700'}`}
                        />
                        <span className={isPro ? 'text-slate-200' : 'text-slate-700'}>{f}</span>
                      </li>
                    ))}
                  </ul>
                </div>

                <button
                  type="button"
                  onClick={onStartAuth}
                  className={`w-full py-2.5 px-4 rounded-lg text-sm font-semibold transition-colors cursor-pointer ${
                    isPro
                      ? 'bg-teal-600 hover:bg-teal-500 text-white'
                      : 'bg-slate-900 hover:bg-slate-800 text-white'
                  }`}
                >
                  Start 14-Day Free Trial
                </button>
              </div>
            );
          })}
        </div>
      </section>

      {/* Security & Architecture */}
      <section id="security" className="bg-slate-900 text-white border-y border-slate-800">
        <div className="max-w-7xl mx-auto px-6 py-20 grid grid-cols-1 lg:grid-cols-12 gap-12">
          <div className="lg:col-span-5">
            <p className="text-xs font-medium text-teal-400 mb-2">Security & Accounting Integrity</p>
            <h2 className="text-3xl font-bold tracking-tight text-balance mb-4">
              Engineered for strict tenant isolation and statutory auditability.
            </h2>
            <p className="text-sm text-slate-300 leading-relaxed">
              Every organization operates within an isolated PostgreSQL tenancy boundary. Source
              files are checksummed, imported transactions remain immutable, and Razorpay billing
              entitlements are verified exclusively through server-side HMAC-SHA256 signatures.
            </p>
          </div>
          <div className="lg:col-span-7 grid grid-cols-1 sm:grid-cols-2 gap-6">
            {[
              {
                icon: Lock,
                title: 'Tenant-Level Data Isolation',
                desc: 'Every query enforces server-verified authentication and active organization membership across 6 RBAC roles.',
              },
              {
                icon: ShieldCheck,
                title: 'Immutable Source Ledgers',
                desc: 'Original imported ledger and statement rows are never modified. Manual match decisions live in an auditable review layer.',
              },
              {
                icon: Scale,
                title: 'Zero Floating-Point Drift',
                desc: 'All totals, tolerances, and BRS balances compute in exact integer paisa backed by PostgreSQL NUMERIC(18,2).',
              },
              {
                icon: FileSpreadsheet,
                title: 'Indian Retention & AI Controls',
                desc: 'Configurable 7-year statutory retention policy and an organization-level kill switch for optional AI assistance.',
              },
            ].map((item) => (
              <div key={item.title} className="border border-slate-800 rounded-lg p-5 bg-slate-950/60">
                <item.icon className="w-5 h-5 text-teal-400 mb-3" />
                <h3 className="text-sm font-semibold text-white mb-1.5">{item.title}</h3>
                <p className="text-xs text-slate-400 leading-relaxed">{item.desc}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* FAQ + Demo Request */}
      <section id="demo" className="max-w-7xl mx-auto px-6 py-20 grid grid-cols-1 lg:grid-cols-12 gap-12">
        <div className="lg:col-span-6">
          <p className="text-xs font-medium text-teal-700 mb-2">Frequently Asked Questions</p>
          <h2 className="text-2xl font-bold tracking-tight text-slate-900 mb-6">
            Questions from finance leaders and CA firms
          </h2>
          <div className="divide-y divide-slate-200 border-y border-slate-200 bg-white rounded-lg">
            {FAQS.map((item, idx) => (
              <div key={item.q} className="px-5 py-4">
                <button
                  type="button"
                  onClick={() => setOpenFaq(openFaq === idx ? null : idx)}
                  className="w-full flex items-center justify-between gap-4 text-left text-sm font-semibold text-slate-900 cursor-pointer"
                >
                  <span>{item.q}</span>
                  <ChevronDown
                    className={`w-4 h-4 text-slate-500 shrink-0 transition-transform ${
                      openFaq === idx ? 'rotate-180' : ''
                    }`}
                  />
                </button>
                {openFaq === idx && (
                  <p className="text-sm text-slate-600 leading-relaxed mt-3">{item.a}</p>
                )}
              </div>
            ))}
          </div>
        </div>

        <div className="lg:col-span-6">
          <div className="bg-white border border-slate-200 rounded-lg p-7">
            <p className="text-xs font-medium text-teal-700 mb-1">Walkthrough & Onboarding</p>
            <h2 className="text-2xl font-bold tracking-tight text-slate-900 mb-2">Book a Demo</h2>
            <p className="text-sm text-slate-600 mb-6">
              Share your monthly statement volume and accounting stack. Our team will walk through
              vendor, customer, bank, and branch reconciliation on your format.
            </p>

            {demoDone ? (
              <div className="p-6 bg-teal-50 border border-teal-200 rounded-lg">
                <p className="text-sm font-semibold text-teal-900 mb-1">Demo request received</p>
                <p className="text-sm text-teal-800 mb-4">
                  Thank you, {demoForm.fullName}. Your inquiry for {demoForm.companyName} has been
                  recorded. You can also start exploring LedgerFlow immediately with a 14-day free trial.
                </p>
                <button
                  type="button"
                  onClick={onStartAuth}
                  className="px-4 py-2 text-sm font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg cursor-pointer"
                >
                  Launch Free Trial Now
                </button>
              </div>
            ) : (
              <form onSubmit={handleDemoSubmit} className="space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Full Name *</label>
                    <input
                      type="text"
                      required
                      value={demoForm.fullName}
                      onChange={(e) => setDemoForm({ ...demoForm, fullName: e.target.value })}
                      placeholder="Rajesh Kulkarni"
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Work Email *</label>
                    <input
                      type="email"
                      required
                      value={demoForm.workEmail}
                      onChange={(e) => setDemoForm({ ...demoForm, workEmail: e.target.value })}
                      placeholder="finance@company.in"
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Company / Firm Name *</label>
                    <input
                      type="text"
                      required
                      value={demoForm.companyName}
                      onChange={(e) => setDemoForm({ ...demoForm, companyName: e.target.value })}
                      placeholder="Apex Precision Engineering Pvt Ltd"
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Phone</label>
                    <input
                      type="tel"
                      value={demoForm.phone}
                      onChange={(e) => setDemoForm({ ...demoForm, phone: e.target.value })}
                      placeholder="+91 98200 00000"
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Monthly Transaction Volume</label>
                  <select
                    value={demoForm.monthlyVolume}
                    onChange={(e) => setDemoForm({ ...demoForm, monthlyVolume: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-teal-600"
                  >
                    <option>Under 500 entries / month</option>
                    <option>500–2,500 entries / month</option>
                    <option>2,500–15,000 entries / month</option>
                    <option>15,000+ entries / month (Multi-branch / CA Firm)</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Accounting Stack & Notes</label>
                  <textarea
                    rows={3}
                    value={demoForm.notes}
                    onChange={(e) => setDemoForm({ ...demoForm, notes: e.target.value })}
                    placeholder="e.g., Tally Prime exports, 45 monthly vendor reconciliations, 3 bank accounts"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600"
                  />
                </div>

                {demoError && <p className="text-xs text-red-700">{demoError}</p>}

                <button
                  type="submit"
                  disabled={demoSubmitting}
                  className="w-full py-2.5 px-4 text-sm font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors cursor-pointer disabled:opacity-60"
                >
                  {demoSubmitting ? 'Submitting...' : 'Request Demo'}
                </button>
              </form>
            )}
          </div>
        </div>
      </section>

      {/* Quiet Footer */}
      <footer className="bg-white border-t border-slate-200">
        <div className="max-w-7xl mx-auto px-6 py-8 flex flex-col sm:flex-row items-center justify-between gap-4 text-xs text-slate-500">
          <div className="font-semibold text-slate-900">LedgerFlow</div>
          <div className="flex items-center gap-6">
            <a href="#workflow" className="hover:text-slate-900">How It Works</a>
            <a href="#modules" className="hover:text-slate-900">Workflows</a>
            <a href="#pricing" className="hover:text-slate-900">Pricing</a>
            <a href="#security" className="hover:text-slate-900">Security</a>
          </div>
          <div>© {new Date().getFullYear()} LedgerFlow Technologies. All rights reserved.</div>
        </div>
      </footer>
    </div>
  );
};
