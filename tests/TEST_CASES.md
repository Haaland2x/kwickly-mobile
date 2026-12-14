# Kwickly — Test Cases

**Date:** 05 Dec 2026 (updated 13 Dec 2026 — Phase 14 end-to-end verification)
**Environment:** Node.js + Express + MySQL (local), fictional test data only.

## How tests were run

- **Automated:** `npm test` runs `scripts/integration-test.js`. It starts its own server on port 3099, creates temporary `tmp10a.*` test rows in MySQL, and deletes them afterwards.
  **Actual result on 13 Dec 2026: 214 / 214 passed, 0 failed** (cleanup confirmed: temp rows deleted).
- `npm run test:jwt` (Bearer-token suite) — **actual result on 13 Dec 2026: 63 / 63 passed**.
- **Automated (Phase 14):** `npm run test:e2e` runs `scripts/e2e-workflow-test.js`. It starts its own server on port 3100, walks the complete cross-role marketplace journey (register → approve → create service → discover → book → accept → pay → complete → cross-dashboard consistency), the alternate lifecycles (cancel / reject / unpaid / early completion) and the negative + edge-case matrix, using isolated `tmp14.*` rows that are deleted afterwards (cleanup verified: 0 temp users, services, bookings or payments left).
  **Actual result on 13 Dec 2026: 137 / 137 passed, 0 failed.**
- **Manual:** device/emulator tests (Section 3 + Section 4 checklist) have **not** been run. They are marked *Pending (manual)* with screenshot placeholders — no manual test is claimed as passed. (Section 2's browser cases belong to the original Kwickly web app, which is not part of this repository — see the note in that section.)
- **Final completion pass (14 Dec 2026):** all suites and static checks re-run green after the documentation pass — `npm test` 214/214, `npm run test:jwt` 63/63, `npm run test:e2e` 137/137 (cleanup: 0 leftover rows), `npx tsc --noEmit`, `npx expo lint`, `npx expo-doctor` 20/20, `npx expo export --platform android`. Full review of all 23 screens found no functional or visual defect; no application code changed.

---

## Section 1 — Automated API tests (actual results from `npm test`)

| Test ID | Feature | Test Description | Expected Result | Actual Result | Status |
|---|---|---|---|---|---|
| TC-01 | Registration | Register a new customer with valid name, email, password (regex OK) | 201 Created, account active | 201 Created | Pass |
| TC-02 | Registration | Register with an email that already exists | 409 Conflict | 409 Conflict | Pass |
| TC-03 | Registration | Register with a weak password ("short") | 400 rejected by server regex | 400 Bad Request | Pass |
| TC-04 | Registration | Register with `role: admin` (public registration) | 400 — no public admin registration | 400 Bad Request | Pass |
| TC-05 | Registration | Register a provider account | 201, account starts `pending` | 201 Created (pending) | Pass |
| TC-06 | Login | Log in as a provider that is still pending approval | 403 blocked | 403 Forbidden | Pass |
| TC-07 | Login | Log in with a wrong password | 400/403 rejected | 400/403 rejected | Pass |
| TC-08 | Login | Admin logs in with correct credentials | 200, role `admin` | 200, role admin | Pass |
| TC-09 | Sessions | `GET /api/auth/me` with a valid token | 200 with the live account (role + status re-read from MySQL) | 200, live account returned | Pass |
| TC-10 | Sessions | Log out, then call `/api/auth/me` with no token | 200 on logout (stateless), then 401 | 200 → 401 | Pass |
| TC-11 | Sessions | The pre-logout JWT still works until `exp` (stateless by design; disabling the account blocks it immediately) | 200 until expiry | 200 until expiry | Pass |
| TC-12 | Regex validation | Invalid service title (empty) from provider | 400 rejected by server regex | 400 Bad Request | Pass |
| TC-13 | Regex validation | Invalid ids (`abc`) and invalid statuses (`banned`) on admin endpoints | 400 Bad Request | 400 Bad Request | Pass |
| TC-14 | Auth (no cookies) | Register with no session/CSRF token | 201 Created, no `Set-Cookie` header | 201, no cookie | Pass |
| TC-15 | Auth (no cookies) | Login with no session/CSRF token | 200 `{ role, token }`, no `Set-Cookie` header | 200, no cookie | Pass |
| TC-16 | Regex validation | Public register with an invalid email | 400 — server regex applies to public endpoints | 400 Bad Request | Pass |
| TC-17 | Auth (Bearer) | `GET /api/auth/me` with no token | 401 | 401 Unauthorized | Pass |
| TC-18 | Auth (Bearer) | State-changing request (`POST /api/bookings`) with no token | 401 — JWT, not CSRF | 401 Unauthorized | Pass |
| TC-19 | Auth (public) | `GET /api/services` with no token | 200 (public browse needs no token) | 200 OK | Pass |
| TC-20 | Legacy route | `GET /api/auth/csrf` (CSRF stack removed for the Bearer API) | 501 | 501 Not Implemented | Pass |
| TC-21 | Logout | `POST /api/auth/logout` with a valid token | 200 (stateless) | 200 OK | Pass |
| TC-22 | Logout | `Set-Cookie` header on logout | none — logout only discards the token client-side | no cookie | Pass |
| TC-23 | Provider approval | Admin approves a pending provider | 200; provider can then log in | 200; login 200 | Pass |
| TC-24 | Provider approval | Admin tries to change own status; invalid status/id | 403 / 400 | 403, 400 | Pass |
| TC-25 | Service CRUD | Provider creates a service with valid data | 201 Created | 201 Created | Pass |
| TC-26 | Service CRUD | Admin archives a service that has bookings | 200; hidden from public list; booking it → 409; reactivating → visible again | 200; hidden; 409; reactivated OK | Pass |
| TC-27 | Service CRUD | Admin service list shows provider name, booking count, provider status | Extra columns returned | Returned as expected | Pass |
| TC-28 | XSS | Service title containing `<img src=x onerror=alert(1)>` | Returned raw by the API; React Native `Text` renders it as plain text (no script runs) | Raw title returned, UI safe | Pass |
| TC-29 | Bookings | Customer requests a booking with a future date | 201 Created | 201 Created | Pass |
| TC-30 | Bookings | Duplicate open booking by same customer | 409 Conflict | 409 Conflict | Pass |
| TC-31 | Bookings | Booking date in the past | 400 Bad Request | 400 Bad Request | Pass |
| TC-32 | Bookings | Two customers book the same service on the same date (conflict) | 409 Conflict | 409 Conflict | Pass |
| TC-33 | Bookings | Provider accepts booking → customer pays → provider completes | accept 200, complete 200 | 200, 200 | Pass |
| TC-34 | Bookings | Complete before scheduled date, or without payment, or twice again | 409 each time | 409, 409, 409 | Pass |
| TC-35 | Bookings | Reject after accept (pending → accepted/rejected only) | 409 | 409 Forbidden | Pass |
| TC-36 | Bookings | Customer cancels own pending booking; second DELETE | 200 then 404 | 200 then 404 | Pass |
| TC-37 | Bookings | Cancel a completed booking | 409 | 409 Conflict | Pass |
| TC-38 | Authorization | Wrong-role access: provider cannot book, customer cannot transition, provider cannot cancel, cross-role list access | 403 each | 403 each | Pass |
| TC-39 | Simulated payments | Pay a booking that is still pending | 409 | 409 Conflict | Pass |
| TC-40 | Simulated payments | Pay an accepted booking (amount = price snapshot) | 201, amount matches booking price (25.50) | 201, amount 25.50 | Pass |
| TC-41 | Simulated payments | Pay the same booking twice | 409 one payment per booking | 409 Conflict | Pass |
| TC-42 | Simulated payments | Admin payments list (read-only): amount, customer, service, date | 200 with fields | 200, fields correct | Pass |
| TC-43 | Admin management | Admin disables a customer → session rejected on next action → login blocked → reactivates → login works | 403, 403, then 200 | 403, 403, 200 | Pass |
| TC-44 | Admin management | Customer endpoint cannot modify a provider; unknown id; invalid status | 404 / 400 / 404 | 404, 400, 404 | Pass |
| TC-45 | Admin management | Admin bookings list shows customer, provider, date, price, status, paid flag | 200 with fields | 200, fields correct | Pass |
| TC-46 | Admin management | Admin statistics (COUNT/SUM) compared with live SQL queries mid-test and end-test | API numbers equal SQL numbers | Equal at both checks | Pass |
| TC-47 | Authorization | Admin endpoints without a session / as customer / as provider | 401 / 403 / 403 | 401, 403, 403 | Pass |
| TC-48 | Legacy routes | `GET /admin.html` (original web page, removed from this repo) | 404 Not Found | 404 Not Found | Pass |
| TC-49 | Authorization | Admin disables a provider → services hidden from public list → booking attempt → login blocked; then reactivates | hidden, 409, 403, restored | hidden, 409, 403, restored | Pass |
| TC-50 | Regression | `GET /health` and public `GET /api/services` still work after all changes | 200 | 200 | Pass |
| TC-51 | Bookings | `GET /api/bookings/mine` keeps the existing fields and adds `provider_name` + `location` (additive JOIN for the mobile Bookings tab) | 200 with all old fields plus `provider_name`, `location`, `booking_date` as `YYYY-MM-DD` | 200, all fields present | Pass |
| TC-52 | Provider dashboard (API) | Provider reads `GET /api/services/mine`, creates a service, updates it, deletes an unused one (removed) and deletes a booked one (archived) | 200 list, 201 create, 200 update, `Service deleted`, `archived: true`; list and public catalogue reflect each change | All as expected | Pass |
| TC-53 | Service ownership | Second provider tries to `PUT` / `DELETE` another provider's service (both directions); `GET /mine` lists only own rows | `404` on every cross-provider write (ownership in SQL); `/mine` never contains foreign ids; target service unchanged after the attempt | 404, 404, isolated lists | Pass |
| TC-54 | Booking ownership | Second provider tries to `PATCH` another provider's booking; each provider's `GET /api/bookings/requests` returns only its own bookings | `404` on the foreign transition; request lists contain only bookings on that provider's services | 404, lists isolated | Pass |
| TC-55 | Status transitions | Unknown action on a booking; `complete` on `pending`; `accept` on `rejected`; decline a pending request | `400` / `409` / `409` / `200` | 400, 409, 409, 200 | Pass |
| TC-56 | Role gates (provider endpoints) | No token / customer token on `GET /api/services/mine`, `POST /api/services`, `GET /api/bookings/requests` | `401` without a token, `403` for the wrong role | 401 / 403 as expected | Pass |
| TC-57 | Provider approval | Pending provider: login blocked; a correctly-signed JWT for a pending provider is rejected on list/create/transition; disabled provider's live JWT rejected; reactivated provider works again | `403` in every gated case, `200` after reactivation | 403, 403, 403, 403, 200 | Pass |
| TC-58 | Route ordering (regression) | `GET /api/services/mine` is not captured by `GET /api/services/:id` (route declared before `:id`) | `200` with the provider's own rows instead of `400 Invalid service id` | 200 with own rows | Pass |
| TC-59 | Admin dashboard (API) | `GET /api/admin/users`: 401 anonymous, 403 customer, 403 provider, 200 admin with role/status/service_count/booking_count, admin rows included, no password field | 401, 403, 403, 200 with real aggregates and no `password_hash` | 401, 403, 403, 200, counts correct, no password fields | Pass |
| TC-60 | Admin dashboard (API) | `GET /api/admin/stats` adds `bookings_value_total` and `bookings_value_completed`; both equal live `SUM(bookings.price)` (all rows / completed rows) at mid-test and end-test | Values equal the SQL sums at both checkpoints | Equal at both checks | Pass |
| TC-61 | Admin dashboard (security) | Self-protection: the admin tries `PATCH /api/admin/customers/:ownId` → `404` (role in WHERE), then reads `/api/auth/me` | 404, and the administrator account is still `active` | 404, account still active | Pass |
| TC-62 | Admin dashboard (security) | Anonymous sweep of all 7 admin read endpoints → 401; deep scan of every admin response for password material | 401 for each; zero password fields in any 200 body | 7 × 401, no password material | Pass |
| TC-63 | Payments (security) | `POST /api/payments` as anonymous / provider / admin; non-numeric id; missing id; unknown id; **another customer's** booking (row checked afterwards); disabled account | 401 / 403 / 403 / 400 / 400 / 404 (no payment row created) / 403; reactivated payer → 201 | All as expected | Pass |
| TC-64 | Payments (server-side amount) | Customer pays with a forged body (`amount: 0.01`, `status: 'failed'`) | 201; stored row = booking price snapshot (25.50), `status = 'succeeded'`, `customer_id` = caller; `GET /mine` and `GET /requests` report `paid = 1` + `paid_amount` = snapshot | Snapshot amount stored, client fields ignored, both lists report the payment | Pass |
| TC-65 | Payments (duplicate + concurrency) | Second payment for the same booking, then **two simultaneous payments** for another accepted booking | 409; race returns exactly one 201 and one 409 with exactly one payment row | 409; `201,409`; 1 row | Pass |
| TC-66 | Payments (booking lifecycle) | Payment on a **pending** booking, payment on a **rejected** booking | 409 both times (only `accepted` bookings can be paid) | 409, 409 | Pass |
| TC-67 | Payments (JWT suite) | `POST /api/payments` with no token, expired token, provider token, admin token, another customer's token, owner's token on a pending booking | 401 / 401 / 403 / 403 / 404 (ownership before status) / 409 | 401, 401, 403, 403, 404, 409 | Pass |

**Automated total: 214 assertions across TC-01…TC-66 — 214 passed, 0 failed (`npm test`, 13 Dec 2026); JWT suite 63/63 (`npm run test:jwt`, 13 Dec 2026).**

---

## Section 1B — Automated end-to-end workflow tests (Phase 14, actual results from `npm run test:e2e`)

`scripts/e2e-workflow-test.js` — own server on port 3100, isolated `tmp14.*` rows, deleted afterwards (cleanup verified: 0 leftovers). **137 / 137 passed, 0 failed (13 Dec 2026).**

| Test ID | Workflow step | Test Description | Expected Result | Actual Result | Status |
|---|---|---|---|---|---|
| TC-E2E-01 | A — Customer | Register a new customer, log in, read `/api/auth/me`; invalid email, weak password, duplicate email and `role: admin` registrations; wrong-password login | Valid register/login → 201/200 with active customer; every invalid attempt → 400 or 409 | All as expected | Pass |
| TC-E2E-02 | B — Provider | Register two providers; try to log in while still pending | Register → 201; pending login → 403 | All as expected | Pass |
| TC-E2E-03 | C — Approval | Administrator (created directly in MySQL) logs in, sees both providers as `pending` with 0 services, approves them; providers log in and read `/me` | Admin → 200; pending rows visible; approve → 200; provider login → 200 with `active` profile | All as expected | Pass |
| TC-E2E-04 | D — Service creation | Provider creates a service; validation matrix (price 0 / negative / non-numeric, empty title, empty description, invalid category, empty body, customer token); `/mine` visibility and cross-provider isolation | Valid → 201; each invalid → 400; customer → 403; `/mine` shows it active at 42.75; second provider's `/mine` never contains it | All as expected | Pass |
| TC-E2E-05 | E — Discovery | Public catalogue, `q=` search, `category=` filter, `maxPrice=` include/exclude, invalid `maxPrice`, empty result set, service details, malformed id | Service listed with provider name; filters behave; invalid filter → 400; no match → `200 []`; details → 200; `abc` → 400 | All as expected | Pass |
| TC-E2E-06 | F — Booking creation | Book today; duplicate same date; past date; malformed date; malformed service id; date beyond +365; `/mine` row fields; **rapid double-press race** (two simultaneous creates) | Valid → 201; duplicate → 409; invalid dates/ids → 400; `/mine` shows snapshot price, provider, location, `YYYY-MM-DD`; race → exactly one 201 and one 409 | All as expected | Pass |
| TC-E2E-07 | G — Provider accepts | Accept; accept twice; reject after accept; unknown action; malformed id; foreign provider; customer token; both request lists | Accept → 200; repeat/invalid transitions → 409; unknown action/malformed id → 400; foreign provider → 404; customer → 403; lists correctly isolated | All as expected | Pass |
| TC-E2E-08 | H — Simulated payment | Pay accepted booking; repeat; database row check; paid flags on customer and provider lists; anonymous and foreign-customer payment attempts | Pay → 201 at the snapshot amount; repeat → 409; exactly one `succeeded` row for the owner; lists report `paid=1`; anonymous → 401; foreign → 404 with **no row stored** | All as expected | Pass |
| TC-E2E-09 | I — Completion | Complete the paid booking today; complete twice; database status check | Complete → 200; twice → 409; DB row `completed` with the snapshot price | All as expected | Pass |
| TC-E2E-10 | J — Cross-dashboard consistency | Customer list, provider requests, admin bookings, admin payments, admin statistics vs live SQL, admin user counts, public catalogue, provider metric counts vs SQL, customer list length vs SQL | All three dashboards report the same completed + paid booking with amount 42.75; statistics and per-role counts equal the database at every checkpoint | All as expected | Pass |
| TC-E2E-11 | X — Alternate lifecycles | Cancel (pending → deleted, second cancel 404, completed → 409, foreign → 404); reject (not payable, not cancellable, not re-acceptable); unpaid completion blocked then paid with a **forged amount body** (server stores the snapshot); completion before the scheduled date | Every business rule enforced exactly as documented; forged `amount: 0.01` / `status: failed` ignored | All as expected | Pass |
| TC-E2E-12 | N — Negative / edge | Malformed, expired and wrong-secret tokens; no token; role gates in both directions; anonymous/customer/provider on admin endpoints; foreign cancel/pay/edit/delete with database verification; malformed ids; invalid status values; disabled customer and provider (login, live token, catalogue visibility, booking guard, reactivation); unreachable server; repeated payment attempts; statistics vs SQL at end-test; cleanup verification | 401/403/404/400 exactly where the business rules require; disabled accounts fully locked and fully restored; network failure rejects; no leftover rows | All as expected | Pass |

---

## Section 2 — Manual browser tests (not applicable to this repository)

> **Note (14 Dec 2026):** these cases target the original Kwickly web app (jQuery forms, HTML dashboards), which is **not part of this repository** and was not modified. There is no browser UI here — the deliverable is the Expo app, whose manual cases are in Sections 3 and 4. The rows below are kept for reference only and must not be counted as tests of this project.

These cover the client-side (jQuery AJAX, validation, UI) that `npm test` cannot check. **Status: not applicable.** Save screenshots with the file names below (e.g. `screenshots/…`).

| Test ID | Feature | Test Description | Expected Result | Actual Result | Status |
|---|---|---|---|---|---|
| TC-M01 | Registration (AJAX) | Submit the register form with valid data in the browser | Success message shown, no page reload (jQuery AJAX) | Not yet run | Pending (manual) |
| TC-M02 | Regex validation (client) | Register with invalid email, short password, blank name | Browser pattern blocks submit; server error message shown if bypassed | Not yet run | Pending (manual) |
| TC-M03 | Login (AJAX) | Log in as customer / provider / admin | Redirected to the correct dashboard by role | Not yet run | Pending (manual) |
| TC-M04 | Sessions | Log out from a dashboard, then press Back | Dashboard redirects to the login page | Not yet run | Pending (manual) |
| TC-M05 | Search filters | On `services.html`, filter by keyword, category, location and max price | Results update via AJAX; invalid max price rejected | Not yet run | Pending (manual) |
| TC-M06 | Service CRUD (UI) | Provider creates, edits and deletes/archives a service | List updates without reload; booked service archives instead of deleting | Not yet run | Pending (manual) |
| TC-M07 | Provider approval (UI) | Register a provider, then approve from the admin page | Approval message after register; approved provider can log in | Not yet run | Pending (manual) |
| TC-M08 | Bookings (UI) | Customer books a service; provider accepts; customer pays; provider completes | Status badges update at each step | Not yet run | Pending (manual) |
| TC-M09 | Simulated payments | Complete a payment and check admin totals | Green "succeeded" badge; totals labelled "simulated … not actual revenue" | Not yet run | Pending (manual) |
| TC-M10 | Admin management (UI) | Disable and reactivate a user from the admin page | Table updates; disabled user's session dies on next action | Not yet run | Pending (manual) |
| TC-M11 | CSRF protection (UI) | Normal form submissions in the browser | Requests succeed (token sent automatically by `csrf.js`); no 403 in console | Not yet run | Pending (manual) |
| TC-M12 | AJAX / UX | Double-click a submit button while a request is busy | Second submit ignored; "Loading…" row appears in tables | Not yet run | Pending (manual) |

### Screenshot evidence (to collect manually)

| Screenshot file | Captures |
|---|---|
| `screenshots/register-success.png` | TC-M01 — registration success message |
| `screenshots/register-validation.png` | TC-M02 — client-side regex validation error |
| `screenshots/login-customer.png` | TC-M03 — customer login redirect |
| `screenshots/dashboard-customer.png` | TC-M03 — customer dashboard after login |
| `screenshots/logout-redirect.png` | TC-M04 — back button after logout → login page |
| `screenshots/search-filters.png` | TC-M05 — filtered service results |
| `screenshots/provider-service-create.png` | TC-M06 — created service in provider list |
| `screenshots/provider-approval.png` | TC-M07 — provider approved in admin page |
| `screenshots/booking-lifecycle.png` | TC-M08 — booking accepted/paid/completed badges |
| `screenshots/payment-badge.png` | TC-M09 — green payment badge + simulated total label |
| `screenshots/admin-user-disable.png` | TC-M10 — user disabled in admin table |
| `screenshots/csrf-form-success.png` | TC-M11 — form submitted successfully with CSRF token |

---

## Section 3 — Mobile (Expo) booking tests

### Static checks (run 09 Dec 2026)

| Check | Command | Result |
|---|---|---|
| Typecheck | `npx tsc --noEmit` (in `mobile/`) | Pass — no errors |
| Lint | `npx expo lint` (in `mobile/`) | Pass — no errors |
| API regression | `npm test` | 115 / 115 passed |
| Expo Doctor | `npx expo-doctor` (in `mobile/`) | Pass — 20/20 checks |
| Typecheck (provider dashboard) | `npx tsc --noEmit` (in `mobile/`, 11 Dec 2026) | Pass — no errors |
| Lint (provider dashboard) | `npx expo lint` (in `mobile/`, 11 Dec 2026) | Pass — no errors |
| Expo Doctor (provider dashboard) | `npx expo-doctor` (in `mobile/`, 11 Dec 2026) | Pass — 20/20 checks |
| API regression (provider dashboard) | `npm test` (11 Dec 2026) | 165 / 165 passed |
| JWT suite | `npm run test:jwt` (11 Dec 2026) | 57 / 57 passed |
| Typecheck (admin dashboard) | `npx tsc --noEmit` (in `mobile/`, 11 Dec 2026) | Pass — no errors |
| Lint (admin dashboard) | `npx expo lint` (in `mobile/`, 11 Dec 2026) | Pass — no errors |
| Expo Doctor (admin dashboard) | `npx expo-doctor` (in `mobile/`, 11 Dec 2026) | Pass — 20/20 checks |
| Android bundle (admin dashboard) | `npx expo export --platform android` (in `mobile/`, 11 Dec 2026) | Pass — `dist/` produced, 1 HBC bundle |
| API regression (admin dashboard) | `npm test` (11 Dec 2026) | 185 / 185 passed |
| JWT suite (admin dashboard) | `npm run test:jwt` (11 Dec 2026) | 57 / 57 passed |
| Typecheck (simulated payments) | `npx tsc --noEmit` (in `mobile/`, 11 Dec 2026) | Pass — no errors |
| Lint (simulated payments) | `npx expo lint` (in `mobile/`, 11 Dec 2026) | Pass — no errors |
| Expo Doctor (simulated payments) | `npx expo-doctor` (in `mobile/`, 11 Dec 2026) | Pass — 20/20 checks |
| Android bundle (simulated payments) | `npx expo export --platform android` (in `mobile/`, 11 Dec 2026) | Pass — `dist/` produced, 1 HBC bundle |
| API regression (simulated payments) | `npm test` (11 Dec 2026) | 214 / 214 passed |
| JWT suite (simulated payments) | `npm run test:jwt` (11 Dec 2026) | 63 / 63 passed |

### Manual booking flow tests (pending — run on device/emulator)

| Test ID | Feature | Test Description | Expected Result | Actual Result | Status |
|---|---|---|---|---|---|
| TC-MB01 | Valid booking | Service details → **Book Now** → pick today + 3 → **Confirm booking** | Success state with server message; row appears under **Upcoming** as `pending` with the snapshot price | Not yet run | Pending (manual) |
| TC-MB02 | Invalid date | Try to select yesterday / a day beyond +365 in the calendar | Past and out-of-range days are disabled; `400` from the API if forced | Not yet run | Pending (manual) |
| TC-MB03 | Duplicate submission | Double-tap **Confirm booking** quickly | Exactly one request (button loading/disabled); server `409` duplicate message shown if repeated for the same date | Not yet run | Pending (manual) |
| TC-MB04 | Unauthorized access | Provider JWT → `POST /api/bookings` and `GET /mine`; open `/booking` logged out | `403` from API; route guard sends logged-out users to the anchor screen | Not yet run | Pending (manual) |
| TC-MB05 | Archived service | Archive a booked service, then open its history row and try to book it again | Row shows *Service no longer offered* and still opens; new booking blocked with `409` | Not yet run | Pending (manual) |
| TC-MB06 | Changed price | Provider changes the service price after a booking exists | New booking shows the new price; existing row keeps its stored snapshot | Not yet run | Pending (manual) |
| TC-MB07 | Cancellation rules | Cancel own `pending` booking; then try `accepted` / `completed` / another customer's | Inline confirm → success + row removed + list refresh; `409`; `404` | Not yet run | Pending (manual) |
| TC-MB08 | Expired session | Use an expired JWT for list / create / cancel | Clear session-expired message with **Sign in again** (no retry loop) | Not yet run | Pending (manual) |
| TC-MB09 | Network error | Airplane mode on list load, pull-to-refresh and mid-submit | List shows error + retry; submit shows the ambiguous-outcome message with **Check My Bookings** and **never auto-retries** | Not yet run | Pending (manual) |
| TC-MB10 | Navigation | Book Now → booking → success → My Bookings; tab switches; back buttons; return to Bookings after a new booking | All routes resolve, list refetches on focus, no stale data | Not yet run | Pending (manual) |
| TC-MB11 | States | Empty list, loading, error+retry, pull-to-refresh on the Bookings tab | Each state renders in Modern Emerald styling with accessible controls | Not yet run | Pending (manual) |

### Manual provider dashboard tests (pending — run on device/emulator)

| Test ID | Feature | Test Description | Expected Result | Actual Result | Status |
|---|---|---|---|---|---|
| TC-MP01 | Provider navigation | Log in as an approved provider | Four tabs (Home, Services, Requests, Profile); role guard blocks customers from `/(provider)` and providers from `/(customer)` | Not yet run | Pending (manual) |
| TC-MP02 | Home statistics | Open the provider Home tab and pull to refresh | Time-based greeting with the provider's name, approval pill, and cards whose numbers match `GET /api/services/mine` + `GET /api/bookings/requests`; completed value labelled as a booking total, not money received | Not yet run | Pending (manual) |
| TC-MP03 | Service create/edit (UI) | Add a service with valid data, then edit title/price | Success banner, list refreshes on focus, values persist after reopening the form | Not yet run | Pending (manual) |
| TC-MP04 | Service validation | Submit the form with blank title, bad category (`Cleaning!`), zero/negative price, blank location | Client field errors before any request; server `400` message shown in the sheet if bypassed | Not yet run | Pending (manual) |
| TC-MP05 | Service delete (UI) | Delete an unused service, then delete a booked one | Confirmation dialog first; unused → removed from the list; booked → success message "archived because it has bookings" and an *Archived* row that stays visible | Not yet run | Pending (manual) |
| TC-MP06 | Booking decisions | Accept and decline pending requests; mark an eligible accepted booking complete | Buttons disabled while busy; success banner; list refetches with the new status badge | Not yet run | Pending (manual) |
| TC-MP07 | Invalid transitions | Try to complete a booking that is pending, before its date, or unpaid | Server `409` message shown in an error banner; list refetches to the real status | Not yet run | Pending (manual) |
| TC-MP08 | Session expiry | Use an expired provider JWT on Home / Services / Requests | Sign-in state with **Sign in again** (no retry loop) on each tab | Not yet run | Pending (manual) |
| TC-MP09 | Profile & logout | Open the provider Profile tab, then log out | Name, email, role and approval status from `/api/auth/me`; logout clears the token and returns to login | Not yet run | Pending (manual) |
| TC-MP10 | States | Empty services, empty requests, loading, error+retry, pull-to-refresh | Each state renders in Modern Emerald styling with accessible controls | Not yet run | Pending (manual) |

### Manual administrator dashboard tests (pending — run on device/emulator)

Log in with the administrator demo account (see `DEVELOPMENT_STATUS.md`), then:

| Test ID | Feature | Test Description | Expected Result | Actual Result | Status |
|---|---|---|---|---|---|
| TC-MA01 | Admin navigation | Log in as the administrator | Five tabs (Overview, Users, Services, Bookings, Profile); customers and providers are blocked from `/(admin)` by the route guard, administrators are blocked from `/(customer)` and `/(provider)` | Not yet run | Pending (manual) |
| TC-MA02 | Overview statistics | Open Overview and pull to refresh | Greeting with the administrator's name, 8 stat cards whose numbers match `GET /api/admin/stats`, and a pending-applications card that deep-links to the filtered Users tab | Not yet run | Pending (manual) |
| TC-MA03 | Booking value honesty | Read the *Total booking value* card | Shows the sum of booking price snapshots with the "booking value — not revenue" note, plus *Completed value* and *Simulated payments* as separate labelled figures | Not yet run | Pending (manual) |
| TC-MA04 | Status breakdown | Read the booking status bar and legend | Segments and legend counts/shares match the stats breakdown; a clear empty state when there are no bookings | Not yet run | Pending (manual) |
| TC-MA05 | Recent activity | Scroll to *Recent platform activity* | Payment rows show their real recorded timestamp; booking rows show only the scheduled date with the footnote explaining that no creation time exists | Not yet run | Pending (manual) |
| TC-MA06 | Provider approval | Users tab → filter *Pending* → open a pending provider → *Approve provider* | Confirmation dialog first; success banner; list refreshes; the approved provider can then sign in with no manual database change; Overview counts update on the next focus | Not yet run | Pending (manual) |
| TC-MA07 | Account disabling | Disable an active provider, then an active customer | Destructive confirmation dialog first; success banner; both accounts can no longer sign in; reactivating restores sign-in | Not yet run | Pending (manual) |
| TC-MA08 | Self-protection | Open your own account in the Users list | "This is your own account" note with **no** status action; no role editing anywhere in the screen | Not yet run | Pending (manual) |
| TC-MA09 | Service archive | Services tab → open a service with bookings → *Archive service* | Confirmation states how many bookings are kept; service becomes *Archived* and disappears from the public catalogue; reactivate restores it; no row is ever deleted | Not yet run | Pending (manual) |
| TC-MA10 | Booking read-only | Open any booking in the Bookings tab | Detail sheet with status, payment, price snapshot and the read-only note; no status action is offered anywhere | Not yet run | Pending (manual) |
| TC-MA11 | Session expiry | Use an expired administrator JWT on any tab | Sign-in state with **Sign in again** (no retry loop) | Not yet run | Pending (manual) |
| TC-MA12 | States | Empty lists, loading, error + retry, pull-to-refresh, search no-match | Each state renders in Modern Emerald styling with accessible controls | Not yet run | Pending (manual) |
| TC-MA13 | Profile & logout | Open the Profile tab, then log out | Name, email, role and status from `/api/auth/me`; logout clears the token and returns to login | Not yet run | Pending (manual) |

### Manual simulated-payment tests (pending — run on device/emulator)

| Test ID | Feature | Test Description | Expected Result | Actual Result | Status |
|---|---|---|---|---|---|
| TC-MPAY01 | Pay Now (list) | Customer with an **accepted, unpaid** booking opens the Bookings tab | Card shows *Payment due · price* with a **Pay now** button; paid bookings show a green **Paid** badge instead | Not yet run | Pending (manual) |
| TC-MPAY02 | Payment confirmation | Tap **Pay now** on the card, then on the booking details screen | Sheet shows the service name, provider name and total price, plus the *simulated payment — no real money is charged* notice; **Confirm Payment** shows a spinner and ignores double taps | Not yet run | Pending (manual) |
| TC-MPAY03 | Payment success | Tap **Confirm Payment** with a valid session | Success banner with the server message, list refetches, the card flips to **Paid**, the details screen shows *Paid (simulated)* and the Pay now button disappears | Not yet run | Pending (manual) |
| TC-MPAY04 | Payment conflicts | Confirm a payment that was already recorded (second device), or for a booking the provider has since rejected | Error banner with the server `409` message, list refetches to the real state, no duplicate charge | Not yet run | Pending (manual) |
| TC-MPAY05 | Provider side | Provider opens the Requests tab after a customer pays | *Paid* pill on the booking, *Awaiting payment* pill and the completion hint while unpaid; **Mark completed** succeeds for a paid booking whose date has arrived and returns `409` otherwise | Not yet run | Pending (manual) |
| TC-MPAY06 | Admin side | Administrator opens Bookings and a booking's detail sheet | Paid/Unpaid badge on each row; detail sheet shows *Recorded (simulated) — amount*; footnote states simulated payments are never revenue | Not yet run | Pending (manual) |
| TC-MPAY07 | Session expiry | Use an expired customer JWT on **Confirm Payment** | Sheet closes, screen switches to the *Sign in again* state (no retry loop) | Not yet run | Pending (manual) |

### Screenshot evidence to collect (mobile)

| Screenshot file | Captures |
|---|---|
| `screenshots/mobile-booking-form.png` | TC-MB01 — booking screen with service summary, calendar and review card |
| `screenshots/mobile-booking-success.png` | TC-MB01 — booking confirmation with *View My Bookings* |
| `screenshots/mobile-bookings-list.png` | TC-MB10 — Upcoming / History sections with status badges |
| `screenshots/mobile-booking-details.png` | TC-MB07 — details screen with pending-only cancel confirmation |
| `screenshots/mobile-bookings-empty.png` | TC-MB11 — empty state |
| `screenshots/mobile-provider-home.png` | TC-MP02 — provider Home with greeting, approval pill and live stats |
| `screenshots/mobile-provider-services.png` | TC-MP03 — provider service list with Active/Archived badges |
| `screenshots/mobile-provider-service-form.png` | TC-MP04 — create/edit service sheet with field validation |
| `screenshots/mobile-provider-delete-confirm.png` | TC-MP05 — delete confirmation dialog |
| `screenshots/mobile-provider-requests.png` | TC-MP06 — pending/active/history request cards with actions |
| `screenshots/mobile-provider-profile.png` | TC-MP09 — provider profile with approval status and logout |
| `screenshots/mobile-admin-overview.png` | TC-MA02 — administrator Overview with stat cards and greeting |
| `screenshots/mobile-admin-value.png` | TC-MA03 — total booking value card with the not-revenue note |
| `screenshots/mobile-admin-users.png` | TC-MA06 — Users list with role/status filters and badges |
| `screenshots/mobile-admin-approve-confirm.png` | TC-MA06 — provider approval confirmation dialog |
| `screenshots/mobile-admin-services.png` | TC-MA09 — service detail sheet with archive confirmation |
| `screenshots/mobile-admin-bookings.png` | TC-MA10 — read-only booking detail sheet |
| `screenshots/mobile-admin-profile.png` | TC-MA13 — administrator profile with logout |
| `screenshots/mobile-pay-now.png` | TC-MPAY01 — accepted booking card with *Payment due* and **Pay now** |
| `screenshots/mobile-pay-confirm.png` | TC-MPAY02 — payment confirmation sheet with the simulated-payment notice |
| `screenshots/mobile-pay-success.png` | TC-MPAY03 — success banner and the Paid badge after payment |
| `screenshots/mobile-provider-paid.png` | TC-MPAY05 — provider request card with the *Paid* / *Awaiting payment* pill |

---

## Section 4 — Phase 14 mobile testing checklist (13 Dec 2026)

Consolidated practical checklist for the mobile app, organized by role.
**Type** distinguishes coverage:
- **[Auto]** — already proven by an automated suite on 13 Dec 2026 (`npm test` 214/214, `npm run test:jwt` 63/63, `npm run test:e2e` 137/137). The *Actual result* column cites the suite; no device is needed.
- **[Review]** — verified by code review only (no automated assertion, not executed on a device); device behaviour still required for full closure.
- **[Device]** — requires a physical device or emulator with Expo Go; **not run**, status *Pending (manual)*. Screenshot column must be filled in when performed.
- A row may combine markers (e.g. `[Auto]+[Device]`): the API half is proven, the UI half still needs a device.

### A. Customer

| Test ID | Type | Test objective | Preconditions | Steps | Expected result | Actual result | Status | Screenshot |
|---|---|---|---|---|---|---|---|---|
| TC-P14-C01 | [Auto] | Registration, login and validation | Server running, no account for the test email | Register valid customer; invalid email; weak password; duplicate; `role: admin`; login with wrong then correct password | 201 / 400 / 400 / 409 / 400 / 400 / 200 with JWT | `npm run test:e2e` A1–A8 — all as expected | Pass (automated) | n/a |
| TC-P14-C02 | [Review] | Session persistence across app restarts | Logged in once on device | Note: token is stored in the device keychain via `expo-secure-store` (`src/lib/tokenStorage.ts`) | Token survives an app restart; no re-login until expiry | Code-reviewed (SecureStore + `isExpired` skew); device behaviour not executed | Pending (manual) | `screenshots/mobile-session-persist.png` |
| TC-P14-C03 | [Auto]+[Device] | Service browsing, search and category filter | Catalogue has ≥1 active service | Open Home, open Explore, type a search term, tap a category chip, clear | Results update; empty search shows the empty state; chips reset correctly | Covered by API filters TC-E2E-05; UI by TC-MB10/11 | Pending (manual) for UI | `screenshots/mobile-explore-filters.png` |
| TC-P14-C04 | [Auto]+[Device] | Service details and booking creation | Approved provider with an active service | Open service → Book Now → pick today+3 → Confirm | 201; row appears under Upcoming as `pending` with the snapshot price | `npm run test:e2e` F1/F7 — API verified; device flow pending | Pass (automated API) / Pending (device) | `screenshots/mobile-booking-success.png` |
| TC-P14-C05 | [Auto] | Date validation | Booking screen open | Try yesterday, a malformed date and a date beyond +365 | Days disabled in the calendar; API returns 400 if forced | `npm run test:e2e` F3/F4/F6 — all 400 | Pass (automated) | `screenshots/mobile-booking-calendar-disabled.png` |
| TC-P14-C06 | [Auto] | Duplicate booking + rapid double-press | Existing open booking for that date | Repeat Confirm quickly; repeat for the same date | Second attempt → 409 message; button shows loading and ignores the double tap | `npm run test:e2e` F2 + F8 race (exactly one 201, one 409) | Pass (automated) | `screenshots/mobile-booking-duplicate.png` |
| TC-P14-C07 | [Auto] | Booking cancellation rules | One pending, one completed booking | Cancel pending (inline confirm); then try cancel on completed and on another customer's booking | Pending → success + row removed; completed → 409; foreign → 404 | `npm run test:e2e` X2–X6 | Pass (automated) | `screenshots/mobile-booking-details.png` |
| TC-P14-C08 | [Auto] | Booking history split and status legend | ≥1 upcoming and ≥1 historical booking | Open Bookings tab | Upcoming/History with counts; legend explains all four statuses | Legend added in Phase 13; API split verified TC-E2E-10/11 | Pending (manual) | `screenshots/mobile-bookings-list.png` |
| TC-P14-C09 | [Auto] | Simulated payment + duplicate prevention | Accepted, unpaid booking | Pay Now → sheet → Confirm; confirm twice; check DB amount | 201 at snapshot amount; second → 409; one `succeeded` row; Paid badge appears | `npm run test:e2e` H1–H3, N34 | Pass (automated) | `screenshots/mobile-pay-success.png` |
| TC-P14-C10 | [Auto] | Payment edge cases | Pending and rejected bookings exist | Try Pay Now on pending/rejected; another customer pays yours | 409 / 409 / 404 with no row stored | `npm run test:e2e` X8, N13, H8/H9 | Pass (automated) | n/a |
| TC-P14-C11 | [Auto]+[Device] | Expired / invalid token handling | Token expired or tampered | Any list load, any submit | *Sign in again* state with no retry loop; API 401/403 | API 401s proven TC-E2E-12 N1–N4; UI state TC-MB08 pending | Pass (automated API) / Pending (device) | `screenshots/mobile-session-expired.png` |
| TC-P14-C12 | [Device] | Server unavailable / network timeout | Dev server stopped or airplane mode on | Load a list, pull to refresh, submit a form | Friendly *could not reach the server* error + retry; 10 s client timeout; no auto-retry loop | Not run | Pending (manual) | `screenshots/mobile-network-error.png` |
| TC-P14-C13 | [Device] | Profile and logout | Logged in | Open Profile → Log out → press Back | Live `/me` data; token cleared; Back does not reopen the dashboard | Not run | Pending (manual) | `screenshots/mobile-customer-profile.png` |

### B. Provider

| Test ID | Type | Test objective | Preconditions | Steps | Expected result | Actual result | Status | Screenshot |
|---|---|---|---|---|---|---|---|---|
| TC-P14-P01 | [Auto] | Registration pending approval | None | Register provider; try login before approval | 201; login → 403 with the pending message | `npm run test:e2e` B1–B3 | Pass (automated) | n/a |
| TC-P14-P02 | [Auto] | Admin approval unlocks the provider | Admin account exists | Admin approves; provider logs in; reads `/me` | Approve → 200; login → 200 `active` provider | `npm run test:e2e` C1–C7 | Pass (automated) | `screenshots/mobile-admin-approve-confirm.png` |
| TC-P14-P03 | [Auto]+[Device] | Home dashboard statistics | Approved provider with services and requests | Open Home, pull to refresh | Greeting, approval pill, stat numbers match `/services/mine` + `/bookings/requests`; completed value labelled as booking value, not earnings | Not run (metric derivation verified against SQL in TC-E2E-10 J9/J10) | Pending (manual) | `screenshots/mobile-provider-home.png` |
| TC-P14-P04 | [Auto] | Service create / edit validation | Approved provider | Create with valid data; then price 0 / −5 / `abc`, empty title/description, invalid category, empty body | Valid → 201; each invalid → 400 with the server message | `npm run test:e2e` D1–D8 | Pass (automated) | `screenshots/mobile-provider-service-form.png` |
| TC-P14-P05 | [Auto] | Service ownership isolation | Two approved providers | Provider B edits/deletes Provider A's service; check `/mine` lists | Both foreign writes → 404; target unchanged; lists isolated | `npm run test:e2e` D11, N14–N16 | Pass (automated) | n/a |
| TC-P14-P06 | [Auto]+[Device] | Service delete vs archive | One unused and one booked service | Delete each (confirmation dialog first) | Unused → removed; booked → archived with a message; row stays visible as Archived | Not run | Pending (manual) | `screenshots/mobile-provider-delete-confirm.png` |
| TC-P14-P07 | [Auto] | Incoming requests and accept/reject | Pending booking exists | Accept; then reject-after-accept, accept-twice, unknown action, foreign booking | Accept → 200; invalid transitions → 409; unknown → 400; foreign → 404 | `npm run test:e2e` G1–G6 | Pass (automated) | `screenshots/mobile-provider-requests.png` |
| TC-P14-P08 | [Auto] | Completion rules | Accepted booking, paid and unpaid variants | Complete unpaid; complete paid on date; complete before date; complete twice | Unpaid → 409; on date → 200; future date → 409; twice → 409 | `npm run test:e2e` I1–I3, X14, X17, X20 | Pass (automated) | n/a |
| TC-P14-P09 | [Auto] | Booking value and payment info | Completed + paid booking | Provider reads requests list | Paid/Awaiting-payment flags equal the payment table; price snapshot unchanged | `npm run test:e2e` H5, J2 | Pass (automated) | `screenshots/mobile-provider-paid.png` |
| TC-P14-P10 | [Auto] | Disabled provider restrictions | Approved provider | Admin disables → provider token call, login, public catalogue, booking attempt; reactivate | Token → 403; login → 403; services vanish; booking → 409; all restored after reactivation | `npm run test:e2e` N25–N32 | Pass (automated) | n/a |
| TC-P14-P11 | [Review]+[Device] | Role guard between areas | Provider session | Try to open `/(customer)` and `/(admin)` routes | Redirected to the provider area; customers/admins cannot enter `/(provider)` | Not run (route guards code-reviewed) | Pending (manual) | `screenshots/mobile-provider-role-guard.png` |
| TC-P14-P12 | [Device] | Profile and logout | Logged in provider | Open Profile → Log out | Live `/me` data incl. approval status; token cleared; returns to login | Not run | Pending (manual) | `screenshots/mobile-provider-profile.png` |

### C. Administrator

| Test ID | Type | Test objective | Preconditions | Steps | Expected result | Actual result | Status | Screenshot |
|---|---|---|---|---|---|---|---|---|
| TC-P14-A01 | [Auto] | Admin authentication and permission enforcement | Admin + non-admin accounts | Admin endpoints as anonymous / customer / provider; admin login; self-status change | 401 / 403 / 403; admin login 200; self-change blocked | `npm run test:e2e` C1, N7–N9; `npm test` TC-47/TC-61 | Pass (automated) | n/a |
| TC-P14-A02 | [Auto]+[Device] | Dashboard statistics | Any data set | Open Overview, pull to refresh | 8 stat cards match `GET /api/admin/stats`; pending shortcut deep-links to filtered Users | API equality proven TC-E2E-10 J5; UI pending | Pass (automated API) / Pending (device) | `screenshots/mobile-admin-overview.png` |
| TC-P14-A03 | [Auto] | Booking value honesty | Bookings exist | Read the Total booking value card (code review) + API | Sum of price snapshots labelled *not revenue*; completed value and simulated payments shown separately | API fields verified `npm test` TC-60; card copy reviewed Phase 13 | Pass (automated API) | `screenshots/mobile-admin-value.png` |
| TC-P14-A04 | [Device] | User search and filtering | ≥3 accounts with mixed roles/statuses | Search by name/email; tap role and status chips | Rows filter live; no-match shows the empty state | Not run (filter logic client-side) | Pending (manual) | `screenshots/mobile-admin-users.png` |
| TC-P14-A05 | [Auto] | Provider approval flow | Pending provider exists | Filter Pending → open detail → Approve (confirmation first) | Dialog → success → list refreshes; provider can then log in | `npm run test:e2e` C2–C5 | Pass (automated) | `screenshots/mobile-admin-approve-confirm.png` |
| TC-P14-A06 | [Auto] | Account disabling and reactivation | Active customer and provider | Disable each (confirmation first); attempt login; reactivate; login again | Disable → 200; login → 403; live tokens → 403; reactivate → login 200 | `npm run test:e2e` N20–N24, N25–N32 | Pass (automated) | `screenshots/mobile-admin-user-disable.png` |
| TC-P14-A07 | [Auto] | Self-protection | Admin's own row visible | Open own account in Users | No status action for self; role never editable | `npm test` TC-61 + Phase 13 code review | Pass (automated) | `screenshots/mobile-admin-self-protect.png` |
| TC-P14-A08 | [Auto]+[Device] | Service management (archive/reactivate) | Service with bookings | Open detail → Archive (confirmation states bookings are kept) → Reactivate | Archived → hidden from catalogue; history intact; reactivate restores; no row deleted | Not run (archive rules proven `npm test` TC-26) | Pending (manual) | `screenshots/mobile-admin-services.png` |
| TC-P14-A09 | [Auto]+[Device] | Booking monitoring (read-only) | Bookings exist | Open a booking detail sheet | Status, payment, price snapshot, read-only note; no transition actions anywhere | Not run (read-only API verified TC-45) | Pending (manual) | `screenshots/mobile-admin-bookings.png` |
| TC-P14-A10 | [Auto] | Data consistency after another role acts | Full workflow executed | After customer pays and provider completes: admin bookings, payments, users and stats | All show the same completed + paid booking with the same amounts; stats equal live SQL | `npm run test:e2e` J1–J11 (twice: mid- and end-test) | Pass (automated) | n/a |
| TC-P14-A11 | [Device] | Session expiry on any tab | Expired admin token | Open each tab | *Sign in again* state, no retry loop | Not run (401 handling shared with TC-P14-C11) | Pending (manual) | `screenshots/mobile-admin-session-expired.png` |
| TC-P14-A12 | [Device] | Profile and logout | Logged in admin | Open Profile → Log out | Live `/me` data; token cleared; back at login | Not run | Pending (manual) | `screenshots/mobile-admin-profile.png` |

### D. Cross-role workflow (steps A–J of the Phase 14 brief)

| Test ID | Type | Test objective | Preconditions | Steps | Expected result | Actual result | Status | Screenshot |
|---|---|---|---|---|---|---|---|---|
| TC-P14-X01 | [Auto] | Complete marketplace journey | Fresh isolated accounts | New customer registers → new provider registers → admin approves → provider creates service → customer discovers → books → provider accepts → customer pays → provider completes | Every step returns the documented status; each role sees the same booking progress | `npm run test:e2e` sections A–I, all Pass | Pass (automated) | n/a (API-level) |
| TC-P14-X02 | [Auto] | Three dashboards agree | Step X01 done | Compare customer `/mine`, provider `/requests`, admin `/bookings` + `/payments` + `/stats` + `/users`, and the public catalogue | Same status, same paid flag, same amount 42.75; statistics equal live SQL | `npm run test:e2e` J1–J11 | Pass (automated) | n/a |
| TC-P14-X03 | [Auto] | Database reflects every API change | Step X01 done | Read `users`, `services`, `bookings`, `payments` directly | Provider `active`; service active at 42.75; booking `completed` with snapshot; one `succeeded` payment equal to the snapshot | `npm run test:e2e` C2, D10, I3, H3 + cleanup verification | Pass (automated) | n/a |
| TC-P14-X04 | [Auto] | Cancelled / rejected / unpaid / paid rules | Workflow data | Exercise all four variants | Cancel → row deleted; rejected → not payable, not cancellable; unpaid accepted → completion blocked; paid → completes on date; forged amount ignored | `npm run test:e2e` X1–X20 | Pass (automated) | n/a |
| TC-P14-X05 | [Device] | Same journey through the UI | Three accounts on device/emulator | Repeat A–J tapping through the app | Identical outcomes to X01–X03, with banners, dialogs and badges updating after each step | Not run | Pending (manual) | `screenshots/mobile-e2e-*.png` (one per step) |
| TC-P14-X06 | [Auto] | Isolated test data | None | Run all three suites, then query for `tmp14.%` / `E2E %` rows | 0 temp users, services, bookings or payments remain; dev/demo data untouched | `npm run test:e2e` cleanup + `scripts/check-e2e-cleanup.js` → all 0 | Pass (automated) | n/a |

### Static verification (run 13 Dec 2026, Phase 14)

| Check | Command | Result |
|---|---|---|
| Integration suite | `npm test` | Pass — 214 / 214 |
| JWT suite | `npm run test:jwt` | Pass — 63 / 63 |
| End-to-end workflow | `npm run test:e2e` | Pass — 137 / 137 |
| Typecheck | `npx tsc --noEmit` (in `mobile/`) | Pass — no errors |
| Lint | `npx expo lint` (in `mobile/`) | Pass — no errors |
| Expo Doctor | `npx expo-doctor` (in `mobile/`) | Pass — 20/20 checks |
| Android bundle | `npx expo export --platform android` (in `mobile/`) | Pass — `dist/` produced, 1 HBC bundle |

---

*Notes: All automated tests use fictional temporary data (`tmp10a.*`, `tmp14.*`) that is deleted after each run; `scripts/check-e2e-cleanup.js` re-verifies that no Phase 14 rows remain. The provider-dashboard work (11 Dec 2026) changed `routes/services.js` (route order only — `GET /mine` now matches before `GET /:id`), extended `scripts/integration-test.js`, and added the mobile provider screens; no database schema or existing user data was changed. The administrator-dashboard work (11 Dec 2026) added `GET /api/admin/users` and two additive stats fields (`bookings_value_total`, `bookings_value_completed`) to `routes/admin.js`, extended `scripts/integration-test.js`, and replaced the mobile `admin-dashboard` placeholder with the `(admin)` route group; no database schema or existing user data was changed. The simulated-payment work (11 Dec 2026) made **no backend change at all** — it reuses the existing `POST /api/payments` endpoint and the `payments` table (`booking_id UNIQUE`, amount from the booking price snapshot) — and only extended `scripts/integration-test.js` and `scripts/jwt-test.js` plus the mobile screens; no database schema or existing user data was changed. The Phase 14 work (13 Dec 2026) added **only** `scripts/e2e-workflow-test.js`, `scripts/check-e2e-cleanup.js` and the `test:e2e` npm script — no application code, backend route or schema was changed, because the end-to-end review found no functional bug to fix.*
