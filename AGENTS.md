# Kwickly
MVP: HTML/CSS/JS, jQuery, Express, MySQL. Roles: customer, provider, admin.
- Implement only the current task; inspect relevant files only.
- Reuse shared CSS and existing layouts. No new frameworks.
- Simulated payments only (single fixed price snapshot per booking): no real transactions, card fields or payment gateways. No reviews, messaging, notifications or maps.
- Hash passwords; use sessions, CSRF protection, parameterized SQL, server validation and role/ownership checks. Never trust client roles or IDs. No public admin registration.
- Customers start active; providers start pending until admin approval. Disabled accounts cannot act.
- Only active services from active providers are publicly visible. DELETE unused provider-owned services; archive services referenced by bookings.
- Booking transitions: pending -> accepted/rejected; accepted -> completed. Only owning provider changes status.
- Ask before schema changes. Never expose secrets. Use fictional test data.
- Test changes; report changed files, results and blockers briefly. Stop after task.
- Static dashboard pages currently contain demo data only; replace with authorized API data before use.

Mandatory course requirements: registration/login/sessions, MySQL, SELECT/INSERT/UPDATE/DELETE, at least 3 functional pages, regex input validation (client and server), jQuery AJAX, booking business logic, test cases and screenshots of successful operations.
Design: Modern Emerald; use existing CSS variables and layouts. No redesign.
The current GET /api/services is a fictional preview; replace with parameterized MySQL queries, keeping the response shape and jQuery AJAX UI. Do not count demo data as database integration.
