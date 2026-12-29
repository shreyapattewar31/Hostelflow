# HostelFlow — Multi-Tenant Hostel & PG Management System

Built from the **Hostel Management Software Project Document (Dec 22, 2026 · @Webteam)**, Release 1.

A full-stack multi-tenant SaaS platform designed for private hostels and PGs in India. Replaces registers, spreadsheets, and WhatsApp follow-ups with one system for **beds, residents, KYC, monthly billing, security deposits, complaints, leaves, gate movement, notices, weekly mess menu, and multi-hostel reporting**.

---

## Tech Stack (Matches Architecture, Page 8)

- **Backend API**: Node.js, Express, TypeScript, Mongoose (modular monolith)
- **Database**: MongoDB (all collections except `plans` carry `orgId`; hostel-level records also carry `hostelId`)
- **Web App**: Next.js 15 (App Router), React 19, TypeScript, Tailwind CSS, Lucide Icons
- **Auth & Isolation**: JWT with `orgId` strictly derived from signed token (never request body), role-based access control, assigned `hostelIds` scoping, and read-only enforcement on suspended organisations.
- **Money**: Stored and computed as integer **paise** (`1 INR = 100 paise`). Rounded to the nearest rupee on invoice totals only.

---

## Folder Structure

```text
hostel management system/
├── backend/
│   ├── src/
│   │   ├── config/          # env.ts, db.ts
│   │   ├── middleware/      # auth.ts (JWT, orgId isolation, RBAC, ORG-4 read-only)
│   │   ├── models/          # core.ts, billing.ts, operations.ts (all 20 collections)
│   │   ├── routes/          # auth, admin, property, residents, billing, operations, public
│   │   ├── utils/           # billingRules.ts, audit.ts, helpers.ts
│   │   ├── seed.ts          # Demo seed data (2 orgs, 3 hostels, 14 beds, all roles)
│   │   └── server.ts        # Express entry point
│   └── tests/
│       └── billingRules.test.ts  # Automated unit tests for PDF billing examples
└── frontend/
    └── src/
        ├── app/
        │   ├── page.tsx                 # Login (OTP / Trial Signup / Demo Switcher) + AppShell
        │   └── enquiry/[hostelId]/      # Public shareable enquiry form (RES-1)
        ├── components/                  # Overview, BedMap, Residents, Billing, Operations, Community, SuperAdmin, ResidentPortal
        └── lib/api.ts                   # Typed fetch client, INR formatter, CSV export
```

---

## Getting Started

### Prerequisites
- Node.js 18+
- MongoDB running locally on `mongodb://127.0.0.1:27017`

### 1. Backend API
```bash
cd backend
npm install
npm run seed    # Seeds plans, 2 orgs, 3 hostels, rooms, beds, residents, invoices, logs
npm test        # Runs billing rules unit tests (exact PDF Page 6 & 7 examples)
npm run dev     # Starts API on http://localhost:5000
```

### 2. Frontend Web App
```bash
cd frontend
npm install
npm run dev     # Starts Next.js app on http://localhost:3000
```

---

## Demo Accounts (OTP: `123456` or Password: `Demo@123`)

| Role | Phone | Scope |
|------|-------|-------|
| **Owner** | `9820011223` | Sunrise Stays PG (all hostels) |
| **Warden** | `9820011224` | Sunrise Kothrud Boys PG (assigned hostel) |
| **Accountant** | `9820011225` | Billing, payments, expenses, deposits |
| **Guard** | `9820011226` | Gate QR/search log, offline sync, visitors |
| **Resident** | `9890112201` | Aarav Sharma (mobile-first resident portal) |
| **Super Admin** | `9999999999` | Platform console (orgs, plans, suspend/read-only) |
| **Other Org (Isolation)** | `9876500011` | Metro Living Hostels (separate tenant) |

---

## Release 1 Requirements Traceability

| ID | Area | Implementation |
|----|------|----------------|
| **ORG-1** | Self-serve trial signup | `POST /api/auth/signup` + 14-day Trial plan |
| **ORG-2** | Hostels & staff invites | `POST /api/hostels`, `POST /api/staff` with assigned `hostelIds` |
| **ORG-3** | Resident OTP login | `POST /api/auth/verify-otp` |
| **ORG-4** | Suspend org (read-only) | `PATCH /api/admin/organisations/:id/status` + write block middleware |
| **BED-1..4** | Rooms, beds, map, transfer | Unique partial active index on `allotments.bedId`, colour-coded map, transfer history |
| **RES-1..6** | Enquiries, waitlist, KYC, minors, move-out, import | Shareable `/enquiry/[hostelId]`, minor `<18` guardian consent block, live settlement calculator, CSV import |
| **BIL-1..7** | Monthly invoices, electricity split, FIFO payments, receipts, reversals, expenses | Idempotent generator + preview, Razorpay webhook signature check, printable receipts, reversal-only ledger |
| **OPS-1..7** | Complaints w/ SLA, leaves, gate QR, late list, visitors, offline sync | SLA escalation badge, overlap check + guardian alert flag, `clientId` batch deduplication |
| **COM-1..2** | Notices & weekly menu | Targeted hostel/floor/room notices w/ read receipts, weekly mess menu & meal opt-out |
| **REP-1..2** | Dashboard & exports | Live occupancy/finance/dues/complaints KPIs, CSV (Excel) & PDF print export |

---

## Billing Rules Verified by Automated Tests

- **Part-month joining rent**: `monthlyRent ÷ daysInMonth × daysStayed` (inclusive of joining day).  
  *PDF example verified*: Jan 12 at ₹9,000/month → 20/31 days → **₹5,806**.
- **Late fee**: ₹50/day after due date (5th), capped at **₹500/month**.
- **Move-out settlement**: `deposit − unpaid dues − electricity − damage − notice shortfall (monthlyRent ÷ 30 per missing day)`.  
  *PDF example verified*: ₹18,000 − ₹640 − ₹1,200 − ₹3,000 → **₹13,160 refund**.
- **GST**: Exempt when monthly charge ≤ ₹20,000 and continuous stay ≥ 90 days; otherwise 5%.
