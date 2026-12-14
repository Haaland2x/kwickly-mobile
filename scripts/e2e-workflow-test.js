// Kwickly Phase 14 end-to-end cross-role workflow test.
//
// Walks the complete marketplace journey A-J with isolated temporary data:
//   customer registers -> provider registers -> admin approves provider ->
//   provider creates a service -> customer discovers it -> books it ->
//   provider accepts -> customer pays (simulated) -> provider completes ->
//   every dashboard and the database agree.
// Then exercises the alternate lifecycles (cancel, reject, unpaid-complete
// blocked, complete-before-date blocked) and the negative / edge-case matrix
// (validation, ownership, transitions, disabled accounts, bad tokens,
// concurrency, empty results, unreachable server).
//
// Run with: npm run test:e2e   (starts its own server on port 3100; the dev
// server on 4000 and the integration suite on 3099 are untouched). Creates
// isolated tmp14.* rows and deletes them in finally. Never prints secrets.
const path = require('path');
const { spawn } = require('child_process');
const PROJECT = path.resolve(__dirname, '..');
require(path.join(PROJECT, 'node_modules', 'dotenv')).config({ path: path.join(PROJECT, '.env') });
const bcrypt = require(path.join(PROJECT, 'node_modules', 'bcryptjs'));
const jwt = require(path.join(PROJECT, 'node_modules', 'jsonwebtoken'));
const pool = require(path.join(PROJECT, 'database', 'connection'));

const BASE = 'http://localhost:3100';
const DEAD = 'http://localhost:3198';
const TS = Date.now();
let pass = 0;
const failures = [];

function ok(cond, label) {
    if (cond) { pass++; console.log('  PASS ' + label); }
    else { failures.push(label); console.log('  FAIL ' + label); }
}

function fmt(d) {
    const p = n => String(n).padStart(2, '0');
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
}
const day = n => fmt(new Date(Date.now() + n * 86400000));

// ---- Bearer-only HTTP client: sends NO cookies, ever (same as npm test) ----
function newClient() { return { token: null }; }
const main = newClient();
let adminC, c1C, c2C, p1C, p2C;

async function req(method, url, opts = {}) {
    const headers = {};
    if (opts.body !== undefined) headers['content-type'] = 'application/json';
    const token = opts.token !== undefined ? opts.token :
        (opts.client ? opts.client.token : null);
    if (token) headers['authorization'] = 'Bearer ' + token;
    const res = await fetch(BASE + url, {
        method, headers,
        body: opts.body === undefined ? undefined : JSON.stringify(opts.body)
    });
    let data = null;
    try { data = await res.json(); } catch (_) {}
    return { status: res.status, data };
}

async function login(client, email, password) {
    const r = await req('POST', '/api/auth/login', { body: { email, password } });
    if (r.status === 200 && r.data && r.data.token) client.token = r.data.token;
    return r;
}

function startServer() {
    return new Promise((resolve, reject) => {
        const child = spawn(process.execPath, ['server.js'], {
            cwd: PROJECT, env: Object.assign({}, process.env, { PORT: '3100' })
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

async function dbStats() {
    const q = async sql => { const [r] = await pool.query(sql); return Number(Object.values(r[0])[0]); };
    return {
        customers: await q("SELECT COUNT(*) FROM users WHERE role='customer'"),
        providers: await q("SELECT COUNT(*) FROM users WHERE role='provider'"),
        providers_pending: await q("SELECT COUNT(*) FROM users WHERE role='provider' AND status='pending'"),
        providers_active: await q("SELECT COUNT(*) FROM users WHERE role='provider' AND status='active'"),
        providers_disabled: await q("SELECT COUNT(*) FROM users WHERE role='provider' AND status='disabled'"),
        services_total: await q('SELECT COUNT(*) FROM services'),
        services_active: await q('SELECT COUNT(*) FROM services WHERE active=1'),
        services_archived: await q('SELECT COUNT(*) FROM services WHERE active=0'),
        bookings_total: await q('SELECT COUNT(*) FROM bookings'),
        bookings_pending: await q("SELECT COUNT(*) FROM bookings WHERE status='pending'"),
        bookings_accepted: await q("SELECT COUNT(*) FROM bookings WHERE status='accepted'"),
        bookings_rejected: await q("SELECT COUNT(*) FROM bookings WHERE status='rejected'"),
        bookings_completed: await q("SELECT COUNT(*) FROM bookings WHERE status='completed'"),
        bookings_value_total: await q('SELECT COALESCE(SUM(price),0) FROM bookings'),
        bookings_value_completed: await q("SELECT COALESCE(SUM(price),0) FROM bookings WHERE status='completed'"),
        payments_count: await q('SELECT COUNT(*) FROM payments'),
        payments_total: await q('SELECT COALESCE(SUM(amount),0) FROM payments')
    };
}

async function checkStats(label) {
    const api = await req('GET', '/api/admin/stats', { client: adminC });
    const db = await dbStats();
    const bad = api.status !== 200 ? ['http ' + api.status] :
        Object.keys(db).filter(k => Number(api.data[k]) !== db[k])
            .map(k => k + ': api=' + api.data[k] + ' db=' + db[k]);
    ok(bad.length === 0, label + (bad.length ? ' [' + bad.join(', ') + ']' : ''));
}

const ids = { emails: [] };
async function cleanup() {
    const userIds = [ids.admin, ids.c1, ids.c2, ids.p1, ids.p2].filter(Boolean);
    if (!userIds.length) return;
    const ph = userIds.map(() => '?').join(',');
    await pool.execute(`DELETE FROM payments WHERE customer_id IN (${ph})`, userIds);
    await pool.execute(`DELETE FROM bookings WHERE customer_id IN (${ph})`, userIds);
    await pool.execute(`DELETE FROM services WHERE provider_id IN (${ph})`, userIds);
    await pool.execute(`DELETE FROM users WHERE user_id IN (${ph})`, userIds);
    console.log('\nCleanup: deleted temp rows for user ids ' + userIds.join(', '));
    const [left] = await pool.execute(`SELECT COUNT(*) AS n FROM users WHERE user_id IN (${ph})`, userIds);
    ok(Number(left[0].n) === 0, 'cleanup left no temp users behind');
}

(async () => {
    let server;
    try {
        server = await startServer();
        const health = await (await fetch(BASE + '/health')).json();
        ok(health.status === 'ok', 'GET /health -> ok');

        // ================================================================
        console.log('\n== A. Customer registration ==');
        const c1Email = `tmp14.c1.${TS}@example.test`, c2Email = `tmp14.c2.${TS}@example.test`;
        const p1Email = `tmp14.p1.${TS}@example.test`, p2Email = `tmp14.p2.${TS}@example.test`;
        const adminEmail = `tmp14.admin.${TS}@example.test`;
        ids.emails.push(c1Email, c2Email, p1Email, p2Email, adminEmail);

        let r = await req('POST', '/api/auth/register', {
            body: { name: 'E2E Customer One', email: c1Email, password: 'Apple01*', role: 'customer' }
        });
        ok(r.status === 201, 'A1 register new customer -> 201');
        r = await req('POST', '/api/auth/register', {
            body: { name: 'Bad Email', email: 'not-an-email', password: 'Apple01*', role: 'customer' }
        });
        ok(r.status === 400, 'A2 register with invalid email -> 400');
        r = await req('POST', '/api/auth/register', {
            body: { name: 'Weak', email: `tmp14.weak.${TS}@example.test`, password: 'short', role: 'customer' }
        });
        ok(r.status === 400, 'A3 register with weak password -> 400');
        r = await req('POST', '/api/auth/register', {
            body: { name: 'Dup', email: c1Email, password: 'Apple01*', role: 'customer' }
        });
        ok(r.status === 409, 'A4 duplicate registration -> 409');
        r = await req('POST', '/api/auth/register', {
            body: { name: 'Evil', email: `tmp14.evil.${TS}@example.test`, password: 'EvilPass123', role: 'admin' }
        });
        ok(r.status === 400, 'A5 public admin registration -> 400');

        c1C = newClient();
        r = await login(c1C, c1Email, 'Apple01*');
        ok(r.status === 200 && r.data.role === 'customer' && typeof r.data.token === 'string',
            'A6 customer login -> 200 with role + JWT');
        r = await req('POST', '/api/auth/login', {
            body: { email: c1Email, password: 'WrongPass123' }
        });
        ok(r.status === 400, 'A7 incorrect password -> 400');
        r = await req('GET', '/api/auth/me', { client: c1C });
        ok(r.status === 200 && r.data.user.status === 'active' && r.data.user.role === 'customer',
            'A8 customer /me -> active customer profile');

        // ================================================================
        console.log('\n== B. Provider registration (pending) ==');
        r = await req('POST', '/api/auth/register', {
            body: { name: 'E2E Provider One', email: p1Email, password: 'Apple01*', role: 'provider' }
        });
        ok(r.status === 201, 'B1 register new provider -> 201');
        r = await req('POST', '/api/auth/register', {
            body: { name: 'E2E Provider Two', email: p2Email, password: 'Apple01*', role: 'provider' }
        });
        ok(r.status === 201, 'B2 register second provider -> 201');
        p1C = newClient(); p2C = newClient(); adminC = newClient(); c2C = newClient();
        r = await login(p1C, p1Email, 'Apple01*');
        ok(r.status === 403, 'B3 pending provider login blocked -> 403');

        // ================================================================
        console.log('\n== C. Administrator approves the provider ==');
        const idByEmail = async email => {
            const [rows] = await pool.execute('SELECT user_id FROM users WHERE email = ?', [email]);
            return rows[0].user_id;
        };
        ids.c1 = await idByEmail(c1Email);
        ids.p1 = await idByEmail(p1Email);
        ids.p2 = await idByEmail(p2Email);
        const [ins] = await pool.execute(
            "INSERT INTO users (name, email, password_hash, role, status) VALUES (?, ?, ?, 'admin', 'active')",
            ['E2E Admin', adminEmail, await bcrypt.hash('Apple01*', 10)]
        );
        ids.admin = ins.insertId;

        r = await login(adminC, adminEmail, 'Apple01*');
        ok(r.status === 200 && r.data.role === 'admin', 'C1 administrator login -> 200 admin JWT');
        r = await req('GET', '/api/admin/users', { client: adminC });
        const pendingRow = (r.data || []).find(u => u.user_id === ids.p1);
        ok(r.status === 200 && pendingRow && pendingRow.status === 'pending' &&
            Number(pendingRow.service_count) === 0,
            'C2 admin users list shows the new provider as pending with 0 services');
        r = await req('PATCH', `/api/admin/providers/${ids.p1}`, {
            client: adminC, body: { status: 'active' }
        });
        ok(r.status === 200, 'C3 approve pending provider -> 200');
        r = await req('PATCH', `/api/admin/providers/${ids.p2}`, {
            client: adminC, body: { status: 'active' }
        });
        ok(r.status === 200, 'C4 approve second provider -> 200');
        r = await login(p1C, p1Email, 'Apple01*');
        ok(r.status === 200, 'C5 approved provider can log in -> 200');
        r = await req('GET', '/api/auth/me', { client: p1C });
        ok(r.status === 200 && r.data.user.status === 'active' && r.data.user.role === 'provider',
            'C6 provider /me -> active provider profile');
        r = await login(p2C, p2Email, 'Apple01*');
        ok(r.status === 200, 'C7 second provider can log in -> 200');

        // ================================================================
        console.log('\n== D. Provider creates a service ==');
        const serviceBody = {
            title: 'E2E Signature Clean', description: 'Isolated end-to-end test service',
            category: 'Cleaning', price: 42.75, location: 'Testville'
        };
        r = await req('POST', '/api/services', { client: p1C, body: serviceBody });
        ok(r.status === 201 && Number.isInteger(r.data.id), 'D1 provider creates service -> 201 with id');
        const svcId = r.data.id;
        r = await req('POST', '/api/services', {
            client: p1C, body: Object.assign({}, serviceBody, { price: 0 })
        });
        ok(r.status === 400, 'D2 service with price 0 -> 400');
        r = await req('POST', '/api/services', {
            client: p1C, body: Object.assign({}, serviceBody, { price: -5 })
        });
        ok(r.status === 400, 'D3 service with negative price -> 400');
        r = await req('POST', '/api/services', {
            client: p1C, body: Object.assign({}, serviceBody, { price: 'abc' })
        });
        ok(r.status === 400, 'D4 service with non-numeric price -> 400');
        r = await req('POST', '/api/services', {
            client: p1C, body: Object.assign({}, serviceBody, { title: '' })
        });
        ok(r.status === 400, 'D5 service with empty title -> 400');
        r = await req('POST', '/api/services', {
            client: p1C, body: Object.assign({}, serviceBody, { description: '' })
        });
        ok(r.status === 400, 'D6 service with empty description -> 400');
        r = await req('POST', '/api/services', {
            client: p1C, body: Object.assign({}, serviceBody, { category: 'Cleaning!' })
        });
        ok(r.status === 400, 'D7 service with invalid category -> 400');
        r = await req('POST', '/api/services', { client: p1C, body: {} });
        ok(r.status === 400, 'D8 service with no fields -> 400');
        r = await req('POST', '/api/services', {
            client: c1C, body: serviceBody
        });
        ok(r.status === 403, 'D9 customer cannot create a service -> 403');
        r = await req('GET', '/api/services/mine', { client: p1C });
        const mineSvc = (r.data || []).find(s => s.id === svcId);
        ok(r.status === 200 && mineSvc && Number(mineSvc.active) === 1 &&
            mineSvc.price === '42.75',
            'D10 /services/mine lists the new service as active with price 42.75');
        r = await req('GET', '/api/services/mine', { client: p2C });
        ok(r.status === 200 && !(r.data || []).some(s => s.id === svcId),
            'D11 second provider /mine never contains the first provider service');

        // ================================================================
        console.log('\n== E. Customer discovers the service ==');
        r = await req('GET', '/api/services');
        const listed = (r.data || []).find(s => s.id === svcId);
        ok(r.status === 200 && listed && listed.provider_name === 'E2E Provider One',
            'E1 public catalogue lists the service with provider name');
        r = await req('GET', '/api/services?q=E2E');
        ok((r.data || []).some(s => s.id === svcId), 'E2 search q=E2E finds the service');
        r = await req('GET', '/api/services?category=Cleaning');
        ok((r.data || []).some(s => s.id === svcId), 'E3 category filter finds the service');
        r = await req('GET', '/api/services?maxPrice=40');
        ok(r.status === 200 && !(r.data || []).some(s => s.id === svcId),
            'E4 maxPrice=40 excludes the 42.75 service');
        r = await req('GET', '/api/services?maxPrice=50');
        ok((r.data || []).some(s => s.id === svcId), 'E5 maxPrice=50 includes the service');
        r = await req('GET', '/api/services?maxPrice=free');
        ok(r.status === 400, 'E6 invalid maxPrice filter -> 400');
        r = await req('GET', '/api/services?q=zzz-no-match-zzz14');
        ok(r.status === 200 && Array.isArray(r.data) && r.data.length === 0,
            'E7 empty result set -> 200 []');
        r = await req('GET', `/api/services/${svcId}`);
        ok(r.status === 200 && r.data.id === svcId && r.data.price === '42.75',
            'E8 service details -> 200 with price');
        r = await req('GET', '/api/services/abc');
        ok(r.status === 400, 'E9 invalid service id -> 400');

        // ================================================================
        console.log('\n== F. Customer creates a booking ==');
        r = await req('POST', '/api/bookings', {
            client: c1C, body: { service_id: svcId, booking_date: day(0) }
        });
        ok(r.status === 201 && Number.isInteger(r.data.booking_id), 'F1 book today -> 201 with booking id');
        const bMain = r.data.booking_id;
        r = await req('POST', '/api/bookings', {
            client: c1C, body: { service_id: svcId, booking_date: day(0) }
        });
        ok(r.status === 409, 'F2 duplicate open booking same date -> 409');
        r = await req('POST', '/api/bookings', {
            client: c1C, body: { service_id: svcId, booking_date: day(-1) }
        });
        ok(r.status === 400, 'F3 booking date in the past -> 400');
        r = await req('POST', '/api/bookings', {
            client: c1C, body: { service_id: svcId, booking_date: '2026-13-45' }
        });
        ok(r.status === 400, 'F4 malformed booking date -> 400');
        r = await req('POST', '/api/bookings', {
            client: c1C, body: { service_id: 'abc', booking_date: day(1) }
        });
        ok(r.status === 400, 'F5 malformed service id -> 400');
        r = await req('POST', '/api/bookings', {
            client: c1C, body: { service_id: svcId, booking_date: day(400) }
        });
        ok(r.status === 400, 'F6 date beyond the +365 window -> 400');
        r = await req('GET', '/api/bookings/mine', { client: c1C });
        const bRow = (r.data || []).find(b => b.booking_id === bMain);
        ok(r.status === 200 && bRow && bRow.status === 'pending' && bRow.price === '42.75' &&
            Number(bRow.paid) === 0 && bRow.provider_name === 'E2E Provider One' &&
            bRow.location === 'Testville' && /^\d{4}-\d{2}-\d{2}$/.test(bRow.booking_date),
            'F7 /bookings/mine shows the pending row with snapshot price and provider fields');

        // Rapid double-submit: two simultaneous creates for the same date must
        // not both succeed (transaction + FOR UPDATE serializes them).
        const race = await Promise.all([
            req('POST', '/api/bookings', { client: c1C, body: { service_id: svcId, booking_date: day(5) } }),
            req('POST', '/api/bookings', { client: c1C, body: { service_id: svcId, booking_date: day(5) } })
        ]);
        const raceCreated = race.filter(x => x.status === 201).length;
        ok(raceCreated === 1 && race.some(x => x.status === 409),
            'F8 rapid double-press: exactly one booking created, one 409');
        const raceId = race.find(x => x.status === 201).data.booking_id;

        // ================================================================
        console.log('\n== G. Provider accepts the booking ==');
        r = await req('PATCH', `/api/bookings/${bMain}`, { client: p1C, body: { action: 'accept' } });
        ok(r.status === 200, 'G1 provider accepts -> 200');
        r = await req('PATCH', `/api/bookings/${bMain}`, { client: p1C, body: { action: 'accept' } });
        ok(r.status === 409, 'G2 accept twice -> 409');
        r = await req('PATCH', `/api/bookings/${bMain}`, { client: p1C, body: { action: 'reject' } });
        ok(r.status === 409, 'G3 reject after accept -> 409');
        r = await req('PATCH', `/api/bookings/${bMain}`, { client: p1C, body: { action: 'explode' } });
        ok(r.status === 400, 'G4 unknown action -> 400');
        r = await req('PATCH', '/api/bookings/abc', { client: p1C, body: { action: 'accept' } });
        ok(r.status === 400, 'G5 malformed booking id -> 400');
        r = await req('PATCH', `/api/bookings/${bMain}`, { client: p2C, body: { action: 'accept' } });
        ok(r.status === 404, 'G6 foreign provider transition -> 404');
        r = await req('GET', '/api/bookings/requests', { client: p1C });
        const reqRow = (r.data || []).find(b => b.booking_id === bMain);
        ok(r.status === 200 && reqRow && reqRow.status === 'accepted' && Number(reqRow.paid) === 0,
            'G7 provider requests list shows accepted + unpaid');
        r = await req('GET', '/api/bookings/requests', { client: p2C });
        ok(r.status === 200 && !(r.data || []).some(b => b.booking_id === bMain),
            'G8 second provider requests list excludes the booking');
        r = await req('PATCH', `/api/bookings/${bMain}`, { client: c1C, body: { action: 'accept' } });
        ok(r.status === 403, 'G9 customer cannot transition a booking -> 403');

        // ================================================================
        console.log('\n== H. Customer pays (simulated) ==');
        r = await req('POST', '/api/payments', { client: c1C, body: { booking_id: bMain } });
        ok(r.status === 201 && r.data.payment.amount === '42.75' &&
            r.data.payment.status === 'succeeded',
            'H1 pay accepted booking -> 201 at the price snapshot');
        r = await req('POST', '/api/payments', { client: c1C, body: { booking_id: bMain } });
        ok(r.status === 409, 'H2 repeated payment -> 409');
        const [payRows] = await pool.execute(
            'SELECT amount, status, customer_id FROM payments WHERE booking_id = ?', [bMain]
        );
        ok(payRows.length === 1 && payRows[0].amount === '42.75' &&
            payRows[0].status === 'succeeded' && payRows[0].customer_id === ids.c1,
            'H3 database holds exactly one payment with the snapshot amount');
        r = await req('GET', '/api/bookings/mine', { client: c1C });
        const paidRow = (r.data || []).find(b => b.booking_id === bMain);
        ok(paidRow && Number(paidRow.paid) === 1 && paidRow.paid_amount === '42.75',
            'H4 customer list reports paid=1 with amount');
        r = await req('GET', '/api/bookings/requests', { client: p1C });
        const paidReq = (r.data || []).find(b => b.booking_id === bMain);
        ok(paidReq && Number(paidReq.paid) === 1, 'H5 provider list reports paid=1');
        r = await req('POST', '/api/payments', { client: c2C, body: { booking_id: bMain } });
        ok(r.status === 401, 'H6 another customer without login cannot pay -> 401');
        // Register the second customer here (kept late so A-C stay focused).
        r = await req('POST', '/api/auth/register', {
            body: { name: 'E2E Customer Two', email: c2Email, password: 'Apple01*', role: 'customer' }
        });
        ok(r.status === 201, 'H7 second customer registers -> 201');
        ids.c2 = await idByEmail(c2Email);
        await login(c2C, c2Email, 'Apple01*');
        r = await req('POST', '/api/payments', { client: c2C, body: { booking_id: bMain } });
        ok(r.status === 404, 'H8 another customer pays a foreign booking -> 404 (no row written)');
        const [foreignPay] = await pool.execute(
            'SELECT COUNT(*) AS n FROM payments WHERE booking_id = ? AND customer_id = ?',
            [bMain, ids.c2]
        );
        ok(Number(foreignPay[0].n) === 0, 'H9 no payment row stored for the foreign attempt');

        // ================================================================
        console.log('\n== I. Provider completes the booking ==');
        r = await req('PATCH', `/api/bookings/${bMain}`, { client: p1C, body: { action: 'complete' } });
        ok(r.status === 200, 'I1 complete a paid booking on its date -> 200');
        r = await req('PATCH', `/api/bookings/${bMain}`, { client: p1C, body: { action: 'complete' } });
        ok(r.status === 409, 'I2 complete twice -> 409');
        const [doneRows] = await pool.execute(
            'SELECT status, price FROM bookings WHERE booking_id = ?', [bMain]
        );
        ok(doneRows.length === 1 && doneRows[0].status === 'completed' &&
            doneRows[0].price === '42.75',
            'I3 database holds the completed booking with its snapshot price');

        // ================================================================
        console.log('\n== J. All three dashboards agree ==');
        r = await req('GET', '/api/bookings/mine', { client: c1C });
        const jCust = (r.data || []).find(b => b.booking_id === bMain);
        ok(jCust && jCust.status === 'completed' && Number(jCust.paid) === 1,
            'J1 customer dashboard: completed + paid');
        r = await req('GET', '/api/bookings/requests', { client: p1C });
        const jProv = (r.data || []).find(b => b.booking_id === bMain);
        ok(jProv && jProv.status === 'completed' && Number(jProv.paid) === 1,
            'J2 provider dashboard: completed + paid');
        r = await req('GET', '/api/admin/bookings', { client: adminC });
        const jAdmin = (r.data || []).find(b => b.booking_id === bMain);
        ok(jAdmin && jAdmin.status === 'completed' && Number(jAdmin.paid) === 1 &&
            jAdmin.paid_amount === '42.75' && jAdmin.customer_name === 'E2E Customer One',
            'J3 admin bookings: completed + paid + amount + names');
        r = await req('GET', '/api/admin/payments', { client: adminC });
        const jPay = (r.data || []).find(p => p.booking_id === bMain);
        ok(jPay && jPay.amount === '42.75' && jPay.status === 'succeeded' &&
            jPay.customer_name === 'E2E Customer One',
            'J4 admin payments: the simulated payment with customer + service');
        await checkStats('J5 admin statistics equal live SQL counts after the workflow');
        r = await req('GET', '/api/admin/users', { client: adminC });
        const provRow = (r.data || []).find(u => u.user_id === ids.p1);
        const custRow = (r.data || []).find(u => u.user_id === ids.c1);
        ok(provRow && provRow.status === 'active' && Number(provRow.service_count) === 1 &&
            Number(provRow.booking_count) >= 2,
            'J6 admin users: provider row shows 1 service and its bookings');
        ok(custRow && custRow.status === 'active', 'J7 admin users: customer row still active');
        r = await req('GET', '/api/services');
        ok((r.data || []).some(s => s.id === svcId),
            'J8 public catalogue still lists the active service');

        // Provider dashboard metrics derived exactly like mobile lib/metrics.ts.
        const q = async (sql, args) => { const [rows] = await pool.execute(sql, args); return Number(rows[0].n); };
        const sqlPending = await q(
            "SELECT COUNT(*) n FROM bookings b JOIN services s ON s.service_id=b.service_id WHERE s.provider_id=? AND b.status='pending'", [ids.p1]);
        const sqlAccepted = await q(
            "SELECT COUNT(*) n FROM bookings b JOIN services s ON s.service_id=b.service_id WHERE s.provider_id=? AND b.status='accepted'", [ids.p1]);
        const sqlCompleted = await q(
            "SELECT COUNT(*) n FROM bookings b JOIN services s ON s.service_id=b.service_id WHERE s.provider_id=? AND b.status='completed'", [ids.p1]);
        const sqlRejected = await q(
            "SELECT COUNT(*) n FROM bookings b JOIN services s ON s.service_id=b.service_id WHERE s.provider_id=? AND b.status='rejected'", [ids.p1]);
        r = await req('GET', '/api/bookings/requests', { client: p1C });
        const counts = { pending: 0, accepted: 0, completed: 0, rejected: 0 };
        (r.data || []).forEach(b => { counts[b.status] = (counts[b.status] || 0) + 1; });
        ok(counts.pending === sqlPending && counts.accepted === sqlAccepted &&
            counts.completed === sqlCompleted && counts.rejected === sqlRejected,
            'J9 provider request counts equal SQL (' +
            `pending=${counts.pending}, accepted=${counts.accepted}, completed=${counts.completed}, rejected=${counts.rejected})`);
        r = await req('GET', '/api/services/mine', { client: p1C });
        const activeCount = (r.data || []).filter(s => Number(s.active) === 1).length;
        const sqlActive = await q('SELECT COUNT(*) n FROM services WHERE provider_id=? AND active=1', [ids.p1]);
        ok(activeCount === sqlActive, 'J10 provider active-service count equals SQL');
        r = await req('GET', '/api/bookings/mine', { client: c1C });
        const custCount = await q('SELECT COUNT(*) n FROM bookings WHERE customer_id=?', [ids.c1]);
        ok((r.data || []).length === custCount,
            'J11 customer booking list length equals SQL (' + custCount + ' rows)');

        // ================================================================
        console.log('\n== Alternate lifecycle: cancel / reject / unpaid / early ==');
        // Cancel: pending -> hard delete.
        r = await req('POST', '/api/bookings', {
            client: c1C, body: { service_id: svcId, booking_date: day(6) }
        });
        ok(r.status === 201, 'X1 second booking created -> 201');
        const bCancel = r.data.booking_id;
        r = await req('DELETE', `/api/bookings/${bCancel}`, { client: c1C });
        ok(r.status === 200, 'X2 customer cancels own pending booking -> 200');
        r = await req('DELETE', `/api/bookings/${bCancel}`, { client: c1C });
        ok(r.status === 404, 'X3 cancel twice -> 404');
        const [cancelRows] = await pool.execute(
            'SELECT COUNT(*) AS n FROM bookings WHERE booking_id = ?', [bCancel]
        );
        ok(Number(cancelRows[0].n) === 0, 'X4 cancelled booking row is gone from the database');
        r = await req('DELETE', `/api/bookings/${bMain}`, { client: c1C });
        ok(r.status === 409, 'X5 cancel a completed booking -> 409');
        r = await req('DELETE', `/api/bookings/${bMain}`, { client: c2C });
        ok(r.status === 404, 'X6 cancel another customer booking -> 404');

        // Reject: pending -> rejected, not payable, not cancellable.
        r = await req('POST', '/api/bookings', {
            client: c1C, body: { service_id: svcId, booking_date: day(7) }
        });
        const bReject = r.data.booking_id;
        r = await req('PATCH', `/api/bookings/${bReject}`, { client: p1C, body: { action: 'reject' } });
        ok(r.status === 200, 'X7 provider rejects -> 200');
        r = await req('POST', '/api/payments', { client: c1C, body: { booking_id: bReject } });
        ok(r.status === 409, 'X8 pay a rejected booking -> 409');
        r = await req('DELETE', `/api/bookings/${bReject}`, { client: c1C });
        ok(r.status === 409, 'X9 cancel a rejected booking -> 409');
        r = await req('PATCH', `/api/bookings/${bReject}`, { client: p1C, body: { action: 'accept' } });
        ok(r.status === 409, 'X10 accept a rejected booking -> 409');
        r = await req('GET', '/api/bookings/mine', { client: c1C });
        const rejRow = (r.data || []).find(b => b.booking_id === bReject);
        ok(rejRow && rejRow.status === 'rejected' && Number(rejRow.paid) === 0,
            'X11 customer list shows rejected + unpaid');

        // Unpaid: accepted but payment missing -> completion blocked; then paid
        // with a forged body (server ignores client amounts) -> completes.
        r = await req('POST', '/api/bookings', {
            client: c1C, body: { service_id: svcId, booking_date: day(0) }
        });
        ok(r.status === 201, 'X12 booking for today (after the completed one) -> 201');
        const bUnpaid = r.data.booking_id;
        r = await req('PATCH', `/api/bookings/${bUnpaid}`, { client: p1C, body: { action: 'accept' } });
        ok(r.status === 200, 'X13 accept -> 200');
        r = await req('PATCH', `/api/bookings/${bUnpaid}`, { client: p1C, body: { action: 'complete' } });
        ok(r.status === 409, 'X14 complete without payment -> 409');
        r = await req('POST', '/api/payments', {
            client: c1C, body: { booking_id: bUnpaid, amount: 0.01, status: 'failed' }
        });
        ok(r.status === 201, 'X15 payment with forged body -> 201 (amount taken from snapshot)');
        const [forged] = await pool.execute(
            'SELECT amount, status FROM payments WHERE booking_id = ?', [bUnpaid]
        );
        ok(forged.length === 1 && forged[0].amount === '42.75' && forged[0].status === 'succeeded',
            'X16 stored payment ignores the forged amount/status');
        r = await req('PATCH', `/api/bookings/${bUnpaid}`, { client: p1C, body: { action: 'complete' } });
        ok(r.status === 200, 'X17 complete after payment on the scheduled date -> 200');

        // Early completion: paid, accepted, but the date has not arrived.
        r = await req('POST', '/api/bookings', {
            client: c1C, body: { service_id: svcId, booking_date: day(30) }
        });
        const bEarly = r.data.booking_id;
        r = await req('PATCH', `/api/bookings/${bEarly}`, { client: p1C, body: { action: 'accept' } });
        ok(r.status === 200, 'X18 accept a future booking -> 200');
        r = await req('POST', '/api/payments', { client: c1C, body: { booking_id: bEarly } });
        ok(r.status === 201, 'X19 pay the future booking -> 201');
        r = await req('PATCH', `/api/bookings/${bEarly}`, { client: p1C, body: { action: 'complete' } });
        ok(r.status === 409, 'X20 complete before the scheduled date -> 409');

        // ================================================================
        console.log('\n== Negative / edge cases ==');
        // Tokens.
        r = await req('GET', '/api/bookings/mine', { token: 'not-a-jwt' });
        ok(r.status === 401, 'N1 malformed token -> 401');
        const expired = jwt.sign(
            { sub: String(ids.c1), name: 'E2E Customer One', role: 'customer' },
            process.env.JWT_SECRET, { expiresIn: '-10s' }
        );
        r = await req('GET', '/api/bookings/mine', { token: expired });
        ok(r.status === 401, 'N2 expired token -> 401');
        const wrongSecret = jwt.sign(
            { sub: String(ids.c1), name: 'E2E Customer One', role: 'customer' },
            'definitely-not-the-secret'
        );
        r = await req('GET', '/api/bookings/mine', { token: wrongSecret });
        ok(r.status === 401, 'N3 token signed with the wrong secret -> 401');
        r = await req('GET', '/api/bookings/mine');
        ok(r.status === 401, 'N4 no token on a protected endpoint -> 401');

        // Role gates.
        r = await req('GET', '/api/bookings/mine', { client: p1C });
        ok(r.status === 403, 'N5 provider token on customer endpoint -> 403');
        r = await req('GET', '/api/bookings/requests', { client: c1C });
        ok(r.status === 403, 'N6 customer token on provider endpoint -> 403');
        r = await req('GET', '/api/admin/stats');
        ok(r.status === 401, 'N7 anonymous admin endpoint -> 401');
        r = await req('GET', '/api/admin/stats', { client: c1C });
        ok(r.status === 403, 'N8 customer token on admin endpoint -> 403');
        r = await req('GET', '/api/admin/users', { client: p1C });
        ok(r.status === 403, 'N9 provider token on admin endpoint -> 403');
        r = await req('POST', '/api/services', { client: c1C, body: serviceBody });
        ok(r.status === 403, 'N10 customer token on provider create -> 403');

        // Cross-account ownership.
        r = await req('POST', '/api/bookings', {
            client: c1C, body: { service_id: svcId, booking_date: day(9) }
        });
        const bForeign = r.data.booking_id;
        r = await req('DELETE', `/api/bookings/${bForeign}`, { client: c2C });
        ok(r.status === 404, 'N11 another customer cancels a foreign booking -> 404');
        const [foreignStill] = await pool.execute(
            'SELECT status FROM bookings WHERE booking_id = ?', [bForeign]
        );
        ok(foreignStill.length === 1 && foreignStill[0].status === 'pending',
            'N12 the foreign booking is untouched');
        r = await req('POST', '/api/payments', { client: c1C, body: { booking_id: bForeign } });
        ok(r.status === 409, 'N13 owner pays a pending booking -> 409 (status before payment)');
        r = await req('POST', '/api/payments', { client: c2C, body: { booking_id: bForeign } });
        ok(r.status === 404, 'N13b another customer pays a foreign pending booking -> 404');
        r = await req('PUT', `/api/services/${svcId}`, {
            client: p2C, body: serviceBody
        });
        ok(r.status === 404, 'N14 another provider edits the service -> 404');
        r = await req('DELETE', `/api/services/${svcId}`, { client: p2C });
        ok(r.status === 404, 'N15 another provider deletes the service -> 404');
        const [svcUntouched] = await pool.execute(
            'SELECT title, active FROM services WHERE service_id = ?', [svcId]
        );
        ok(svcUntouched.length === 1 && svcUntouched[0].title === 'E2E Signature Clean' &&
            Number(svcUntouched[0].active) === 1,
            'N16 the service is unchanged after both foreign attempts');
        r = await req('PUT', '/api/services/abc', { client: p1C, body: serviceBody });
        ok(r.status === 400, 'N17 malformed service id on update -> 400');
        r = await req('PATCH', '/api/admin/providers/abc', {
            client: adminC, body: { status: 'active' }
        });
        ok(r.status === 400, 'N18 malformed user id on admin patch -> 400');
        r = await req('PATCH', `/api/admin/providers/${ids.p1}`, {
            client: adminC, body: { status: 'banned' }
        });
        ok(r.status === 400, 'N19 invalid status value -> 400');

        // Disabled accounts (login + live token).
        r = await req('PATCH', `/api/admin/customers/${ids.c1}`, {
            client: adminC, body: { status: 'disabled' }
        });
        ok(r.status === 200, 'N20 admin disables the customer -> 200');
        r = await req('GET', '/api/auth/me', { client: c1C });
        ok(r.status === 403, 'N21 live token of a disabled customer -> 403');
        r = await login(c1C, c1Email, 'Apple01*');
        ok(r.status === 403, 'N22 disabled customer login -> 403');
        r = await req('PATCH', `/api/admin/customers/${ids.c1}`, {
            client: adminC, body: { status: 'active' }
        });
        ok(r.status === 200, 'N23 reactivate the customer -> 200');
        r = await login(c1C, c1Email, 'Apple01*');
        ok(r.status === 200, 'N24 reactivated customer can log in again');

        r = await req('PATCH', `/api/admin/providers/${ids.p1}`, {
            client: adminC, body: { status: 'disabled' }
        });
        ok(r.status === 200, 'N25 admin disables the provider -> 200');
        r = await req('GET', '/api/auth/me', { client: p1C });
        ok(r.status === 403, 'N26 live token of a disabled provider -> 403');
        r = await login(p1C, p1Email, 'Apple01*');
        ok(r.status === 403, 'N27 disabled provider login -> 403');
        r = await req('GET', '/api/services');
        ok(!(r.data || []).some(s => s.id === svcId),
            'N28 disabled provider services vanish from the public catalogue');
        r = await req('POST', '/api/bookings', {
            client: c1C, body: { service_id: svcId, booking_date: day(10) }
        });
        ok(r.status === 409, 'N29 booking with a disabled provider -> 409');
        r = await req('PATCH', `/api/admin/providers/${ids.p1}`, {
            client: adminC, body: { status: 'active' }
        });
        ok(r.status === 200, 'N30 reactivate the provider -> 200');
        r = await req('GET', '/api/services');
        ok((r.data || []).some(s => s.id === svcId),
            'N31 reactivated provider services are visible again');
        r = await login(p1C, p1Email, 'Apple01*');
        ok(r.status === 200, 'N32 reactivated provider can log in again');

        // Server unavailable / network failure (the mobile app maps this to its
        // error state with retry; no retry loop happens automatically).
        let unreachable = false;
        try { await fetch(DEAD + '/health', { signal: AbortSignal.timeout(2000) }); }
        catch (_) { unreachable = true; }
        ok(unreachable, 'N33 unreachable server rejects the request (network error path)');

        // Rapid repeated presses on payment (same as a double tap).
        const payRace = await Promise.all([
            req('POST', '/api/payments', { client: c1C, body: { booking_id: bEarly } }),
            req('POST', '/api/payments', { client: c1C, body: { booking_id: bEarly } })
        ]);
        // bEarly already has a payment from X19: both must be rejected.
        ok(payRace.every(x => x.status === 409),
            'N34 repeated payment attempts on a paid booking all -> 409');

        // ================================================================
        console.log('\n== Final consistency + cleanup ==');
        await checkStats('N35 admin statistics equal live SQL at end-test');
        const [payTotal] = await pool.execute(
            'SELECT COUNT(*) AS n FROM payments WHERE booking_id IN (?, ?, ?)',
            [bMain, bUnpaid, bEarly]
        );
        ok(Number(payTotal[0].n) === 3, 'N36 exactly three payments exist for the three paid bookings');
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
