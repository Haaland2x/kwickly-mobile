// One-time admin setup. Credentials come from the environment only.
// Usage: ADMIN_EMAIL=... ADMIN_NAME=... ADMIN_PASSWORD=... npm run setup:admin
require('dotenv').config();
const bcrypt = require('bcryptjs');
const pool = require('../database/connection');

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PASSWORD_RE = /^(?=.*[A-Za-z])(?=.*\d).{8,72}$/;

function fail(message) {
    console.error(message);
    process.exit(1);
}

async function main() {
    const email = process.env.ADMIN_EMAIL || '';
    const name = process.env.ADMIN_NAME || '';
    const password = process.env.ADMIN_PASSWORD || '';
    if (!EMAIL_RE.test(email) || email.length > 255) fail('ADMIN_EMAIL is missing or invalid');
    if (typeof name !== 'string' || !name.trim() || name.length > 100)
        fail('ADMIN_NAME is missing or invalid');
    if (!PASSWORD_RE.test(password) || Buffer.byteLength(password, 'utf8') > 72) {
        fail('ADMIN_PASSWORD must be 8-72 bytes and include at least one letter and one digit');
    }
    const [existing] = await pool.execute('SELECT user_id FROM users WHERE email = ?', [email]);
    if (existing.length) {
        console.log('Admin already exists for ' + email + '; nothing to do.');
        process.exit(0);
    }
    const hash = await bcrypt.hash(password, 10);
    await pool.execute(
        "INSERT INTO users (name, email, password_hash, role, status) VALUES (?, ?, ?, 'admin', 'active')",
        [name, email, hash]
    );
    console.log('Admin account created for ' + email);
    process.exit(0);
}

main().catch((err) => fail(err.message));
