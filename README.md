# LedgerFlow — Automated Financial Ledger Reconciliation SaaS

LedgerFlow is a multi-tenant financial reconciliation platform built for Indian SMEs, manufacturing companies, distributors, and Chartered Accountant (CA) firms. It automates reconciliation across **Vendor Ledgers**, **Customer Ledgers**, **Bank Reconciliation Statements (BRS)**, and **Branch / Intercompany Accounts** from Tally Prime, Zoho Books, Excel (`.xlsx`), CSV, and PDF statement exports.

---

## Architecture Overview

- **Frontend**: React 19 + TypeScript + Vite + Tailwind CSS + Recharts
- **Backend**: Node.js + Express + TypeScript (`server.ts`)
- **Database**: PostgreSQL (Cloud SQL) via Drizzle ORM (`src/db/schema.ts`, 25 normalized tables with strict `organization_id` tenant scoping and `NUMERIC(18,2)` monetary columns)
- **Authentication & RBAC**: Firebase Authentication (Google Sign-In) with server-verified Bearer ID tokens and 6-tier role hierarchy (`SUPER_ADMIN`, `ORG_OWNER`, `ORG_ADMIN`, `FINANCE_MANAGER`, `ACCOUNTANT`, `VIEWER`)
- **Financial Precision**: Exact integer-paisa (`bigint`, 1 INR = 100 paisa) arithmetic — zero floating-point drift
- **Optional AI Assistance**: Server-side Gemini (`@google/genai`) for scanned statement OCR, discrepancy explanations, follow-up email drafts, and executive summaries, governed by an organization-level toggle (AI never mutates accounting records)
- **Billing**: Razorpay server-side order creation and `timingSafeEqual` HMAC-SHA256 payment & webhook verification

---

## Local Setup & Commands

### Prerequisites
- Node.js 22+
- PostgreSQL 15+ (or provisioned Google Cloud SQL PostgreSQL)
- Firebase Auth environment variables (`VITE_FIREBASE_API_KEY`, `VITE_FIREBASE_AUTH_DOMAIN`, `VITE_FIREBASE_PROJECT_ID`, `FIREBASE_PROJECT_ID`)

### Commands
```bash
# Install dependencies
npm install

# Run automated accounting, parser, reconciliation, BRS, and security tests
npm test

# Start development server (Express API + Vite middleware on port 3000)
npm run dev

# Build production frontend bundle
npm run build

# Run TypeScript type check
npm run lint

# Start production server
npm start
```

### Docker Deployment
```bash
docker compose up --build -d
```

---

## Environment Variables

Configure these in your runtime environment (see `.env.example` for template):

| Variable | Required | Description |
| --- | --- | --- |
| `SQL_HOST` | Yes | PostgreSQL hostname or Cloud SQL socket/IP |
| `SQL_USER` | Yes | PostgreSQL username |
| `SQL_PASSWORD` | Yes | PostgreSQL password |
| `SQL_DB_NAME` | Yes | PostgreSQL database name |
| `GEMINI_API_KEY` | Optional | Enables optional AI OCR, discrepancy explanations, and email drafting |
| `RAZORPAY_KEY_ID` | Optional | Razorpay API Key ID for live INR subscription checkout |
| `RAZORPAY_KEY_SECRET` | Optional | Razorpay Key Secret for order creation and payment signature HMAC |
| `RAZORPAY_WEBHOOK_SECRET` | Optional | Razorpay Webhook Secret for `/api/webhooks/razorpay` verification |
| `SUPER_ADMIN_EMAIL` | Optional | Initial platform super administrator email |

---

## Core REST API Reference

All workspace routes require `Authorization: Bearer <Firebase ID Token>` and enforce tenant membership + minimum role via `requireOrgRole`.

### Public & Auth
- `GET /api/health` — Health check
- `GET /api/plans` — Public INR subscription plans (`Starter`, `Professional`, `Business`)
- `POST /api/public/demo-requests` — Store book-a-demo inquiries
- `GET /api/me` — Current authenticated user, organization memberships, and pending invites

### Organizations, Companies & Masters
- `POST /api/organizations` — Create organization (provisions 14-day trial + default company)
- `PATCH /api/orgs/:orgId/settings` — Update fiscal year, currency, timezone, retention, and AI toggle
- `GET/POST/DELETE /api/orgs/:orgId/companies` — Multi-company management with GSTIN/PAN
- `GET/POST/DELETE /api/orgs/:orgId/:entityType` — Masters (`branches`, `vendors`, `customers`, `bank-accounts`)
- `GET/POST/PATCH/DELETE /api/orgs/:orgId/members` — Team invitations and RBAC role management

### Import Pipeline & Sample Datasets
- `GET /api/orgs/:orgId/sample-datasets` — Catalog of 8 realistic Indian `.xlsx` and `.csv` sample packs
- `GET /api/orgs/:orgId/sample-datasets/:key/download` — Download sample accounting file
- `POST /api/orgs/:orgId/imports/preview` — Upload `.xlsx`, `.csv`, `.pdf`, or scanned statement image for auto-mapped preview
- `POST /api/orgs/:orgId/imports/ocr` — Optional Gemini OCR extraction for scanned statements
- `POST /api/orgs/:orgId/imports/commit` — Strictly validate rows, preserve unmapped columns, detect duplicates/reversals, and persist dataset

### Reconciliation, Discrepancies & Reports
- `GET/POST /api/orgs/:orgId/reconciliations` — List or run a 6-tier reconciliation job (Vendor, Customer, Bank BRS, Branch)
- `GET /api/orgs/:orgId/reconciliations/:jobId` — Full reconciliation detail (matched groups, unmatched rows, discrepancies, BRS schedule)
- `POST /api/orgs/:orgId/reconciliations/:jobId/match-groups/:groupId/action` — Confirm, reject, or unmatch a match group
- `POST /api/orgs/:orgId/reconciliations/:jobId/manual-match` — Create manual 1:1 or N:M match group
- `GET/PATCH /api/orgs/:orgId/discrepancies/:id` — Assign owner, update status, and add resolution notes
- `POST /api/orgs/:orgId/discrepancies/:id/comments` — Threaded discrepancy comments
- `POST /api/orgs/:orgId/discrepancies/:id/attachments` — Upload supporting voucher/invoice proof
- `GET /api/orgs/:orgId/reports/export` — Download Excel (`.xlsx`) or PDF (`.pdf`) across all 10 report types

### Billing & Platform Admin
- `POST /api/orgs/:orgId/billing/create-order` — Create Razorpay checkout order
- `POST /api/orgs/:orgId/billing/verify-payment` — Server-side HMAC payment verification and subscription activation
- `POST /api/webhooks/razorpay` — Raw-body HMAC-verified webhook handler
- `GET /api/admin/overview` & `PATCH /api/admin/organizations/:orgId/status` — Super Admin console

---

## User Manual (Quick Workflow)

1. **Create Organization & Company**: Sign in with Google, enter your organization name, company name, GSTIN/PAN, and Indian Financial Year (April–March).
2. **Import Two Ledgers**: Open **Import Wizard** (or download a realistic Indian sample pair from **Import Wizard → Sample Packs**). Upload your internal ledger and counterparty/bank statement, review the auto-detected column mapping, inspect any validation errors, and commit both datasets.
3. **Run Reconciliation**: Go to **Reconciliation → New Run**, choose the scope (Vendor, Customer, Bank BRS, or Branch), pick your internal and external datasets, configure date/amount tolerances, and click **Run Engine**.
4. **Review & Confirm**: Exact reference + amount matches are confirmed automatically. Fuzzy/date-tolerance/consolidated/partial matches are surfaced as **Proposed** for explicit accountant confirmation or rejection.
5. **Resolve Discrepancies & Export**: Assign discrepancies, add comments or supporting voucher attachments, optionally draft a vendor/customer follow-up email with AI, and export audit-ready **Excel** or **PDF** reports (including formatted Bank Reconciliation Statements).

---

## Backup & Recovery Procedures (PostgreSQL / Cloud SQL)

- **Automated Backups**: Enable daily automated Cloud SQL backups with 7-day point-in-time recovery (PITR) transaction logs enabled (`asia-south1`).
- **Logical Export (Manual Snapshot)**:
  ```bash
  pg_dump -h "$SQL_HOST" -U "$SQL_USER" -d "$SQL_DB_NAME" -F c -f "ledgerflow_$(date +%F).dump"
  ```
- **Point-in-Time Recovery / Restore**:
  ```bash
  pg_restore -h "$SQL_HOST" -U "$SQL_USER" -d "$SQL_DB_NAME" --clean --if-exists ledgerflow_YYYY-MM-DD.dump
  ```
- **Statutory Retention**: Configure each organization's data retention policy (`3`, `5`, `7`, or `10` years) in **Settings & Billing** to align with Indian Income Tax Act and Companies Act record-keeping requirements.
