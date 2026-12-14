# Bruno collection — Kwickly (mobile / JWT)

Requires the backend running locally (`npm start`, `http://localhost:4000`). No cookies needed anywhere — every request is plain JSON over HTTP with Bearer JWT auth.

## One-time setup

1. `npm start` (port 4000, database `kwickly_mobile_db`)
2. `npm run setup:demo` — creates the three demo accounts below plus a pending fixture provider, and writes credentials + booking dates into `bruno/environments/local.bru` (**gitignored**; the committed `local.bru.example` has placeholders only).
3. In Bruno: open this collection and select the **local** environment (top right).

## Demo accounts (created by `npm run setup:demo`, never committed)

| Role | Email (env var) | Status |
|---|---|---|
| Customer | `{{demoCustomerEmail}}` | active |
| Provider | `{{demoProviderEmail}}` | active (approved) |
| Admin | `{{demoAdminEmail}}` | active |
| Fixture provider | `{{fixtureProviderEmail}}` | pending (for the approve + pending-login tests) |

Passwords live only in `bruno/environments/local.bru`. No credential, token or secret is hardcoded in any `.bru` file.

## Auth model — Bearer JWT only

Verified against the running server:

- **`POST /api/auth/register` and `POST /api/auth/login` are public** — no cookies, no CSRF token, no Authorization header. Login returns `{ role, token }`.
- Every other endpoint (`/me`, services, bookings, payments, admin) requires `Authorization: Bearer <jwt>`. Protected routes return `401` without a token (or with a malformed/expired/tampered one), `403` for the wrong role or a disabled account.
- Account status is revalidated in MySQL on every request, so a disabled account's existing JWT stops working immediately.
- `logout` is stateless — the client discards its token; JWTs stay valid until `exp` (`JWT_EXPIRES_IN`, default 1d).

## Exact testing sequence

Run in order (numbers = folder `seq`):

**0. Registration (public, no auth)**
1. `auth/register-customer` → 201 first run / 409 later
2. `auth/register-provider` → 201 first run / 409 later
3. `auth/register-weak-password` → 400
4. `auth/register-admin-role` → 400
5. `auth/register-duplicate` → 409

**1. Login → JWT captured automatically**
6. `auth/login-customer` → 200, saves `jwtCustomer`
7. `auth/login-provider` → 200, saves `jwtProvider`
8. `auth/login-admin` → 200, saves `jwtAdmin`
9. `auth/login-pending-provider` → 403 (while fixture provider is pending)
10. `auth/me` → 200 (customer JWT, no cookies)
11. `services/list-services` → 200, saves `serviceId`
12. `services/create-service` → 201, saves `serviceId`
13. `services/my-services` → 200
14. `services/update-service` → 200

**2. Booking lifecycle (all Bearer-only)**
15. `bookings/create-booking` → 201, saves `bookingId` (today)
16. `bookings/my-bookings` → 200
17. `bookings/provider-requests` → 200
18. `bookings/accept-booking` → 200
19. `payments/create-payment` → 201 (accepted booking)
20. `bookings/complete-booking` → 200 (paid booking, today)
21. `bookings/create-booking-2` → 201, saves `bookingId2` (tomorrow)
22. `bookings/cancel-booking` → 200 (owner cancels own pending)

**3. Admin (customer/provider tokens must fail with 403 — spot-check `admin/stats` with `jwtCustomer`)**
23. `admin/stats` → 200
24. `admin/list-providers` → 200, saves `demoProviderId` + `pendingProviderId`
25. `admin/approve-provider` → 200 (fixture provider → active; `login-pending-provider` now returns 200 — re-run `npm run setup:demo` to reset)
26. `admin/list-customers` → 200
27. `admin/list-services` → 200
28. `admin/list-bookings` → 200
29. `admin/list-payments` → 200

**4. Teardown**
30. `auth/logout` → 200 (stateless; JWT still valid until expiry)
31. `auth/me-after-logout` → 401 (no Authorization header)

## Re-running

- Booking dates come from `setup:demo` (`bookingDate` = today, `bookingDate2` = tomorrow). If `create-booking` returns 400/409 the next day, re-run `npm run setup:demo` and re-select the `local` environment.
- Re-running `setup:demo` resets the fixture provider to **pending** and resets every demo password to the shared test password `Apple01*` (previous `jwt*` values stay valid until expiry; log in again to refresh).
- `bru run` from CLI: `bru run --env local` (needs the `bru` CLI; secrets are read from `local.bru`).

## Notes

- Test accounts are fictional fixtures created locally; nothing is shared with the original Kwickly project or its `kwickly` database.
- Simulated payments only: no card data, no gateway.
