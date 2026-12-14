const express = require('express');
const bcrypt = require('bcryptjs');
const pool = require('../database/connection');
const { requireAuth, issueJwt } = require('../middleware/auth');

const router = express.Router();

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const PASSWORD_RE = /^(?=.*[A-Za-z])(?=.*\d).{8,72}$/;

const ROUNDS = 10;

function validName(name) {
    return typeof name === 'string' && name.length > 0 && name.length <= 100 && /\S/.test(name);
}

function validEmail(email) {
    return typeof email === 'string' && email.length <= 255 && EMAIL_RE.test(email);
}

function validPassword(password) {
    // Anchored regex plus bcrypt's 72-byte limit (bcrypt truncates beyond it).
    return typeof password === 'string' && PASSWORD_RE.test(password) &&
        Buffer.byteLength(password, 'utf8') <= 72;
}

// Public registration: customers and providers only. No admin, no session.
router.post('/register', async (req, res) => {
    const { name, email, password, role } = (req.body || {});
    if (!validName(name)) return res.status(400).json({
        error: 'Name must be 1-100 characters and contain a non-space character'
    });
    if (!validEmail(email)) return res.status(400).json({ error: 'Enter a valid email address' });
    if (!validPassword(password)) return res.status(400).json({
        error: 'Password must be 8-72 bytes and include at least one letter and one digit'
    });
    if (role !== 'customer' && role !== 'provider') return res.status(400).json({
        error: 'Account type must be customer or provider'
    });
    try {
        const hash = await bcrypt.hash(password, ROUNDS);
        const status = role === 'provider' ? 'pending' : 'active';
        await pool.execute(
            'INSERT INTO users (name, email, password_hash, role, status) VALUES (?, ?, ?, ?, ?)',
            [name, email, hash, role, status]
        );
        const message = role === 'provider'
            ? 'Registration received. Your provider account must be approved by an admin before you can log in.'
            : 'Account created. Please log in.';
        return res.status(201).json({ message });
    } catch (err) {
        if (err && err.code === 'ER_DUP_ENTRY') return res.status(409).json({
            error: 'An account with this email already exists'
        });
        console.error(err);
        return res.status(500).json({ error: 'Registration failed' });
    }
});

// Login: issues a Bearer JWT for active accounts; pending/disabled get 403.
router.post('/login', async (req, res) => {
    const { email, password } = (req.body || {});
    if (!validEmail(email) || !validPassword(password)) {
        return res.status(400).json({ error: 'Invalid email or password' });
    }
    try {
        const [rows] = await pool.execute(
            'SELECT user_id, name, password_hash, role, status FROM users WHERE email = ?',
            [email]
        );
        const user = rows[0];
        const ok = user && await bcrypt.compare(password, user.password_hash);
        if (!ok) return res.status(400).json({ error: 'Invalid email or password' });
        if (user.status === 'pending') return res.status(403).json({
            error: 'This account is pending admin approval and cannot log in yet.'
        });
        if (user.status === 'disabled') return res.status(403).json({
            error: 'This account has been disabled.'
        });
        return res.json({ role: user.role, token: issueJwt(user) });
    } catch (err) {
        console.error(err);
        return res.status(500).json({ error: 'Login failed' });
    }
});

// Logout: JWTs are stateless; the client discards its token. Kept as an
// explicit end-of-session call for API symmetry.
router.post('/logout', (req, res) => {
    return res.json({ message: 'Logged out' });
});

router.get('/me', requireAuth, (req, res) => {
    res.json({ user: req.user });
});

module.exports = router;
