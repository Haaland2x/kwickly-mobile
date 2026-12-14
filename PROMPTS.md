# Run one prompt at a time
1. Plan: Inspect schema.sql, connection.js, .env.example and AGENTS.md. Plan local MySQL setup and secure session authentication. No edits. Keep concise.
2. Build: Implement approved MySQL setup, secure seed accounts, registration/login/logout/session and role protection. Add server regex validation, password hashing and CSRF protection. Connect existing forms. Test.
3. Build: Replace preview GET /api/services with parameterized MySQL SELECT. Preserve jQuery AJAX filters. Implement provider-owned INSERT, UPDATE and DELETE for unused services; archive booked services. Test CRUD and ownership.
4. Build: Implement booking requests, customer history and provider accept/reject/complete. Validate dates and ownership. Connect existing dashboards. Test transitions.
5. Build: Implement admin user list, provider approval, account disabling, service management and booking list. Test authorization.
6. Build: Verify all eight course requirements in AGENTS.md, including regex, SQL CRUD and jQuery AJAX. Remove demo data. Fix confirmed bugs only. Prepare test cases and identify screenshots to capture. Report actual results, not assumed passes.
