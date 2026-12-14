# Kwickly Mobile

Marketplace for everyday services (course MVP): an **Expo / React Native mobile app** talking to a standalone **mobile REST API** (Express + MySQL, Bearer JWT auth). Roles: **customer**, **provider**, **admin**. Payments are **simulated only** — no real transactions, card fields or payment gateways.

The original Kwickly web application is untouched; this project uses its own database (`kwickly_mobile_db`) and its own Express server.

## Technologies used

| Layer | Technology |
|---|---|
| Mobile app | Expo (SDK 58), Expo Router, React Native 0.88, React 19, TypeScript |
| Mobile storage | `expo-secure-store` (JWT in the device keychain/keystore) |
| API | Node.js, Express 5, Bearer JWT (`jsonwebtoken`), `bcryptjs` password hashing |
| Database | MySQL 8 / XAMPP (`mysql2` driver, parameterized queries only) |
| API testing | Node scripts (no test framework): integration, JWT, end-to-end suites + Bruno collection |
| Quality | TypeScript (`tsc --noEmit`), ESLint (`expo lint`), Expo Doctor |

## Requirements

- Node.js 18+
- MySQL 8 running locally (e.g. XAMPP)
- A phone with **Expo Go** on the same Wi-Fi network (or an Android emulator)

## Project structure

```
kwickly-mobile/
├── server.js              # Express entry point (port 4000)
├── routes/                # auth, services, bookings, payments, admin APIs
├── middleware/auth.js     # Bearer JWT parsing + role/ownership guards
├── database/              # schema.sql, seed.sql, connection.js
├── scripts/               # setup + test scripts (see Testing)
├── bruno/                 # Bruno API collection (local env is gitignored)
├── tests/TEST_CASES.md    # test-case document + mobile checklist
├── mobile/                # the Expo app (src/app = screens)
│   ├── src/app/(customer) (provider) (admin) ... route groups
│   ├── src/components, src/lib, src/auth, src/theme
│   └── .env               # EXPO_PUBLIC_API_URL (gitignored pattern)
└── DEVELOPMENT_STATUS.md  # development log
```

## Setup

### 1. Backend

```bash
npm install
cp .env.example .env      # then fill in the values (never commit .env)
```

`.env` variables: `PORT`, `DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASSWORD`, `DB_NAME`, `JWT_SECRET`, `JWT_EXPIRES_IN`, and (for admin setup only) `ADMIN_EMAIL`, `ADMIN_NAME`, `ADMIN_PASSWORD`. Generate `JWT_SECRET` as a long random string.

### 2. Database

- **Fresh install:** `mysql -u <user> -p < database/schema.sql` (creates `kwickly_mobile_db` and all four tables, including `payments`).
- **Existing install (adds `bookings.price` + `payments` idempotently):** `node scripts/migrate-payments.js`
- No seed rows: accounts are created by registration and the demo scripts below.

### 3. Demo account setup

```bash
npm run setup:demo       # 3 active demo accounts + a pending fixture provider
npm run setup:services   # 36 fixture services across the 12 categories
npm run setup:passwords  # reset every existing test account password to Apple01*
```

- `setup:demo` creates/resets `demo.customer@kwickly.test`, `demo.provider@kwickly.test`, `demo.admin@kwickly.test` (all active) plus `fixture.provider@kwickly.test` (pending, so the admin "approve" flow always has a target). **All test/demo accounts share the fixed local test password `Apple01*`**, which is also written to `bruno/environments/local.bru` (gitignored) for the Bruno collection — fictional data only, usable for local testing and presentations.
- `setup:passwords` re-hashes the shared test password with bcrypt and applies it to every existing account in `kwickly_mobile_db` (names, roles, services, bookings and payments unchanged), then verifies each stored hash.
- `setup:services` is idempotent and only touches its own fixture rows. Both scripts refuse to run against any database other than `kwickly_mobile_db`, so the original Kwickly data is safe.
- An admin can also be created manually: `ADMIN_EMAIL=... ADMIN_NAME=... ADMIN_PASSWORD=... npm run setup:admin` (credentials from the environment only, never printed). There is **no public admin registration**.

### 4. Run the API

```bash
npm start        # http://localhost:4000
npm run dev      # auto-reload during development
```

Health check: `GET /health` → `{ "status": "ok" }`.

### 5. Run the mobile app

```bash
cd mobile
npm install
npx expo start          # scan the QR code with Expo Go
```

`mobile/.env` contains `EXPO_PUBLIC_API_URL` — the URL **your phone can reach**. Use `http://localhost:4000` for an emulator on the same machine, or your computer's LAN IP (`http://192.168.x.x:4000`) for a physical phone on the same Wi-Fi. Restart `expo start` after changing it.

## Application features

**Customer** — register/login, session persistence across restarts, browse and search the catalogue (search, category, location, price and sort filters), service details, book a service (date validation, duplicate protection), view upcoming/history bookings with a status legend, cancel pending bookings, **simulated payment** of accepted bookings (duplicate-payment protection), profile and logout.

**Provider** — register (starts *pending* until an admin approves), dashboard statistics, service CRUD with validation (delete for unused services, archive for booked ones), incoming requests (accept/reject), complete bookings only when paid and on/after the booking date, booking value and payment status per request, profile and logout.

**Administrator** — dashboard statistics (user/booking/service counts, booking value labelled as value — not revenue), user search and role/status filtering, provider approve/disable/reactivate (with confirmation dialogs), service archive/reactivate, read-only booking and payment monitoring, self-protection (an admin cannot disable or demote their own account).

**Cross-cutting** — Modern Emerald theme, role-based route guards in the app and on the API, parameterized SQL everywhere, server-side regex validation mirroring the client, JWT expiry handling with a friendly "sign in again" state, 10-second request timeout with a friendly offline error, loading skeletons and pull-to-refresh on list screens.

## Database structure (`database/schema.sql`)

| Table | Key columns | Notes |
|---|---|---|
| `users` | `user_id`, `name`, `email` (unique), `password_hash`, `role ENUM('customer','provider','admin')`, `status ENUM('pending','active','disabled')`, `location` | bcrypt hash only; customers start `active`, providers `pending` |
| `services` | `service_id`, `provider_id` → `users`, `title`, `description`, `category`, `price DECIMAL(10,2)`, `location`, `active` | `active=0` = archived (kept when bookings reference it) |
| `bookings` | `booking_id`, `customer_id` → `users`, `service_id` → `services`, `booking_date`, `status ENUM('pending','accepted','rejected','completed')`, `price` | `price` is a snapshot taken at booking time |
| `payments` | `payment_id`, `booking_id` (unique) → `bookings`, `customer_id`, `amount`, `status`, `created_at` | simulated: one `succeeded` row per booking, amount = booking snapshot |

Booking lifecycle: `pending → accepted|rejected`; `accepted → completed` (requires a payment and `booking_date <= today`). Cancelling a pending booking deletes the row.

## API overview

All endpoints are JSON with `Authorization: Bearer <jwt>` except register/login.

| Area | Endpoints |
|---|---|
| Auth | `POST /api/auth/register`, `POST /api/auth/login`, `GET /api/auth/me` |
| Services | `GET /api/services` (public, `q`/`category`/`location`/`maxPrice`/`sort`), `GET /api/services/:id`, `GET /api/services/mine`, `POST/PUT/DELETE /api/services` |
| Bookings | `POST /api/bookings`, `GET /api/bookings/mine` (customer), `DELETE /api/bookings/:id` (customer cancels pending), `GET /api/bookings/requests` (provider), `PATCH /api/bookings/:id` with `{ action: accept\|reject\|complete }` (provider) |
| Payments | `POST /api/payments` (customer, own accepted booking — amount always taken from the booking snapshot) |
| Admin | `GET /api/admin/stats`, `/users`, `/providers`, `/customers`, `/bookings`, `/payments`, `/services`; `PATCH /api/admin/providers/:id`, `/customers/:id`, `/services/:id` (approve, disable/reactivate, archive/reactivate) |

Status codes used consistently: `400` validation, `401` bad/missing token, `403` wrong role or disabled/pending account, `404` not found or not yours, `409` state conflict (duplicate, invalid transition, already paid).

## Testing

```bash
npm test           # integration suite   → 214/214 (own server on port 3099)
npm run test:jwt   # JWT/security suite  → 63/63
npm run test:e2e   # cross-role E2E      → 137/137 (port 3100, full customer → provider → admin journey)
```

All three suites create isolated `tmp*` rows in MySQL and delete them afterwards (verified by `node scripts/check-e2e-cleanup.js`); no real or demo accounts are touched and no credentials are printed. Run them with the database reachable but the dev server optional — each suite starts its own server.

Mobile checks (run inside `mobile/`): `npx tsc --noEmit`, `npx expo lint`, `npx expo-doctor`, `npx expo export --platform android`.

Test documentation: [`tests/TEST_CASES.md`](tests/TEST_CASES.md) — automated results plus a per-role mobile checklist (`[Auto]` = proven by a suite, `[Device]` = must be run by hand on a device/emulator with screenshots). Bruno collection: [`bruno/README.md`](bruno/README.md).

## Local limitations

- HTTP only (fine for localhost/LAN; put it behind HTTPS in production).
- JWTs are stateless: logout discards the token client-side but does not revoke it before `JWT_EXPIRES_IN` (default 1d); disabling an account in the database blocks its tokens on the next request.
- No login rate limiting; payments are simulated (`succeeded` only) and cancelling a pending booking is a hard delete.
- Physical-device/UI tests are listed as *Pending (manual)* in `tests/TEST_CASES.md` — only the automated suites and static checks have been executed.
