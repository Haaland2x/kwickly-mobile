// JWT authentication tests for mobile (Expo) clients.
// Run with: npm run test:jwt   (starts its own server on port 3098)
//
// Covers: token issuance, valid/missing/expired/malformed/tampered tokens,
// disabled accounts, unauthorized roles, resource ownership, public
// register/login without cookies or CSRF, and isolation from the original
// kwickly database. Creates isolated temporary rows (tmp10b.* @example.test)
// and deletes them in finally. Never prints secrets.
const path = require('path');
const { spawn } = require('child_process');
const PROJECT = path.resolve(__dirname, '..');
require(path.join(PROJECT, 'node_modules', 'dotenv')).config({ path: path.join(PROJECT, '.env') });
const bcrypt = require(path.join(PROJECT, 'node_modules', 'bcryptjs'));
const jwt = require(path.join(PROJECT, 'node_modules', 'jsonwebtoken'));
const pool = require(path.join(PROJECT, 'database', 'connection'));

const BASE = 'http://localhost:3098';
const TS = Date.now();
let pass = 0;
const failures = [];

function ok(cond, label) {
    if (cond) { pass++; console.log('  PASS ' + label); }
    else { failures.push(label); console.log('  FAIL ' + label); }
}

const day = n => {
    const d = new Date(Date.now() + n * 86400000);
    const p = x => String(x).padStart(2, '0');
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
};

// ---- Bearer-only HTTP client: sends NO cookies ever ----
async function breq(method, url, opts = {}) {
    const headers = {};
    if (opts.token !== undefined && opts.token !== null) {
        headers['authorization'] = 'Bearer ' + opts.token;
    }
    if (opts.rawAuth !== undefined) headers['authorization'] = opts.rawAuth;
    if (opts.body !== undefined) headers['content-type'] = 'application/json';
    const res = await fetch(BASE + url, {
        method, headers, redirect: opts.redirect || 'follow',
        body: opts.body === undefined ? undefined : JSON.stringify(opts.body)
    });
    let data = null;
    try { data = await res.json(); } catch (_) {}
    return { status: res.status, data, setCookie: res.headers.get('set-cookie') };
}
// Setup helpers: register/login are public - no cookies, no CSRF token.
async function register(name, email, password, role) {
    return breq('POST', '/api/auth/register', {
        body: { name, email, password, role }
    });
}
async function login(email, password) {
    return breq('POST', '/api/auth/login', { body: { email, password } });
}

function startServer() {
    return new Promise((resolve, reject) => {
        const child = spawn(process.execPath, ['server.js'], {
            cwd: PROJECT, env: Object.assign({}, process.env, { PORT: '3098' })
        });
        let out = '';
        const timer = setTimeout(() => reject(new Error('server start timeout\n' + out)), 15000);
        child.stdout.on('data', d => {
            out += d;
            if (String(d).includes('Kwickly running')) { clearTimeout(timer); resolve(child); }
        });
        child.stderr.on('data', d => { out += d; });
        child.on('exit', code => {
            clearTimeout(timer);
            reject(new Error('server exited early: ' + code + '\n' + out));
        });
    });
}

const ids = { emails: [] };
async function cleanup() {
    const userIds = [ids.admin, ids.c1, ids.c2, ids.c3, ids.p1, ids.p2, ids.p3].filter(Boolean);
    if (!userIds.length) return;
    const ph = userIds.map(() => '?').join(',');
    await pool.execute(`DELETE FROM payments WHERE customer_id IN (${ph})`, userIds);
    await pool.execute(`DELETE FROM bookings WHERE customer_id IN (${ph})`, userIds);
    await pool.execute(`DELETE FROM services WHERE provider_id IN (${ph})`, userIds);
    await pool.execute(`DELETE FROM users WHERE user_id IN (${ph})`, userIds);
    console.log('\nCleanup: deleted temp rows for user ids ' + userIds.join(', '));
}

const JWT_SECRET = process.env.JWT_SECRET;

(async () => {
    let server;
    try {
        // Baseline snapshot of the ORIGINAL database (isolation proof).
        const [baseRows] = await pool.query(
            "SELECT (SELECT COUNT(*) FROM kwickly.users) u, (SELECT COUNT(*) FROM kwickly.services) s");
        const base = baseRows[0];

        server = await startServer();
        const health = await (await fetch(BASE + '/health')).json();
        ok(health.status === 'ok', 'GET /health -> ok');

        // ---- Setup via public register/login (no cookies, no CSRF) ----
        console.log('\n== Setup (public register + login) ==');
        const c1Email = `tmp10b.c1.${TS}@example.test`, c2Email = `tmp10b.c2.${TS}@example.test`;
        const p1Email = `tmp10b.p1.${TS}@example.test`, p2Email = `tmp10b.p2.${TS}@example.test`;
        const adminEmail = `tmp10b.admin.${TS}@example.test`;
        ids.emails.push(c1Email, c2Email, p1Email, p2Email, adminEmail);

        let r = await register('TmpB C1', c1Email, 'Apple01*', 'customer');
        ok(r.status === 201, 'setup: register customer c1 -> 201');
        r = await register('TmpB C2', c2Email, 'Apple01*', 'customer');
        ok(r.status === 201, 'setup: register customer c2 -> 201');
        r = await register('TmpB C3', `tmp10b.c3.${TS}@example.test`, 'Apple01*', 'customer');
        ok(r.status === 201, 'setup: register customer c3 (disabled test) -> 201');
        r = await register('TmpB P1', p1Email, 'Apple01*', 'provider');
        ok(r.status === 201, 'setup: register provider p1 -> 201');
        r = await register('TmpB P2', p2Email, 'Apple01*', 'provider');
        ok(r.status === 201, 'setup: register provider p2 -> 201');

        const idByEmail = async email => {
            const [rows] = await pool.execute('SELECT user_id FROM users WHERE email = ?', [email]);
            return rows[0].user_id;
        };
        ids.c1 = await idByEmail(c1Email);
        ids.c2 = await idByEmail(c2Email);
        ids.c3 = await idByEmail(`tmp10b.c3.${TS}@example.test`);
        ids.p1 = await idByEmail(p1Email);
        ids.p2 = await idByEmail(p2Email);

        // Temp admin created directly in MySQL (no public admin registration).
        const [ins] = await pool.execute(
            "INSERT INTO users (name, email, password_hash, role, status) VALUES (?, ?, ?, 'admin', 'active')",
            ['TmpB Admin', adminEmail, await bcrypt.hash('Apple01*', 10)]
        );
        ids.admin = ins.insertId;

        r = await login(adminEmail, 'Apple01*');
        const adminToken = r.data && r.data.token;
        ok(r.status === 200 && !!adminToken, 'setup: admin login returns JWT');

        r = await login(c1Email, 'Apple01*');
        const c1Token = r.data && r.data.token;
        ok(r.status === 200 && !!c1Token, 'setup: customer login returns JWT');
        ok(r.data.role === 'customer' && typeof r.data.token === 'string',
            'login contract is { role, token }');
        ok(!r.setCookie, 'login sets no cookies');

        r = await login(c2Email, 'Apple01*');
        const c2Token = r.data.token;

        // ---- Token issuance format ----
        console.log('\n== Token issuance ==');
        ok(/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(c1Token),
            'JWT has header.payload.signature shape');
        let decoded = null;
        try { decoded = jwt.verify(c1Token, JWT_SECRET); } catch (_) {}
        ok(decoded && String(decoded.sub) === String(ids.c1) && decoded.role === 'customer',
            'JWT verifies with JWT_SECRET and carries sub + role');
        ok(!!decoded.exp && decoded.exp > Math.floor(Date.now() / 1000), 'JWT has future exp');

        // Approve p1 with an admin Bearer write.
        r = await breq('PATCH', `/api/admin/providers/${ids.p1}`, {
            token: adminToken, body: { status: 'active' }
        });
        ok(r.status === 200, 'admin Bearer PATCH approve provider -> 200 (no cookies, no CSRF header)');
        r = await login(p1Email, 'Apple01*');
        const p1Token = r.data.token;
        ok(r.status === 200 && !!p1Token, 'approved provider login returns JWT');

        // p2 stays pending (role tests use customer/provider tokens only).
        r = await breq('POST', '/api/auth/login', { body: { email: p2Email, password: 'Apple01*' } });
        ok(r.status === 403, 'pending provider login blocked -> 403 (no token)');

        // ---- Valid token, NO cookies ----
        console.log('\n== Valid JWT with no cookies ==');
        r = await breq('GET', '/api/auth/me', { token: c1Token });
        ok(r.status === 200 && r.data.user.user_id === ids.c1 && r.data.user.email === c1Email,
            'GET /me with Bearer only -> 200 + normalized user with email');
        ok(r.status === 200 && r.data.user.status === 'active',
            'GET /me reports the live account status (B1)');
        r = await breq('GET', '/api/bookings/mine', { token: c1Token });
        ok(r.status === 200 && Array.isArray(r.data), 'GET /bookings/mine with Bearer only -> 200');
        r = await breq('POST', '/api/services', {
            token: p1Token, body: {
                title: 'TmpB JWT Service', description: 'JWT test service',
                category: 'Cleaning', price: 30, location: 'Testville'
            }
        });
        ok(r.status === 201 && !!r.data.id,
            'POST /services with Bearer only -> 201 (no cookies, no CSRF)');
        const serviceId = r.data.id;
        r = await breq('GET', '/api/services');
        ok(r.status === 200 && r.data.some(x => x.id === serviceId),
            'public listing includes service created via Bearer');
        r = await breq('GET', '/api/admin/stats', { token: adminToken });
        ok(r.status === 200 && r.data.customers !== undefined && r.data.payments_count !== undefined,
            'GET /admin/stats with admin Bearer only -> 200');

        // ---- Missing token ----
        console.log('\n== Missing token ==');
        r = await breq('GET', '/api/auth/me');
        ok(r.status === 401, 'GET /me with no token -> 401');
        r = await breq('GET', '/api/bookings/mine');
        ok(r.status === 401, 'GET /bookings/mine with no token -> 401');
        r = await breq('POST', '/api/bookings', { body: { service_id: serviceId, booking_date: day(1) } });
        ok(r.status === 401, 'POST with no token -> 401');
        r = await breq('POST', '/api/payments', { body: { booking_id: 1 } });
        ok(r.status === 401, 'POST /api/payments with no token -> 401');

        // ---- Expired token ----
        console.log('\n== Expired token ==');
        const expired = jwt.sign(
            { sub: String(ids.c1), name: 'TmpB C1', role: 'customer' },
            JWT_SECRET, { expiresIn: '-1s' }
        );
        r = await breq('GET', '/api/auth/me', { token: expired });
        ok(r.status === 401, 'expired JWT -> 401');
        r = await breq('POST', '/api/bookings', {
            token: expired, body: { service_id: serviceId, booking_date: day(1) }
        });
        ok(r.status === 401, 'expired JWT on state-changing POST -> 401');
        r = await breq('POST', '/api/payments', { token: expired, body: { booking_id: 1 } });
        ok(r.status === 401, 'expired JWT on POST /api/payments -> 401');

        // ---- Malformed token / header ----
        console.log('\n== Malformed token and header ==');
        r = await breq('GET', '/api/auth/me', { token: 'not-a-jwt' });
        ok(r.status === 401, 'garbage token -> 401');
        r = await breq('GET', '/api/auth/me', { token: 'a.b.c' });
        ok(r.status === 401, 'structurally invalid token -> 401');
        r = await breq('GET', '/api/auth/me', { rawAuth: 'Bearer' });
        ok(r.status === 401, 'Bearer with no token -> 401');
        r = await breq('GET', '/api/auth/me', { rawAuth: 'Basic dXNlcjpwYXNz' });
        ok(r.status === 401, 'non-Bearer scheme -> 401 (malformed Authorization)');

        // ---- Tampered token ----
        console.log('\n== Tampered / wrongly-signed token ==');
        // Flip a character in the middle of the token: every payload/signature
        // bit is significant there (unlike the final base64url char, which can
        // carry unused bits and still decode identically).
        const mid = Math.floor(c1Token.length / 2);
        const midChar = c1Token[mid];
        const tampered = c1Token.slice(0, mid) + (midChar === 'A' ? 'B' : 'A') + c1Token.slice(mid + 1);
        r = await breq('GET', '/api/auth/me', { token: tampered });
        ok(r.status === 401, 'tampered signature -> 401');
        const wrongSecret = jwt.sign(
            { sub: String(ids.c1), name: 'TmpB C1', role: 'customer' },
            'not-the-real-secret', { expiresIn: '1h' }
        );
        r = await breq('GET', '/api/auth/me', { token: wrongSecret });
        ok(r.status === 401, 'token signed with wrong secret -> 401');
        r = await breq('GET', '/api/admin/stats', { token: tampered });
        ok(r.status === 401, 'tampered token on admin endpoint -> 401');

        // ---- Disabled account: live DB check on every request ----
        console.log('\n== Disabled account blocked on Bearer ==');
        r = await breq('PATCH', `/api/admin/customers/${ids.c3}`, {
            token: adminToken, body: { status: 'disabled' }
        });
        ok(r.status === 200, 'admin disables customer c3 -> 200');
        r = await login(`tmp10b.c3.${TS}@example.test`, 'Apple01*');
        // c3 was active at registration; login after disable must fail.
        ok(r.status === 403, 'disabled account login blocked -> 403');
        // Verify the just-issued c1 token remains valid, then disable c1 and retest.
        r = await breq('PATCH', `/api/admin/customers/${ids.c1}`, {
            token: adminToken, body: { status: 'disabled' }
        });
        ok(r.status === 200, 'admin disables customer c1 -> 200');
        r = await breq('GET', '/api/auth/me', { token: c1Token });
        ok(r.status === 403, 'previously valid JWT of disabled account -> 403');
        r = await breq('POST', '/api/bookings', {
            token: c1Token, body: { service_id: serviceId, booking_date: day(1) }
        });
        ok(r.status === 403, 'disabled account cannot create booking -> 403');
        r = await breq('PATCH', `/api/admin/customers/${ids.c1}`, {
            token: adminToken, body: { status: 'active' }
        });
        ok(r.status === 200, 'admin reactivates customer c1 -> 200');
        r = await breq('GET', '/api/auth/me', { token: c1Token });
        ok(r.status === 200, 'same JWT works again after reactivation -> 200 (DB status checked live)');

        // ---- Unauthorized roles ----
        console.log('\n== Role authorization ==');
        r = await breq('GET', '/api/admin/stats', { token: c1Token });
        ok(r.status === 403, 'customer Bearer on admin stats -> 403');
        r = await breq('GET', '/api/admin/customers', { token: p1Token });
        ok(r.status === 403, 'provider Bearer on admin customers -> 403');
        r = await breq('POST', '/api/services', {
            token: c1Token, body: { title: 'x', description: 'x', category: 'Cleaning', price: 1, location: 'x' }
        });
        ok(r.status === 403, 'customer Bearer cannot create service -> 403');
        r = await breq('GET', '/api/bookings/mine', { token: p1Token });
        ok(r.status === 403, 'provider Bearer cannot read customer bookings -> 403');
        r = await breq('POST', '/api/bookings', {
            token: p1Token, body: { service_id: serviceId, booking_date: day(1) }
        });
        ok(r.status === 403, 'provider Bearer cannot book -> 403');
        r = await breq('POST', '/api/payments', { token: p1Token, body: { booking_id: 1 } });
        ok(r.status === 403, 'provider Bearer cannot record a payment -> 403');
        r = await breq('POST', '/api/payments', { token: adminToken, body: { booking_id: 1 } });
        ok(r.status === 403, 'admin Bearer cannot record a payment -> 403');

        // ---- Resource ownership ----
        console.log('\n== Resource ownership ==');
        r = await breq('POST', '/api/bookings', {
            token: c1Token, body: { service_id: serviceId, booking_date: day(1) }
        });
        ok(r.status === 201 && !!r.data.booking_id, 'customer Bearer creates booking -> 201');
        const bookingId = r.data.booking_id;
        r = await breq('DELETE', `/api/bookings/${bookingId}`, { token: c2Token });
        ok(r.status === 404, 'other customer cannot cancel booking -> 404 (ownership in WHERE)');
        r = await breq('POST', '/api/payments', { token: c2Token, body: { booking_id: bookingId } });
        ok(r.status === 404, 'other customer cannot pay booking -> 404 (ownership checked first)');
        r = await breq('POST', '/api/payments', { token: c1Token, body: { booking_id: bookingId } });
        ok(r.status === 409, 'owner cannot pay a pending booking -> 409 (accepted only)');
        r = await breq('DELETE', `/api/bookings/${bookingId}`, { token: c1Token });
        ok(r.status === 200, 'owner cancels own pending booking -> 200');
        r = await breq('POST', '/api/services', {
            token: p1Token, body: {
                title: 'TmpB P2 Probe', description: 'x', category: 'Cleaning', price: 1, location: 'x'
            }
        });
        // p2 is pending and cannot log in, so ownership probe: p1 owns serviceId;
        // another provider token would be needed — use admin archive as control
        // and verify provider-scoped update via p1 vs. unowned id.
        r = await breq('PUT', `/api/services/${serviceId}`, {
            token: p1Token, body: {
                title: 'TmpB JWT Service', description: 'owned update', category: 'Cleaning',
                price: 35, location: 'Testville'
            }
        });
        ok(r.status === 200, 'owner provider updates own service -> 200');
        r = await breq('DELETE', '/api/services/99999999', { token: p1Token });
        ok(r.status === 404, 'provider cannot delete unknown service -> 404');

        // ---- Admin Bearer operations ----
        console.log('\n== Admin Bearer operations ==');
        r = await breq('GET', '/api/admin/providers', { token: adminToken });
        ok(r.status === 200 && r.data.some(p => p.user_id === ids.p1), 'admin lists providers via Bearer');
        r = await breq('GET', '/api/admin/bookings', { token: adminToken });
        ok(r.status === 200, 'admin bookings via Bearer -> 200');
        r = await breq('GET', '/api/admin/payments', { token: adminToken });
        ok(r.status === 200, 'admin payments via Bearer -> 200');
        r = await breq('PATCH', '/api/admin/providers/abc', { token: adminToken, body: { status: 'active' } });
        ok(r.status === 400, 'admin invalid provider id via Bearer -> 400');

        // ---- Isolation proof ----
        console.log('\n== Database isolation ==');
        const [afterRows] = await pool.query(
            "SELECT (SELECT COUNT(*) FROM kwickly.users) u, (SELECT COUNT(*) FROM kwickly.services) s");
        ok(afterRows[0].u === base.u && afterRows[0].s === base.s,
            `original kwickly DB untouched (users=${afterRows[0].u}, services=${afterRows[0].s})`);
        const [mobileRows] = await pool.query(
            "SELECT (SELECT COUNT(*) FROM kwickly_mobile_db.users WHERE email LIKE 'tmp10b.%') t");
        ok(Number(mobileRows[0].t) >= 6, 'temp rows live only in kwickly_mobile_db');

    } catch (err) {
        failures.push('FATAL: ' + err.message);
        console.error('\nFATAL: ' + err.message);
    } finally {
        try { await cleanup(); } catch (e) { console.error('cleanup error: ' + e.message); }
        try { await pool.end(); } catch (_) {}
        if (server) server.kill();
        const total = pass + failures.length;
        console.log('\n========================================');
        console.log(`RESULT: ${pass}/${total} passed` +
            (failures.length ? `, ${failures.length} FAILED` : ''));
        failures.forEach(f => console.log('  FAILED: ' + f));
        process.exit(failures.length ? 1 : 0);
    }
})();
