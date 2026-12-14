// Kwickly integration tests: Bearer JWT auth security, business rules,
// authorization and regressions for all three roles.
//
// Run with: npm test   (starts its own server on port 3099; the dev server
// on 4000 is untouched). Creates isolated temporary rows (tmp10a.* @example.test)
// and deletes them in finally. Never prints credentials.
const path = require('path');
const { spawn } = require('child_process');
const PROJECT = path.resolve(__dirname, '..');
require(path.join(PROJECT, 'node_modules', 'dotenv')).config({ path: path.join(PROJECT, '.env') });
const bcrypt = require(path.join(PROJECT, 'node_modules', 'bcryptjs'));
const jwt = require(path.join(PROJECT, 'node_modules', 'jsonwebtoken'));
const pool = require(path.join(PROJECT, 'database', 'connection'));

const BASE = 'http://localhost:3099';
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

// ---- Bearer-only HTTP client: sends NO cookies, ever ----
function newClient() { return { token: null }; }
const main = newClient();      // registration + misc public calls
let adminC, c1C, c2C, p1C, p2C;

async function req(method, url, opts = {}) {
    const headers = {};
    if (opts.body !== undefined) headers['content-type'] = 'application/json';
    const token = opts.token !== undefined ? opts.token :
        (opts.client ? opts.client.token : null);
    if (token) headers['authorization'] = 'Bearer ' + token;
    const res = await fetch(BASE + url, {
        method, headers, redirect: opts.redirect || 'follow',
        body: opts.body === undefined ? undefined : JSON.stringify(opts.body)
    });
    let data = null;
    try { data = await res.json(); } catch (_) {}
    return {
        status: res.status, data,
        location: res.headers.get('location'),
        setCookie: res.headers.get('set-cookie')
    };
}

// Login and keep the issued JWT on the client for subsequent requests.
async function login(client, email, password) {
    const r = await req('POST', '/api/auth/login', { body: { email, password } });
    if (r.status === 200 && r.data && r.data.token) client.token = r.data.token;
    return r;
}

function startServer() {
    return new Promise((resolve, reject) => {
        const child = spawn(process.execPath, ['server.js'], {
            cwd: PROJECT, env: Object.assign({}, process.env, { PORT: '3099' })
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
    const userIds = [ids.admin, ids.c1, ids.c2, ids.p1, ids.p2, ids.p3].filter(Boolean);
    if (!userIds.length) return;
    const ph = userIds.map(() => '?').join(',');
    await pool.execute(`DELETE FROM payments WHERE customer_id IN (${ph})`, userIds);
    await pool.execute(`DELETE FROM bookings WHERE customer_id IN (${ph})`, userIds);
    await pool.execute(`DELETE FROM services WHERE provider_id IN (${ph})`, userIds);
    await pool.execute(`DELETE FROM users WHERE user_id IN (${ph})`, userIds);
    console.log('\nCleanup: deleted temp rows for user ids ' + userIds.join(', '));
}

(async () => {
    let server;
    try {
        server = await startServer();
        const health = await (await fetch(BASE + '/health')).json();
        ok(health.status === 'ok', 'GET /health -> ok');

        console.log('\n== Auth: no cookies, no CSRF (register + login are public) ==');
        let r = await req('POST', '/api/auth/register', {
            body: { name: 'NoCsrf', email: `tmp10a.nocsrf.${TS}@example.test`,
                password: 'Apple01*', role: 'customer' }
        });
        ok(r.status === 201, 'registration without session/CSRF token -> 201');
        ok(!r.setCookie, 'no Set-Cookie header on registration');
        r = await req('POST', '/api/auth/login', {
            body: { email: `tmp10a.nocsrf.${TS}@example.test`, password: 'Apple01*' }
        });
        ok(r.status === 200 && typeof r.data.token === 'string' && r.data.role === 'customer',
            'login without session/CSRF token -> 200 { role, token }');
        ok(!r.setCookie, 'no Set-Cookie header on login');
        r = await req('GET', '/api/auth/csrf');
        ok(r.status === 501, 'legacy GET /api/auth/csrf removed -> 501');
        r = await req('POST', '/api/auth/register', {
            body: { name: 'X', email: 'not-an-email', password: 'Apple01*', role: 'customer' }
        });
        ok(r.status === 400, 'server validation still applies to public register -> 400');
        r = await req('GET', '/api/auth/me');
        ok(r.status === 401, 'GET /me with no token -> 401');
        r = await req('POST', '/api/bookings', {
            body: { service_id: 1, booking_date: day(1) }
        });
        ok(r.status === 401, 'state-changing request with no token -> 401 (not CSRF)');
        r = await req('GET', '/api/services');
        ok(r.status === 200, 'public GET requests need no token');

        console.log('\n== Registration / login regression ==');
        const c1Email = `tmp10a.c1.${TS}@example.test`, c2Email = `tmp10a.c2.${TS}@example.test`;
        const p1Email = `tmp10a.p1.${TS}@example.test`, p2Email = `tmp10a.p2.${TS}@example.test`;
        const adminEmail = `tmp10a.admin.${TS}@example.test`;
        ids.emails.push(c1Email, c2Email, p1Email, p2Email, adminEmail);
        r = await req('POST', '/api/auth/register', {
            body: { name: 'Tmp C1', email: c1Email, password: 'Apple01*', role: 'customer' }
        });
        ok(r.status === 201, 'register customer -> 201');
        r = await req('POST', '/api/auth/register', {
            body: { name: 'Dup', email: c1Email, password: 'Apple01*', role: 'customer' }
        });
        ok(r.status === 409, 'duplicate email -> 409');
        r = await req('POST', '/api/auth/register', {
            body: { name: 'Weak', email: `tmp10a.weak.${TS}@example.test`, password: 'short',
                role: 'customer' }
        });
        ok(r.status === 400, 'weak password rejected by regex -> 400');
        r = await req('POST', '/api/auth/register', {
            body: { name: 'Evil', email: `tmp10a.evil.${TS}@example.test`, password: 'EvilPass123',
                role: 'admin' }
        });
        ok(r.status === 400, 'admin role via public register rejected -> 400');
        r = await req('POST', '/api/auth/register', {
            body: { name: 'Tmp C2', email: c2Email, password: 'Apple01*', role: 'customer' }
        });
        ok(r.status === 201, 'register second customer -> 201');
        r = await req('POST', '/api/auth/register', {
            body: { name: 'Tmp P1', email: p1Email, password: 'Apple01*', role: 'provider' }
        });
        ok(r.status === 201, 'register provider -> 201 (pending)');
        r = await req('POST', '/api/auth/register', {
            body: { name: 'Tmp P2', email: p2Email, password: 'Apple01*', role: 'provider' }
        });
        ok(r.status === 201, 'register second provider -> 201 (pending)');

        const idByEmail = async email => {
            const [rows] = await pool.execute('SELECT user_id FROM users WHERE email = ?', [email]);
            return rows[0].user_id;
        };
        ids.c1 = await idByEmail(c1Email); ids.c2 = await idByEmail(c2Email);
        ids.p1 = await idByEmail(p1Email); ids.p2 = await idByEmail(p2Email);
        c1C = newClient(); c2C = newClient(); p1C = newClient(); p2C = newClient(); adminC = newClient();

        r = await login(p1C, p1Email, 'Apple01*');
        ok(r.status === 403, 'pending provider login blocked -> 403');
        r = await login(main, adminEmail, 'WrongPass123');
        ok(r.status === 400 || r.status === 403, 'bad login rejected');

        // Temp admin created directly in MySQL (no public admin registration exists).
        const [ins] = await pool.execute(
            "INSERT INTO users (name, email, password_hash, role, status) VALUES (?, ?, ?, 'admin', 'active')",
            ['Tmp Admin 10A', adminEmail, await bcrypt.hash('Apple01*', 10)]
        );
        ids.admin = ins.insertId;

        r = await login(adminC, adminEmail, 'Apple01*');
        ok(r.status === 200 && r.data.role === 'admin' && typeof r.data.token === 'string',
            'admin login -> 200 with admin role + JWT');
        r = await req('GET', '/api/auth/me', { client: adminC });
        ok(r.status === 200 && r.data.user.role === 'admin',
            'admin JWT authenticates /me -> 200');

        console.log('\n== Admin provider management (preserved) ==');
        r = await req('PATCH', `/api/admin/providers/${ids.p1}`, {
            client: adminC, body: { status: 'active' }
        });
        ok(r.status === 200, 'approve pending provider -> 200');
        r = await req('PATCH', `/api/admin/providers/${ids.admin}`, {
            client: adminC, body: { status: 'disabled' }
        });
        ok(r.status === 403, 'admin cannot change own status -> 403');
        r = await req('PATCH', `/api/admin/providers/${ids.p2}`, {
            client: adminC, body: { status: 'banned' }
        });
        ok(r.status === 400, 'invalid provider status -> 400');
        r = await req('PATCH', '/api/admin/providers/abc', {
            client: adminC, body: { status: 'disabled' }
        });
        ok(r.status === 400, 'invalid provider id -> 400');
        r = await req('GET', '/api/admin/providers', { client: adminC });
        ok(r.status === 200 && r.data.some(p => p.user_id === ids.p1),
            'provider list includes temp provider');

        r = await login(p1C, p1Email, 'Apple01*');
        ok(r.status === 200, 'approved provider can log in');

        console.log('\n== Services, public listing, XSS probe ==');
        r = await req('POST', '/api/services', {
            client: p1C, body: { title: 'Tmp10A Service', description: 'Temporary test service',
                category: 'Cleaning', price: 25.5, location: 'Testville' }
        });
        ok(r.status === 201, 'provider creates service -> 201');
        const s1Id = r.data.id;
        r = await req('POST', '/api/services', {
            client: p1C, body: { title: '<img src=x onerror=alert(1)>', description: 'XSS probe',
                category: 'Cleaning', price: 10, location: 'Testville' }
        });
        ok(r.status === 201, 'provider creates markup-title service -> 201');
        const s2Id = r.data.id;
        r = await req('GET', '/api/services');
        ok(r.status === 200 && r.data.some(x => x.id === s1Id), 'public listing includes active service');
        ok(r.data.find(x => x.id === s1Id)?.provider_name === 'Tmp P1',
            'public listing includes provider name');
        ok(r.data.some(x => x.title === '<img src=x onerror=alert(1)>'),
            'markup title returned raw (UI renders with .text())');
        r = await req('GET', `/api/services/${s1Id}`);
        ok(r.status === 200 && r.data.id === s1Id && r.data.title === 'Tmp10A Service' &&
            r.data.provider_name === 'Tmp P1' && r.data.category === 'Cleaning' &&
            r.data.location === 'Testville' && r.data.description === 'Temporary test service',
            'GET /api/services/:id returns the service with provider name');
        r = await req('GET', '/api/services/abc');
        ok(r.status === 400, 'GET /api/services/:id invalid id -> 400');
        r = await req('GET', '/api/services/99999999');
        ok(r.status === 404, 'GET /api/services/:id unknown id -> 404');
        r = await req('POST', '/api/services', {
            client: p1C, body: { title: '', description: 'x', category: 'Cleaning', price: 1,
                location: 'x' }
        });
        ok(r.status === 400, 'invalid service title -> 400 (server regex)');
        r = await req('POST', '/api/services', {
            client: p1C, body: { title: 'Tmp Amp Service', description: 'ampersand category',
                category: 'Repairs & Handyman', price: 1, location: 'x' }
        });
        ok(r.status === 201, 'category with ampersand accepted -> 201');
        r = await req('POST', '/api/services', {
            client: p1C, body: { title: 'Tmp Bad Category', description: 'x',
                category: 'Cleaning!', price: 1, location: 'x' }
        });
        ok(r.status === 400, 'invalid category -> 400 (server regex)');
        r = await req('GET', '/api/services?category=' + encodeURIComponent('Repairs & Handyman'));
        ok(r.status === 200 && r.data.some(x => x.title === 'Tmp Amp Service'),
            'public category filter matches ampersand category');

        console.log('\n== Booking lifecycle regression ==');
        r = await login(c1C, c1Email, 'Apple01*');
        ok(r.status === 200, 'customer login');
        await login(c2C, c2Email, 'Apple01*');
        r = await req('GET', '/api/auth/me', { client: c1C });
        ok(r.status === 200 && r.data.user.email === c1Email,
            'GET /me includes the account email');
        ok(r.status === 200 && r.data.user.status === 'active',
            'GET /me includes the live account status (B1)');

        r = await req('POST', '/api/bookings', {
            client: c1C, body: { service_id: s1Id, booking_date: day(0) }
        });
        ok(r.status === 201, 'booking request -> 201');
        const b1Id = r.data.booking_id;
        r = await req('POST', '/api/bookings', {
            client: c1C, body: { service_id: s1Id, booking_date: day(0) }
        });
        ok(r.status === 409, 'duplicate open booking -> 409');
        r = await req('POST', '/api/bookings', {
            client: c1C, body: { service_id: s1Id, booking_date: '2020-01-01' }
        });
        ok(r.status === 400, 'past booking date -> 400');
        r = await req('POST', '/api/bookings', {
            client: p1C, body: { service_id: s1Id, booking_date: day(1) }
        });
        ok(r.status === 403, 'provider cannot book (role) -> 403');

        r = await req('POST', '/api/payments', { client: c1C, body: { booking_id: b1Id } });
        ok(r.status === 409, 'payment on pending booking -> 409');
        r = await req('PATCH', `/api/bookings/${b1Id}`, { client: p1C, body: { action: 'accept' } });
        ok(r.status === 200, 'provider accepts booking -> 200');
        r = await req('POST', '/api/payments', { client: c1C, body: { booking_id: b1Id } });
        ok(r.status === 201, 'simulated payment -> 201');
        r = await req('POST', '/api/payments', { client: c1C, body: { booking_id: b1Id } });
        ok(r.status === 409, 'duplicate payment -> 409');
        r = await req('PATCH', `/api/bookings/${b1Id}`, { client: p1C, body: { action: 'complete' } });
        ok(r.status === 200, 'complete paid booking (today) -> 200');
        r = await req('PATCH', `/api/bookings/${b1Id}`, { client: p1C, body: { action: 'complete' } });
        ok(r.status === 409, 'completed booking cannot complete again -> 409');
        r = await req('DELETE', `/api/bookings/${b1Id}`, { client: c1C });
        ok(r.status === 409, 'customer cannot cancel completed booking -> 409');

        r = await req('POST', '/api/bookings', {
            client: c1C, body: { service_id: s1Id, booking_date: day(1) }
        });
        ok(r.status === 201, 'second booking (tomorrow) -> 201');
        const b2Id = r.data.booking_id;
        r = await req('POST', '/api/bookings', {
            client: c2C, body: { service_id: s1Id, booking_date: day(1) }
        });
        ok(r.status === 409, 'conflicting booking same date -> 409');
        r = await req('PATCH', `/api/bookings/${b2Id}`, { client: p1C, body: { action: 'accept' } });
        ok(r.status === 200, 'accept second booking -> 200');
        r = await req('PATCH', `/api/bookings/${b2Id}`, { client: p1C, body: { action: 'complete' } });
        ok(r.status === 409, 'complete before scheduled date -> 409');
        r = await req('PATCH', `/api/bookings/${b2Id}`, { client: p1C, body: { action: 'reject' } });
        ok(r.status === 409, 'reject after accept -> 409 (pending only)');

        r = await req('POST', '/api/bookings', {
            client: c2C, body: { service_id: s1Id, booking_date: day(0) }
        });
        ok(r.status === 201, 'second customer books today -> 201');
        const b3Id = r.data.booking_id;
        r = await req('PATCH', `/api/bookings/${b3Id}`, { client: p1C, body: { action: 'accept' } });
        ok(r.status === 200, 'accept third booking -> 200');
        r = await req('PATCH', `/api/bookings/${b3Id}`, { client: p1C, body: { action: 'complete' } });
        ok(r.status === 409, 'complete without payment -> 409');
        r = await req('POST', '/api/payments', { client: c2C, body: { booking_id: b3Id } });
        ok(r.status === 201, 'second customer pays -> 201');
        r = await req('PATCH', `/api/bookings/${b3Id}`, { client: p1C, body: { action: 'complete' } });
        ok(r.status === 200, 'complete after payment -> 200');

        r = await req('POST', '/api/bookings', {
            client: c2C, body: { service_id: s1Id, booking_date: day(2) }
        });
        ok(r.status === 201, 'fourth booking -> 201');
        const b4Id = r.data.booking_id;
        r = await req('DELETE', `/api/bookings/${b4Id}`, { client: c2C });
        ok(r.status === 200, 'customer cancels pending booking -> 200');
        r = await req('DELETE', `/api/bookings/${b4Id}`, { client: c2C });
        ok(r.status === 404, 'cancelled booking gone -> 404');

        // Additive JOIN fields the mobile Bookings tab renders (D2 change).
        r = await req('GET', '/api/bookings/mine', { client: c1C });
        const mineRow = r.status === 200 ? (r.data || []).find(b => b.booking_id === b1Id) : null;
        ok(r.status === 200 && mineRow
            && typeof mineRow.provider_name === 'string' && mineRow.provider_name.length > 0
            && typeof mineRow.location === 'string' && mineRow.location.length > 0
            && typeof mineRow.service_title === 'string' && mineRow.service_title.length > 0
            && typeof mineRow.booking_date === 'string'
            && /^\d{4}-\d{2}-\d{2}$/.test(mineRow.booking_date)
            && mineRow.price !== undefined && mineRow.status !== undefined,
            'GET /mine keeps existing fields and adds provider_name + location');

        r = await req('GET', '/api/bookings/requests', { client: c1C });
        ok(r.status === 403, 'customer blocked from provider requests -> 403');
        r = await req('GET', '/api/bookings/mine', { client: p1C });
        ok(r.status === 403, 'provider blocked from customer bookings -> 403');
        r = await req('PATCH', `/api/bookings/${b3Id}`, { client: c1C, body: { action: 'accept' } });
        ok(r.status === 403, 'customer cannot transition bookings -> 403');
        r = await req('DELETE', `/api/bookings/${b1Id}`, { client: p1C });
        ok(r.status === 403, 'provider cannot cancel bookings -> 403');

        console.log('\n== Provider dashboard: service CRUD, ownership and approval gates ==');
        // ---- Service CRUD on GET /api/services/mine (mobile Services tab) ----
        r = await req('GET', '/api/services/mine', { client: p1C });
        ok(r.status === 200 && r.data.some(x => x.id === s1Id) && r.data.some(x => x.id === s2Id),
            'GET /mine returns the provider own services');
        r = await req('POST', '/api/services', {
            client: p1C, body: { title: 'Tmp10A CRUD', description: 'CRUD target',
                category: 'Cleaning', price: 15, location: 'Testville' }
        });
        ok(r.status === 201, 'provider creates CRUD service -> 201');
        const s3Id = r.data.id;
        r = await req('GET', '/api/services/mine', { client: p1C });
        ok(r.status === 200 && r.data.some(x => x.id === s3Id),
            'GET /mine includes the newly created service');
        r = await req('PUT', `/api/services/${s3Id}`, {
            client: p1C, body: { title: 'Tmp10A CRUD Updated', description: 'CRUD target updated',
                category: 'Cleaning', price: 17.25, location: 'Testville' }
        });
        ok(r.status === 200, 'provider updates own service -> 200');
        r = await req('GET', '/api/services/mine', { client: p1C });
        const updatedRow = r.status === 200 ? r.data.find(x => x.id === s3Id) : null;
        ok(updatedRow && updatedRow.title === 'Tmp10A CRUD Updated' && Number(updatedRow.price) === 17.25,
            'GET /mine reflects the update');
        r = await req('GET', `/api/services/${s3Id}`);
        ok(r.status === 200 && r.data.title === 'Tmp10A CRUD Updated',
            'update visible in the public catalogue');
        r = await req('POST', '/api/services', {
            client: p1C, body: { title: 'Tmp10A Delete Me', description: 'No bookings yet',
                category: 'Cleaning', price: 5, location: 'Testville' }
        });
        ok(r.status === 201, 'provider creates the unused service -> 201');
        const s4Id = r.data.id;
        r = await req('DELETE', `/api/services/${s4Id}`, { client: p1C });
        ok(r.status === 200 && r.data.message === 'Service deleted',
            'delete unused service -> 200 Service deleted');
        r = await req('GET', '/api/services/mine', { client: p1C });
        ok(r.status === 200 && !r.data.some(x => x.id === s4Id),
            'deleted service gone from GET /mine');
        r = await req('POST', '/api/services', {
            client: p1C, body: { title: 'Tmp10A Booked Service', description: 'Will have a booking',
                category: 'Cleaning', price: 40, location: 'Testville' }
        });
        ok(r.status === 201, 'provider creates the soon-archived service -> 201');
        const s5Id = r.data.id;
        r = await req('POST', '/api/bookings', {
            client: c1C, body: { service_id: s5Id, booking_date: day(5) }
        });
        ok(r.status === 201, 'customer books the service -> 201');
        const b5Id = r.data.booking_id;
        r = await req('DELETE', `/api/services/${s5Id}`, { client: p1C });
        ok(r.status === 200 && r.data.archived === true,
            'delete booked service -> 200 archived: true (history preserved)');
        r = await req('GET', '/api/services/mine', { client: p1C });
        const archivedRow = r.status === 200 ? r.data.find(x => x.id === s5Id) : null;
        ok(archivedRow && Number(archivedRow.active) === 0,
            'archived service stays in GET /mine with active = 0');
        r = await req('GET', '/api/services');
        ok(!r.data.some(x => x.id === s5Id), 'archived service hidden from the public listing');

        // ---- Ownership isolation between two providers ----
        r = await req('PATCH', `/api/admin/providers/${ids.p2}`, {
            client: adminC, body: { status: 'active' }
        });
        ok(r.status === 200, 'admin approves second provider -> 200');
        r = await login(p2C, p2Email, 'Apple01*');
        ok(r.status === 200, 'approved second provider logs in -> 200');
        r = await req('POST', '/api/services', {
            client: p2C, body: { title: 'Tmp10A P2 Service', description: 'Owned by the second provider',
                category: 'Cleaning', price: 12, location: 'Testville' }
        });
        ok(r.status === 201, 'second provider creates its own service -> 201');
        const p2ServiceId = r.data.id;
        r = await req('GET', '/api/services/mine', { client: p2C });
        ok(r.status === 200 && r.data.some(x => x.id === p2ServiceId),
            'GET /mine returns the second provider own services');
        ok(!r.data.some(x => [s1Id, s3Id, s5Id].includes(Number(x.id))),
            'GET /mine excludes another provider services');
        r = await req('GET', '/api/services/mine', { client: p1C });
        ok(r.status === 200 && !r.data.some(x => x.id === p2ServiceId),
            'first provider GET /mine excludes the second provider service');
        r = await req('PUT', `/api/services/${s1Id}`, {
            client: p2C, body: { title: 'Hijacked', description: 'x',
                category: 'Cleaning', price: 1, location: 'x' }
        });
        ok(r.status === 404, 'provider cannot update another provider service -> 404');
        r = await req('DELETE', `/api/services/${s1Id}`, { client: p2C });
        ok(r.status === 404, 'provider cannot delete another provider service -> 404');
        r = await req('GET', `/api/services/${s1Id}`);
        ok(r.status === 200, 'foreign delete attempt left the service intact');
        r = await req('PUT', `/api/services/${p2ServiceId}`, {
            client: p1C, body: { title: 'Hijacked', description: 'x',
                category: 'Cleaning', price: 1, location: 'x' }
        });
        ok(r.status === 404, 'cross-provider update (reverse direction) -> 404');
        r = await req('DELETE', `/api/services/${p2ServiceId}`, { client: p1C });
        ok(r.status === 404, 'cross-provider delete (reverse direction) -> 404');

        // ---- Booking request isolation and transitions ----
        r = await req('PATCH', `/api/bookings/${b2Id}`, { client: p2C, body: { action: 'accept' } });
        ok(r.status === 404, 'provider cannot transition another provider booking -> 404');
        r = await req('GET', '/api/bookings/requests', { client: p2C });
        ok(r.status === 200, 'second provider reads booking requests -> 200');
        ok(!r.data.some(x => [b1Id, b2Id, b3Id].includes(Number(x.booking_id))),
            'requests exclude other provider bookings');
        r = await req('POST', '/api/bookings', {
            client: c2C, body: { service_id: p2ServiceId, booking_date: day(6) }
        });
        ok(r.status === 201, 'customer books the second provider service -> 201');
        const b6Id = r.data.booking_id;
        r = await req('GET', '/api/bookings/requests', { client: p2C });
        ok(r.status === 200 && r.data.some(x => Number(x.booking_id) === b6Id),
            'requests include the second provider own booking');
        r = await req('GET', '/api/bookings/requests', { client: p1C });
        ok(r.status === 200 && !r.data.some(x => Number(x.booking_id) === b6Id),
            'first provider requests exclude the second provider booking');
        r = await req('PATCH', `/api/bookings/${b6Id}`, { client: p2C, body: { action: 'explode' } });
        ok(r.status === 400, 'unknown transition action -> 400');
        r = await req('PATCH', `/api/bookings/${b6Id}`, { client: p2C, body: { action: 'complete' } });
        ok(r.status === 409, 'complete a pending booking -> 409');
        r = await req('PATCH', `/api/bookings/${b6Id}`, { client: p2C, body: { action: 'reject' } });
        ok(r.status === 200, 'provider declines its own pending request -> 200');
        r = await req('PATCH', `/api/bookings/${b6Id}`, { client: p2C, body: { action: 'accept' } });
        ok(r.status === 409, 'accept a rejected booking -> 409');

        // ---- Role gates on the provider endpoints ----
        r = await req('GET', '/api/services/mine');
        ok(r.status === 401, 'GET /mine without a token -> 401');
        r = await req('GET', '/api/services/mine', { client: c1C });
        ok(r.status === 403, 'customer blocked from GET /mine -> 403');
        r = await req('POST', '/api/services', {
            client: c1C, body: { title: 'x', description: 'x', category: 'Cleaning', price: 1, location: 'x' }
        });
        ok(r.status === 403, 'customer cannot create services -> 403');
        r = await req('GET', '/api/bookings/requests');
        ok(r.status === 401, 'booking requests without a token -> 401');

        // ---- Approval gates: pending and disabled providers ----
        const p3Email = `tmp10a.p3.${TS}@example.test`;
        ids.emails.push(p3Email);
        r = await req('POST', '/api/auth/register', {
            body: { name: 'Tmp P3', email: p3Email, password: 'Apple01*', role: 'provider' }
        });
        ok(r.status === 201, 'register third provider -> 201 (pending)');
        ids.p3 = await idByEmail(p3Email);
        r = await req('POST', '/api/auth/login', { body: { email: p3Email, password: 'Apple01*' } });
        ok(r.status === 403, 'pending provider login blocked -> 403');
        // A correctly-signed JWT for a pending provider is still rejected:
        // account status is revalidated from MySQL on every request.
        const pendingToken = jwt.sign(
            { sub: String(ids.p3), name: 'Tmp P3', role: 'provider' },
            process.env.JWT_SECRET, { expiresIn: '1h' }
        );
        r = await req('GET', '/api/services/mine', { token: pendingToken });
        ok(r.status === 403, 'pending provider JWT rejected by status check -> 403');
        r = await req('POST', '/api/services', {
            token: pendingToken,
            body: { title: 'Pending Service', description: 'x', category: 'Cleaning', price: 1, location: 'x' }
        });
        ok(r.status === 403, 'pending provider cannot create services -> 403');
        r = await req('PATCH', `/api/bookings/${b6Id}`, { token: pendingToken, body: { action: 'accept' } });
        ok(r.status === 403, 'pending provider cannot change bookings -> 403');

        r = await req('PATCH', `/api/admin/providers/${ids.p2}`, {
            client: adminC, body: { status: 'disabled' }
        });
        ok(r.status === 200, 'admin disables second provider -> 200');
        r = await req('GET', '/api/services/mine', { client: p2C });
        ok(r.status === 403, 'disabled provider JWT rejected -> 403');
        r = await req('PATCH', `/api/bookings/${b6Id}`, { client: p2C, body: { action: 'accept' } });
        ok(r.status === 403, 'disabled provider cannot change bookings -> 403');
        r = await req('PATCH', `/api/admin/providers/${ids.p2}`, {
            client: adminC, body: { status: 'active' }
        });
        ok(r.status === 200, 'admin reactivates second provider -> 200');
        r = await req('GET', '/api/services/mine', { client: p2C });
        ok(r.status === 200, 'reactivated provider JWT works again -> 200');

        console.log('\n== Admin: customers ==');
        r = await req('GET', '/api/admin/customers', { client: adminC });
        ok(r.status === 200 && r.data.some(c => c.user_id === ids.c1 && c.email === c1Email),
            'customer list includes temp customer');
        r = await req('PATCH', `/api/admin/customers/${ids.p1}`, {
            client: adminC, body: { status: 'disabled' }
        });
        ok(r.status === 404, 'customer endpoint cannot touch provider -> 404 (role in WHERE)');
        r = await req('PATCH', '/api/admin/customers/abc', {
            client: adminC, body: { status: 'disabled' }
        });
        ok(r.status === 400, 'invalid customer id -> 400');
        r = await req('PATCH', `/api/admin/customers/${ids.c2}`, {
            client: adminC, body: { status: 'banned' }
        });
        ok(r.status === 400, 'invalid customer status -> 400');
        r = await req('PATCH', '/api/admin/customers/99999999', {
            client: adminC, body: { status: 'disabled' }
        });
        ok(r.status === 404, 'unknown customer id -> 404');
        r = await req('PATCH', `/api/admin/customers/${ids.admin}`, {
            client: adminC, body: { status: 'disabled' }
        });
        ok(r.status === 404, 'customer endpoint cannot touch an administrator -> 404 (role in WHERE)');
        r = await req('GET', '/api/auth/me', { client: adminC });
        ok(r.status === 200 && r.data.user.status === 'active',
            'administrator account still active after the self-deactivation attempt');
        r = await req('PATCH', `/api/admin/customers/${ids.c1}`, {
            client: adminC, body: { status: 'disabled' }
        });
        ok(r.status === 200, 'admin disables customer -> 200');
        r = await req('GET', '/api/bookings/mine', { client: c1C });
        ok(r.status === 403, 'disabled account JWT rejected -> 403');
        r = await login(c1C, c1Email, 'Apple01*');
        ok(r.status === 403, 'disabled customer login blocked -> 403');
        r = await req('PATCH', `/api/admin/customers/${ids.c1}`, {
            client: adminC, body: { status: 'active' }
        });
        ok(r.status === 200, 'admin reactivates customer -> 200');
        r = await login(c1C, c1Email, 'Apple01*');
        ok(r.status === 200, 'reactivated customer logs in -> 200');
        r = await req('GET', '/api/admin/bookings', { client: adminC });
        ok(r.status === 200 && r.data.some(b => Number(b.booking_id) === b1Id),
            'booking history intact after customer disable/reactivate');

        console.log('\n== Admin: unified user list (dashboard) ==');
        r = await req('GET', '/api/admin/users');
        ok(r.status === 401, 'unauthenticated user list -> 401');
        r = await req('GET', '/api/admin/users', { client: c1C });
        ok(r.status === 403, 'customer blocked from user list -> 403');
        r = await req('GET', '/api/admin/users', { client: p1C });
        ok(r.status === 403, 'provider blocked from user list -> 403');
        r = await req('GET', '/api/admin/users', { client: adminC });
        const userList = Array.isArray(r.data) ? r.data : [];
        const c1Row = userList.find(u => u.user_id === ids.c1);
        const p1Row = userList.find(u => u.user_id === ids.p1);
        ok(r.status === 200 && c1Row && p1Row,
            'admin user list -> 200 with customers and providers');
        ok(c1Row && c1Row.role === 'customer' && c1Row.email === c1Email &&
            c1Row.status === 'active',
            'user row reports role, email and live account status');
        ok(p1Row && p1Row.role === 'provider' && p1Row.status === 'active',
            'user row reports the provider role and status');
        ok(p1Row && Number(p1Row.service_count) >= 2 && Number(p1Row.booking_count) >= 1,
            'provider row reports real service + booking counts (dashboard detail)');
        ok(userList.some(u => u.role === 'admin' && u.user_id === ids.admin),
            'user list includes administrator accounts');
        ok(userList.every(u => !('password_hash' in u) && !('password' in u)),
            'user list never returns password fields');

        console.log('\n== Admin: services (archive preserves history) ==');
        r = await req('GET', '/api/admin/services', { client: adminC });
        const row = (r.data || []).find(x => x.id === s1Id);
        ok(r.status === 200 && row && row.provider_name === 'Tmp P1' && Number(row.booking_count) >= 1,
            'admin service row has provider name + booking count');
        ok(row && row.provider_status === 'active', 'provider_status reported for active provider');
        ok((r.data || []).some(x => x.id === s2Id), 'admin list includes markup-title service');
        r = await req('PATCH', `/api/admin/services/${s1Id}`, {
            client: adminC, body: { status: 'banned' }
        });
        ok(r.status === 400, 'invalid service status -> 400');
        r = await req('PATCH', '/api/admin/services/abc', {
            client: adminC, body: { status: 'disabled' }
        });
        ok(r.status === 400, 'invalid service id -> 400');
        r = await req('PATCH', '/api/admin/services/99999999', {
            client: adminC, body: { status: 'disabled' }
        });
        ok(r.status === 404, 'unknown service id -> 404');
        r = await req('PATCH', `/api/admin/services/${s1Id}`, {
            client: adminC, body: { status: 'disabled' }
        });
        ok(r.status === 200, 'admin archives service -> 200');
        r = await req('GET', '/api/services');
        ok(!r.data.some(x => x.id === s1Id) && r.data.some(x => x.id === s2Id),
            'archived service hidden; other active service still listed');
        r = await req('GET', `/api/services/${s1Id}`);
        ok(r.status === 404, 'archived service detail -> 404');
        r = await req('POST', '/api/bookings', {
            client: c1C, body: { service_id: s1Id, booking_date: day(3) }
        });
        ok(r.status === 409, 'booking archived service -> 409');
        r = await req('GET', '/api/admin/bookings', { client: adminC });
        ok(r.status === 200 && r.data.some(b => b.service_title === 'Tmp10A Service' &&
            b.customer_name === 'Tmp C1' && b.provider_name === 'Tmp P1' &&
            typeof b.booking_date === 'string' && b.price !== undefined),
            'admin bookings: customer/provider/date/price/status');
        ok(r.data.some(b => b.service_title === 'Tmp10A Service' && Number(b.paid) === 1),
            'admin bookings show payment state');
        r = await req('PATCH', `/api/admin/services/${s1Id}`, {
            client: adminC, body: { status: 'active' }
        });
        ok(r.status === 200, 'admin reactivates service -> 200');
        r = await req('GET', '/api/services');
        ok(r.data.some(x => x.id === s1Id), 'reactivated service visible publicly');

        console.log('\n== Admin: payments (read-only, simulated) ==');
        r = await req('GET', '/api/admin/payments', { client: adminC });
        const pay = (r.data || []).find(p => p.booking_id === b1Id);
        ok(r.status === 200 && pay && Number(pay.amount) === 25.5 &&
            pay.customer_name === 'Tmp C1' && pay.service_title === 'Tmp10A Service',
            'admin payments: amount/customer/service');
        ok(typeof (r.data[0] || {}).created_at === 'string', 'payment created_at serialized as text');

        console.log('\n== Simulated payments (mobile Pay Now): security, amount, concurrency ==');
        // Anonymous and wrong-role callers are rejected before any SQL runs.
        r = await req('POST', '/api/payments', { body: { booking_id: b1Id } });
        ok(r.status === 401, 'unauthenticated payment -> 401');
        r = await req('POST', '/api/payments', { client: p1C, body: { booking_id: b1Id } });
        ok(r.status === 403, 'provider cannot record a payment -> 403');
        r = await req('POST', '/api/payments', { client: adminC, body: { booking_id: b1Id } });
        ok(r.status === 403, 'administrator cannot record a payment -> 403');
        r = await req('POST', '/api/payments', { client: c1C, body: { booking_id: 'abc' } });
        ok(r.status === 400, 'non-numeric booking id -> 400');
        r = await req('POST', '/api/payments', { client: c1C, body: {} });
        ok(r.status === 400, 'missing booking id -> 400');
        r = await req('POST', '/api/payments', { client: c1C, body: { booking_id: 99999999 } });
        ok(r.status === 404, 'unknown booking id -> 404');

        // A customer can only pay for their own accepted booking.
        r = await req('POST', '/api/bookings', {
            client: c1C, body: { service_id: s1Id, booking_date: day(10) }
        });
        ok(r.status === 201, 'payment-test booking created -> 201');
        const payB1 = r.data.booking_id;
        r = await req('PATCH', `/api/bookings/${payB1}`, {
            client: p1C, body: { action: 'accept' }
        });
        ok(r.status === 200, 'provider accepts payment-test booking -> 200');
        r = await req('POST', '/api/payments', { client: c2C, body: { booking_id: payB1 } });
        ok(r.status === 404, "another customer cannot pay someone else's booking -> 404");
        const [foreignPay] = await pool.execute(
            'SELECT COUNT(*) AS n FROM payments WHERE booking_id = ?', [payB1]);
        ok(Number(foreignPay[0].n) === 0, 'rejected foreign payment stored no row');

        // The charged amount is the booking's price snapshot from MySQL, even
        // when the client sends its own amount/status fields.
        const [snapRows] = await pool.execute(
            'SELECT price FROM services WHERE service_id = ?', [s1Id]);
        const snapPrice = Number(snapRows[0].price);
        r = await req('POST', '/api/payments', {
            client: c1C, body: { booking_id: payB1, amount: '0.01', status: 'failed' }
        });
        ok(r.status === 201, 'simulated payment -> 201');
        ok(Number(r.data.payment.amount) === snapPrice,
            'response amount equals the price snapshot (' + snapPrice + ')');
        const [payRow] = await pool.execute(
            'SELECT amount, status, customer_id FROM payments WHERE booking_id = ?', [payB1]);
        ok(payRow.length === 1 && Number(payRow[0].amount) === snapPrice &&
            payRow[0].status === 'succeeded' && Number(payRow[0].customer_id) === ids.c1,
            'stored payment = snapshot amount, succeeded, payer id (client fields ignored)');

        // Both dashboards read the same payment state.
        r = await req('GET', '/api/bookings/mine', { client: c1C });
        const minePaid = r.status === 200 ? (r.data || []).find(b => b.booking_id === payB1) : null;
        ok(minePaid && Number(minePaid.paid) === 1 && Number(minePaid.paid_amount) === snapPrice,
            'GET /mine reports paid + paid_amount for the Pay Now badge');
        r = await req('GET', '/api/bookings/requests', { client: p1C });
        const provPaid = r.status === 200 ? (r.data || []).find(b => b.booking_id === payB1) : null;
        ok(provPaid && Number(provPaid.paid) === 1 && Number(provPaid.paid_amount) === snapPrice,
            'provider request list reports the same payment status');
        r = await req('POST', '/api/payments', { client: c1C, body: { booking_id: payB1 } });
        ok(r.status === 409, 'second payment for the same booking -> 409');

        // Two simultaneous payments: exactly one wins (row lock + UNIQUE).
        r = await req('POST', '/api/bookings', {
            client: c2C, body: { service_id: s1Id, booking_date: day(11) }
        });
        ok(r.status === 201, 'race booking created -> 201');
        const raceB = r.data.booking_id;
        r = await req('PATCH', `/api/bookings/${raceB}`, {
            client: p1C, body: { action: 'accept' }
        });
        ok(r.status === 200, 'provider accepts race booking -> 200');
        const race = await Promise.all([
            req('POST', '/api/payments', { client: c2C, body: { booking_id: raceB } }),
            req('POST', '/api/payments', { client: c2C, body: { booking_id: raceB } })
        ]);
        const raceStatuses = race.map(x => x.status).sort((a, b) => a - b);
        ok(raceStatuses.join(',') === '201,409',
            'concurrent payments -> one 201 and one 409 (got ' + raceStatuses.join(',') + ')');
        const [raceRows] = await pool.execute(
            'SELECT COUNT(*) AS n FROM payments WHERE booking_id = ?', [raceB]);
        ok(Number(raceRows[0].n) === 1, 'concurrent payments stored exactly one row');

        // Only accepted bookings can be paid.
        r = await req('POST', '/api/bookings', {
            client: c2C, body: { service_id: s1Id, booking_date: day(12) }
        });
        ok(r.status === 201, 'rejected-state booking created -> 201');
        const rejB = r.data.booking_id;
        r = await req('PATCH', `/api/bookings/${rejB}`, {
            client: p1C, body: { action: 'reject' }
        });
        ok(r.status === 200, 'provider rejects it -> 200');
        r = await req('POST', '/api/payments', { client: c2C, body: { booking_id: rejB } });
        ok(r.status === 409, 'payment on a rejected booking -> 409');

        // A disabled account cannot pay, even for its own accepted booking.
        r = await req('POST', '/api/bookings', {
            client: c1C, body: { service_id: s1Id, booking_date: day(13) }
        });
        ok(r.status === 201, 'disabled-payer booking created -> 201');
        const disB = r.data.booking_id;
        r = await req('PATCH', `/api/bookings/${disB}`, {
            client: p1C, body: { action: 'accept' }
        });
        ok(r.status === 200, 'provider accepts it -> 200');
        r = await req('PATCH', `/api/admin/customers/${ids.c1}`, {
            client: adminC, body: { status: 'disabled' }
        });
        ok(r.status === 200, 'admin disables the payer -> 200');
        r = await req('POST', '/api/payments', { client: c1C, body: { booking_id: disB } });
        ok(r.status === 403, 'disabled customer cannot pay -> 403');
        r = await req('PATCH', `/api/admin/customers/${ids.c1}`, {
            client: adminC, body: { status: 'active' }
        });
        ok(r.status === 200, 'admin reactivates the payer -> 200');
        r = await req('POST', '/api/payments', { client: c1C, body: { booking_id: disB } });
        ok(r.status === 201, 'reactivated customer can pay -> 201');

        console.log('\n== Statistics (live MySQL counts) ==');
        await checkStats('stats match SQL counts (mid-test)');

        console.log('\n== Security: admin-only access ==');
        r = await req('GET', '/api/admin/stats');
        ok(r.status === 401, 'unauthenticated stats -> 401');
        r = await req('GET', '/api/admin/customers', { client: c1C });
        ok(r.status === 403, 'customer blocked from admin customers -> 403');
        r = await req('GET', '/api/admin/services', { client: p1C });
        ok(r.status === 403, 'provider blocked from admin services -> 403');
        r = await req('PATCH', `/api/admin/services/${s1Id}`, { client: p1C, body: { status: 'disabled' } });
        ok(r.status === 403, 'provider cannot archive via admin API -> 403');
        r = await req('PATCH', `/api/admin/customers/${ids.c2}`, {
            client: c1C, body: { status: 'disabled' }
        });
        ok(r.status === 403, 'customer cannot disable others -> 403');
        r = await req('GET', '/admin.html', { redirect: 'manual' });
        ok(r.status === 404, 'legacy web page route removed -> 404');

        // Every admin endpoint must reject an anonymous request outright.
        const adminReadPaths = [
            '/api/admin/users', '/api/admin/providers', '/api/admin/customers',
            '/api/admin/services', '/api/admin/bookings', '/api/admin/payments',
            '/api/admin/stats'
        ];
        for (const p of adminReadPaths) {
            const res = await req('GET', p);
            ok(res.status === 401, 'unauthenticated ' + p + ' -> 401');
        }

        // No admin response may ever carry a credential field.
        const leaky = [];
        for (const p of adminReadPaths) {
            const res = await req('GET', p, { client: adminC });
            if (res.status !== 200) { leaky.push(p + ' -> http ' + res.status); continue; }
            if (/password/i.test(JSON.stringify(res.data))) leaky.push(p + ' -> password field');
        }
        ok(leaky.length === 0, 'no admin endpoint returns password material' +
            (leaky.length ? ' [' + leaky.join(', ') + ']' : ''));

        console.log('\n== Disabled provider: hidden from listings, blocked from bookings ==');
        r = await req('PATCH', `/api/admin/providers/${ids.p1}`, {
            client: adminC, body: { status: 'disabled' }
        });
        ok(r.status === 200, 'admin disables provider -> 200');
        r = await req('GET', '/api/services');
        ok(!r.data.some(x => x.id === s1Id || x.id === s2Id),
            'disabled provider services hidden from public listing');
        r = await req('POST', '/api/bookings', {
            client: c1C, body: { service_id: s1Id, booking_date: day(4) }
        });
        ok(r.status === 409, 'booking with disabled provider -> 409');
        r = await req('GET', '/api/admin/services', { client: adminC });
        const hidden = (r.data || []).find(x => x.id === s1Id);
        ok(hidden && hidden.provider_status === 'disabled',
            'admin list flags service hidden by disabled provider');
        r = await login(p1C, p1Email, 'Apple01*');
        ok(r.status === 403, 'disabled provider login blocked -> 403');
        r = await req('PATCH', `/api/admin/providers/${ids.p1}`, {
            client: adminC, body: { status: 'active' }
        });
        ok(r.status === 200, 'admin reactivates provider -> 200');
        r = await req('GET', '/api/services');
        ok(r.data.some(x => x.id === s1Id), 'reactivated provider services visible again');

        await checkStats('stats match SQL counts (end-test)');

        console.log('\n== Logout (stateless) ==');
        const c1TokenBeforeLogout = c1C.token;
        r = await req('POST', '/api/auth/logout', { client: c1C });
        ok(r.status === 200, 'logout -> 200');
        ok(!r.setCookie, 'logout sets no cookies');
        r = await req('GET', '/api/auth/me', { token: c1TokenBeforeLogout });
        ok(r.status === 200, 'JWT still valid after stateless logout (until exp)');
        c1C.token = null;
        r = await req('GET', '/api/auth/me', { client: c1C });
        ok(r.status === 401, 'me with no token after logout -> 401');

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
