// Reset every test/demo account password in kwickly_mobile_db to the shared
// local test password (see README). Usage: npm run setup:passwords
//
// - Refuses to run against any other schema, so the original Kwickly
//   database is never touched.
// - Hashes with bcryptjs at 10 rounds, exactly like registration/login.
// - Only rewrites users.password_hash; names, emails, roles, statuses,
//   services, bookings and payments are left exactly as they are.
// - Verifies afterwards that every account matches the new password.
require('dotenv').config();
const bcrypt = require('bcryptjs');
const pool = require('../database/connection');

const PASSWORD_RE = /^(?=.*[A-Za-z])(?=.*\d).{8,72}$/;
// Shared local test password for all test/demo accounts (fictional data only).
const TEST_PASSWORD = 'Apple01*';

function fail(message) {
    console.error(message);
    process.exit(1);
}

async function main() {
    if (!PASSWORD_RE.test(TEST_PASSWORD) ||
        Buffer.byteLength(TEST_PASSWORD, 'utf8') > 72) {
        fail('TEST_PASSWORD must satisfy the server regex (8-72 bytes, letter + digit)');
    }

    // Safety: never touch the original Kwickly schema.
    const [meta] = await pool.query('SELECT DATABASE() AS db');
    if (meta[0].db !== 'kwickly_mobile_db') {
        fail('Refusing to run: expected kwickly_mobile_db, got ' + meta[0].db);
    }

    // Every account in this database is fictional test/demo data.
    const [users] = await pool.execute(
        'SELECT user_id, email, role, status, password_hash FROM users ORDER BY user_id'
    );
    if (!users.length) {
        fail('No accounts found; run "npm run setup:demo" first.');
    }

    const hash = await bcrypt.hash(TEST_PASSWORD, 10);
    await pool.execute('UPDATE users SET password_hash = ?', [hash]);

    // Re-read after the UPDATE so verification checks the stored hashes.
    const [stored] = await pool.execute('SELECT email, password_hash FROM users');
    const failed = [];
    for (const row of stored) {
        if (!(await bcrypt.compare(TEST_PASSWORD, row.password_hash))) failed.push(row.email);
    }
    if (failed.length) {
        fail('Verification failed for: ' + failed.join(', '));
    }

    const byRole = users.reduce((acc, user) => {
        acc[user.role] = (acc[user.role] || 0) + 1;
        return acc;
    }, {});
    console.log('Updated ' + users.length + ' test account passwords to the shared test password:');
    console.log('  customers: ' + (byRole.customer || 0) +
        ', providers: ' + (byRole.provider || 0) +
        ', admins: ' + (byRole.admin || 0));
    console.log('Verified all ' + stored.length + ' stored hashes match it.');
    process.exit(0);
}

main().catch((err) => fail(err.message));
