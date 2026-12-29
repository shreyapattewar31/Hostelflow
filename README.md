# HostelFlow — Multi-Tenant Hostel & PG Management System

Built from the **Hostel Management Software Project Document (Dec 22, 2026 · @Webteam)**, Release 1.

A full-stack multi-tenant SaaS platform designed for private hostels and PGs in India. Replaces registers, spreadsheets, and WhatsApp follow-ups with one system for **beds, residents, KYC, monthly billing, security deposits, complaints, leaves, gate movement, notices, weekly mess menu, and multi-hostel reporting**.

---

## Tech Stack (Matches Architecture, Page 8)

- **Backend API**: Node.js, Express, TypeScript, Mongoose (modular monolith)
- **Database**: MongoDB (all collections except `plans` carry `orgId`; hostel-level records also carry `hostelId`) — plus automatic in-memory `mongodb-memory-server` fallback in dev (`DEMO_MODE=true`)
- **Web App**: Next.js 15 (App Router), React 19, TypeScript, Tailwind CSS, Lucide Icons
- **Mobile App (Android)**: Flutter (`mobile/`) — unified role-based app for Resident, Guard (w/ camera QR scanner `mobile_scanner` + offline gate queue & sync), Owner, Warden, and Accountant
- **Auth & Isolation**: JWT with `orgId` strictly derived from signed token (never request body), role-based access control, assigned `hostelIds` scoping, Super Admin 2FA, and read-only enforcement on suspended organisations.
- **Money**: Stored and computed as integer **paise** (`1 INR = 100 paise`). Rounded to the nearest rupee on invoice totals only.

---

## Folder Structure

```text
Hostelflow/
├── server.ts                # Unified single-port dev/prod server (Express + Next.js on :3000)
├── backend/
│   ├── src/
│   │   ├── config/          # env.ts, db.ts, redis.ts (w/ dev mock fallback)
│   │   ├── middleware/      # auth.ts (JWT, orgId isolation, RBAC, ORG-4 read-only)
│   │   ├── models/          # core.ts, billing.ts, operations.ts, paymentOrder.ts
│   │   ├── routes/          # auth, super_admin_auth, admin, property, staff, residents, billing, operations, public
│   │   ├── services/        # otpService, smsProvider, emailService, whatsappService, billingScheduler, invoiceGenerator, rateLimiter
│   │   ├── utils/           # billingRules.ts, audit.ts, helpers.ts, razorpay.ts, signedLinks.ts
│   │   ├── seed.ts          # Demo seed data (2 orgs, 3 hostels, 14 beds, all roles)
│   │   └── server.ts        # Standalone Express entry point
│   └── tests/               # Automated unit, RBAC, security, Redis & billing rule tests
├── frontend/
│   └── src/
│       ├── app/
│       │   ├── page.tsx                 # Login (OTP / Password / 2FA / Trial Signup) + AppShell
│       │   ├── enquiry/[hostelId]/      # Public shareable enquiry form (RES-1)
│       │   ├── pay/[token]/             # Public signed payment link page
│       │   └── invite/accept/           # Staff invitation acceptance page
│       ├── components/                  # Overview, BedMap, Residents, Billing, Operations, Community, SuperAdmin, ResidentPortal, StaffDashboard
│       └── lib/api.ts                   # Typed fetch client, INR formatter, CSV export
└── mobile/                  # Flutter Android app (Resident, Guard w/ offline sync, Owner, Warden, Accountant)
```

---

## Getting Started (Local Demo — Zero External Services)

### Prerequisites
- Node.js 18+
- Flutter SDK (optional, for the Android app in `mobile/`)

### 1. Web App + Backend API (Unified Server)
```bash
# From repo root
npm install
cp .env.example .env
```
Set these development values in `.env`:
```env
NODE_ENV=development
PORT=3000
CORS_ORIGIN=http://localhost:3000
FRONTEND_URL=http://localhost:3000
DEMO_MODE=true
ENABLE_DEMO_AUTH=true
NEXT_PUBLIC_API_URL=/api
NEXT_PUBLIC_ENABLE_DEMO_AUTH=true
REDIS_PROVIDER=mock
SMS_PROVIDER=mock
MOCK_OTP_CODE=123456
EMAIL_PROVIDER=mock
MOCK_EMAIL=true
MOCK_WHATSAPP=true
JWT_SECRET=<generate-a-local-32-byte-hex-secret>
OTP_HMAC_SECRET=<generate-a-local-32-byte-hex-secret>
```
Then start both the API and Next.js web app on `http://localhost:3000`:
```bash
npm run dev
```
- Web App: `http://localhost:3000`
- Health Check: `http://localhost:3000/api/health`

*(To use a real local MongoDB instead of in-memory demo mode, set `DEMO_MODE=false`, configure `MONGODB_URI`, and run `npm run seed` once.)*

### 2. Flutter Android App (`mobile/`)
```bash
cd mobile
flutter pub get
flutter run
```
- **Android Emulator** connects to `http://10.0.2.2:3000/api` by default.
- **Physical Android Phone (same Wi-Fi):** tap the ⚙️ icon on the login screen and set the API URL to `http://<your-PC-LAN-IP>:3000/api`.
- Build debug APK: `flutter build apk --debug`

---

## Demo Accounts (OTP: `123456` or Password: `Demo@123`)

| Role | Phone | Scope |
|------|-------|-------|
| **Owner** | `9820011223` | Sunrise Stays PG (all hostels) |
| **Warden** | `9820011224` | Sunrise Kothrud Boys PG (assigned hostel) |
| **Accountant** | `9820011225` | Billing, payments, expenses, deposits |
| **Guard** | `9820011226` | Gate QR/search log, offline sync, visitors |
| **Resident** | `9890112201` | Aarav Sharma (mobile-first resident portal) |
| **Super Admin** | `9999999999` | Platform console (password `Demo@123` + 2FA OTP `123456`) |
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
