// Isolated local demo accounts for Bruno / mobile testing.
// Usage: npm run setup:demo
//
// Creates (or resets) three active accounts plus fixture data in the
// kwickly_mobile_db database ONLY (refuses to run against any other schema):
//   - demo customer   (active)
//   - demo provider   (active = approved)
//   - demo admin      (active; no public admin registration exists)
// All demo accounts share the fixed test password DEMO_PASSWORD below so the
// accounts can be switched easily during a presentation. The matching
// credentials + test dates are written into bruno/environments/local.bru
// (gitignored); nothing is committed.
require('dotenv').config();
const fs = require('fs');
const path = require('path');
const bcrypt = require('bcryptjs');
const pool = require('../database/connection');

const PASSWORD_RE = /^(?=.*[A-Za-z])(?=.*\d).{8,72}$/;
// Shared local test password for every demo account (fictional data only).
const DEMO_PASSWORD = 'Apple01*';
const OUT_FILE = path.join(__dirname, '..', 'bruno', 'environments', 'local.bru');

function fail(message) {
    console.error(message);
    process.exit(1);
}

function fmt(date) {
    const p = n => String(n).padStart(2, '0');
    return date.getFullYear() + '-' + p(date.getMonth() + 1) + '-' + p(date.getDate());
}

async function upsert(name, email, password, role, status) {
    const hash = await bcrypt.hash(password, 10);
    const [existing] = await pool.execute('SELECT user_id FROM users WHERE email = ?', [email]);
    if (existing.length) {
        await pool.execute(
            'UPDATE users SET name = ?, password_hash = ?, role = ?, status = ? WHERE user_id = ?',
            [name, hash, role, status, existing[0].user_id]
        );
        return existing[0].user_id;
    }
    const [result] = await pool.execute(
        'INSERT INTO users (name, email, password_hash, role, status) VALUES (?, ?, ?, ?, ?)',
        [name, email, hash, role, status]
    );
    return result.insertId;
}

async function main() {
    if (!PASSWORD_RE.test(DEMO_PASSWORD) ||
        Buffer.byteLength(DEMO_PASSWORD, 'utf8') > 72) {
        fail('DEMO_PASSWORD must satisfy the server regex (8-72 bytes, letter + digit)');
    }

    // Safety: never touch the original Kwickly schema.
    const [meta] = await pool.query('SELECT DATABASE() AS db');
    if (meta[0].db !== 'kwickly_mobile_db') {
        fail('Refusing to run: expected kwickly_mobile_db, got ' + meta[0].db);
    }

    const customerEmail = 'demo.customer@kwickly.test';
    const providerEmail = 'demo.provider@kwickly.test';
    const adminEmail = 'demo.admin@kwickly.test';

    await upsert('Demo Customer', customerEmail, DEMO_PASSWORD, 'customer', 'active');
    await upsert('Demo Provider', providerEmail, DEMO_PASSWORD, 'provider', 'active');
    await upsert('Demo Admin', adminEmail, DEMO_PASSWORD, 'admin', 'active');
    // Fixture provider stays PENDING so the admin "approve" request always has
    // a target (register-provider creates it too, if setup:demo was not run).
    await upsert('Fixture Pending Provider', 'fixture.provider@kwickly.test',
        DEMO_PASSWORD, 'provider', 'pending');

    // Booking dates used by the Bruno sequence: today (accept/pay/complete
    // all work on today's date) and tomorrow (create + cancel demo).
    const bookingDate = fmt(new Date());
    const bookingDate2 = fmt(new Date(Date.now() + 86400000));

    const vars = [
        'vars {',
        '  baseUrl: http://localhost:4000',
        '  demoCustomerEmail: ' + customerEmail,
        '  demoCustomerPassword: ' + DEMO_PASSWORD,
        '  demoProviderEmail: ' + providerEmail,
        '  demoProviderPassword: ' + DEMO_PASSWORD,
        '  demoAdminEmail: ' + adminEmail,
        '  demoAdminPassword: ' + DEMO_PASSWORD,
        '  fixtureCustomerEmail: fixture.customer@kwickly.test',
        '  fixtureProviderEmail: fixture.provider@kwickly.test',
        '  bookingDate: ' + bookingDate,
        '  bookingDate2: ' + bookingDate2,
        '  serviceId:',
        '  bookingId:',
        '  bookingId2:',
        '  demoProviderId:',
        '  pendingProviderId:',
        '  jwtCustomer:',
        '  jwtProvider:',
        '  jwtAdmin:',
        '}',
        ''
    ].join('\n');

    fs.mkdirSync(path.dirname(OUT_FILE), { recursive: true });
    fs.writeFileSync(OUT_FILE, vars, 'utf8');

    console.log('Demo accounts ready in kwickly_mobile_db (shared test password: ' + DEMO_PASSWORD + '):');
    console.log('  ' + customerEmail + ' (customer, active)');
    console.log('  ' + providerEmail + ' (provider, approved/active)');
    console.log('  ' + adminEmail + ' (admin, active)');
    console.log('Credentials written to bruno/environments/local.bru (gitignored).');
    console.log('Booking dates: ' + bookingDate + ' and ' + bookingDate2 +
        ' (re-run setup:demo to refresh them).');
    process.exit(0);
}

main().catch((err) => fail(err.message));
