// JWT Bearer authentication and role authorization middleware.
const jwt = require('jsonwebtoken');
const pool = require('../database/connection');

// Sign a JWT for an active account. Claims: sub = user id, plus name/role for
// convenience; account status is revalidated on every request (see bearerAuth).
function issueJwt(user) {
    return jwt.sign(
        { sub: String(user.user_id), name: user.name, role: user.role },
        process.env.JWT_SECRET,
        { expiresIn: process.env.JWT_EXPIRES_IN || '1d' }
    );
}

// Verify Authorization: Bearer <jwt>. Mounted on /api before the routers.
// - No Authorization header -> fall through (public endpoints work; protected
//   ones reject with 401 in requireAuth/requireRole).
// - Malformed / bad signature / expired token -> 401.
// - Valid token -> revalidate account status in MySQL and set req.user.
async function bearerAuth(req, res, next) {
    const header = req.get('authorization');
    if (!header) return next();
    const match = /^Bearer\s+(\S+)\s*$/i.exec(header);
    if (!match) return res.status(401).json({ error: 'Malformed Authorization header' });
    let payload;
    try {
        payload = jwt.verify(match[1], process.env.JWT_SECRET);
    } catch (err) {
        return res.status(401).json({ error: 'Invalid or expired token' });
    }
    try {
        const [rows] = await pool.execute(
            'SELECT user_id, name, email, role, status FROM users WHERE user_id = ?', [payload.sub]);
        const account = rows[0];
        if (!account) return res.status(401).json({ error: 'Authentication required' });
        if (account.status !== 'active') {
            return res.status(403).json({ error: 'This account is no longer active.' });
        }
        // Normalized identity: DB is authoritative over token claims.
        // status is included so /api/auth/me can report the real account
        // state (additive; only "active" accounts ever get this far).
        req.user = {
            user_id: account.user_id,
            name: account.name,
            email: account.email,
            role: account.role,
            status: account.status
        };
        return next();
    } catch (err) {
        console.error(err);
        return res.status(500).json({ error: 'Authentication check failed' });
    }
}

// Protected endpoint: bearerAuth has already verified signature, expiry and
// DB status when a token was presented; without one the request is anonymous.
function requireAuth(req, res, next) {
    if (!req.user) return res.status(401).json({ error: 'Authentication required' });
    return next();
}

function requireRole(...roles) {
    return (req, res, next) => {
        if (!req.user) return res.status(401).json({ error: 'Authentication required' });
        if (!roles.includes(req.user.role)) return res.status(403).json({ error: 'Forbidden' });
        return next();
    };
}

module.exports = {
    requireAuth,
    requireRole,
    issueJwt,
    bearerAuth
};
