// Admin management: providers (approve/disable), customers (disable/reactivate),
// services (archive/reactivate), read-only bookings and simulated payments,
// and dashboard statistics. All queries are parameterized; role is always in
// the WHERE clause so updates can never cross roles.
const express = require('express');
const pool = require('../database/connection');
const { requireRole } = require('../middleware/auth');

const router = express.Router();

const ID_RE = /^\d+$/;

// Only statuses that exist in the users ENUM. Reject and disable both map to
// 'disabled' (blocks login); approve and reactivate map to 'active'.
const ALLOWED = { active: 'active', disabled: 'disabled' };

// mysql2 returns DATE/DATETIME as JS Date; expose plain text to the UI.
function pad(value) { return String(value).padStart(2, '0'); }

function formatDate(date) {
    return date.getFullYear() + '-' + pad(date.getMonth() + 1) + '-' + pad(date.getDate());
}

function dateText(value) { return value instanceof Date ? formatDate(value) : String(value); }

function dateTimeText(value) {
    if (!(value instanceof Date)) return String(value);
    return formatDate(value) + ' ' + pad(value.getHours()) + ':' + pad(value.getMinutes()) +
        ':' + pad(value.getSeconds());
}

// List all provider accounts, pending ones first.
router.get('/providers', requireRole('admin'), async (req, res) => {
    try {
        const [rows] = await pool.execute(
            "SELECT user_id, name, email, status FROM users WHERE role = 'provider' ORDER BY FIELD(status, 'pending', 'active', 'disabled'), user_id"
        );
        return res.json(rows);
    } catch (err) {
        console.error(err);
        return res.status(500).json({ error: 'Could not load providers' });
    }
});

// Change a provider's status (approve / reactivate -> active, reject / disable -> disabled).
router.patch('/providers/:id', requireRole('admin'), async (req, res) => {
    if (!ID_RE.test(req.params.id)) return res.status(400).json({ error: 'Invalid provider id' });
    const status = (req.body || {}).status;
    if (!Object.prototype.hasOwnProperty.call(ALLOWED, status)) {
        return res.status(400).json({ error: 'Status must be active or disabled' });
    }
    if (Number(req.params.id) === req.user.user_id) {
        return res.status(403).json({ error: 'You cannot change your own account status' });
    }
    try {
        // role in the WHERE clause guarantees only provider accounts are affected.
        const [result] = await pool.execute(
            'UPDATE users SET status = ? WHERE user_id = ? AND role = ?',
            [ALLOWED[status], req.params.id, 'provider']
        );
        if (!result.affectedRows) return res.status(404).json({ error: 'Provider not found' });
        const message = ALLOWED[status] === 'active'
            ? 'Provider account activated. The provider can now log in.'
            : 'Provider account disabled. Active sessions are revoked.';
        return res.json({ message });
    } catch (err) {
        console.error(err);
        return res.status(500).json({ error: 'Could not update the provider' });
    }
});

// All accounts for the user-management screen: role + status for every
// account, plus real workload counts (services owned and bookings on those
// services) so an administrator can see what an account actually holds.
// Password hashes are never selected; the client filters on role/status.
router.get('/users', requireRole('admin'), async (req, res) => {
    try {
        const [rows] = await pool.execute(
            'SELECT u.user_id, u.name, u.email, u.role, u.status, ' +
            '(SELECT COUNT(*) FROM services s WHERE s.provider_id = u.user_id) AS service_count, ' +
            '(SELECT COUNT(*) FROM bookings b JOIN services sb ON sb.service_id = b.service_id ' +
            'WHERE sb.provider_id = u.user_id) AS booking_count ' +
            "FROM users u ORDER BY FIELD(u.status, 'pending', 'active', 'disabled'), u.user_id"
        );
        return res.json(rows);
    } catch (err) {
        console.error(err);
        return res.status(500).json({ error: 'Could not load users' });
    }
});

// ---- Customers: list and disable/reactivate (booking history untouched). ----

router.get('/customers', requireRole('admin'), async (req, res) => {
    try {
        const [rows] = await pool.execute(
            "SELECT user_id, name, email, status FROM users WHERE role = 'customer' ORDER BY user_id"
        );
        return res.json(rows);
    } catch (err) {
        console.error(err);
        return res.status(500).json({ error: 'Could not load customers' });
    }
});

router.patch('/customers/:id', requireRole('admin'), async (req, res) => {
    if (!ID_RE.test(req.params.id)) return res.status(400).json({ error: 'Invalid customer id' });
    const status = (req.body || {}).status;
    if (!Object.prototype.hasOwnProperty.call(ALLOWED, status)) {
        return res.status(400).json({ error: 'Status must be active or disabled' });
    }
    try {
        // role in the WHERE clause: only customer accounts are affected (an admin's
        // own id can never match, so self-disabling is impossible).
        const [result] = await pool.execute(
            'UPDATE users SET status = ? WHERE user_id = ? AND role = ?',
            [ALLOWED[status], req.params.id, 'customer']
        );
        if (!result.affectedRows) return res.status(404).json({ error: 'Customer not found' });
        const message = ALLOWED[status] === 'active'
            ? 'Customer account reactivated. The customer can now log in.'
            : 'Customer account disabled. Active sessions are revoked.';
        return res.json({ message });
    } catch (err) {
        console.error(err);
        return res.status(500).json({ error: 'Could not update the customer' });
    }
});

// ---- Services: list all (incl. archived), archive/reactivate. Never DELETE,
// so booking history and price snapshots stay intact. ----

router.get('/services', requireRole('admin'), async (req, res) => {
    try {
        const [rows] = await pool.execute(
            'SELECT s.service_id AS id, s.title, s.category, s.price, s.location, s.active, ' +
            'u.name AS provider_name, u.status AS provider_status, ' +
            '(SELECT COUNT(*) FROM bookings b WHERE b.service_id = s.service_id) AS booking_count ' +
            'FROM services s JOIN users u ON u.user_id = s.provider_id ORDER BY s.active DESC, s.service_id'
        );
        return res.json(rows);
    } catch (err) {
        console.error(err);
        return res.status(500).json({ error: 'Could not load services' });
    }
});

router.patch('/services/:id', requireRole('admin'), async (req, res) => {
    if (!ID_RE.test(req.params.id)) return res.status(400).json({ error: 'Invalid service id' });
    const status = (req.body || {}).status;
    if (!Object.prototype.hasOwnProperty.call(ALLOWED, status)) {
        return res.status(400).json({ error: 'Status must be active or disabled' });
    }
    const active = ALLOWED[status] === 'active' ? 1 : 0;
    try {
        const [result] = await pool.execute(
            'UPDATE services SET active = ? WHERE service_id = ?',
            [active, req.params.id]
        );
        if (!result.affectedRows) return res.status(404).json({ error: 'Service not found' });
        const message = active
            ? 'Service reactivated. It is visible in the public catalogue again.'
            : 'Service archived. It is hidden from the public catalogue; booking history is preserved.';
        return res.json({ message });
    } catch (err) {
        console.error(err);
        return res.status(500).json({ error: 'Could not update the service' });
    }
});

// ---- Bookings: read-only overview for admin (no status changes). ----

router.get('/bookings', requireRole('admin'), async (req, res) => {
    try {
        const [rows] = await pool.execute(
            'SELECT b.booking_id, b.booking_date, b.status, b.price, ' +
            'cu.name AS customer_name, pu.name AS provider_name, s.title AS service_title, ' +
            '(p.payment_id IS NOT NULL) AS paid, p.amount AS paid_amount ' +
            'FROM bookings b JOIN services s ON s.service_id = b.service_id ' +
            'JOIN users cu ON cu.user_id = b.customer_id JOIN users pu ON pu.user_id = s.provider_id ' +
            'LEFT JOIN payments p ON p.booking_id = b.booking_id ' +
            'ORDER BY b.booking_date, b.booking_id'
        );
        return res.json(rows.map(row => Object.assign({}, row, {
            booking_date: dateText(row.booking_date)
        })));
    } catch (err) {
        console.error(err);
        return res.status(500).json({ error: 'Could not load bookings' });
    }
});

// ---- Payments: read-only simulated payment records (no create/update/delete). ----

router.get('/payments', requireRole('admin'), async (req, res) => {
    try {
        const [rows] = await pool.execute(
            'SELECT p.payment_id, p.booking_id, p.amount, p.status, p.created_at, ' +
            'u.name AS customer_name, s.title AS service_title ' +
            'FROM payments p JOIN bookings b ON b.booking_id = p.booking_id ' +
            'JOIN users u ON u.user_id = p.customer_id JOIN services s ON s.service_id = b.service_id ' +
            'ORDER BY p.payment_id DESC'
        );
        return res.json(rows.map(row => Object.assign({}, row, {
            created_at: dateTimeText(row.created_at)
        })));
    } catch (err) {
        console.error(err);
        return res.status(500).json({ error: 'Could not load payments' });
    }
});

// ---- Dashboard statistics: live COUNT/SUM aggregates, no demo values. ----
// payments_total is the sum of SIMULATED payment records, not revenue.
// bookings_value_total  = SUM(bookings.price) over every booking on record
//                         (each row carries the price snapshot taken when the
//                         booking was created). It is a booking value, not
//                         revenue: no payment is implied by it.
// bookings_value_completed = the same SUM restricted to completed bookings.

router.get('/stats', requireRole('admin'), async (req, res) => {
    try {
        const [rows] = await pool.execute(
            'SELECT ' +
            "(SELECT COUNT(*) FROM users WHERE role = 'customer') AS customers, " +
            "(SELECT COUNT(*) FROM users WHERE role = 'provider') AS providers, " +
            "(SELECT COUNT(*) FROM users WHERE role = 'provider' AND status = 'pending') AS providers_pending, " +
            "(SELECT COUNT(*) FROM users WHERE role = 'provider' AND status = 'active') AS providers_active, " +
            "(SELECT COUNT(*) FROM users WHERE role = 'provider' AND status = 'disabled') AS providers_disabled, " +
            '(SELECT COUNT(*) FROM services) AS services_total, ' +
            '(SELECT COUNT(*) FROM services WHERE active = 1) AS services_active, ' +
            '(SELECT COUNT(*) FROM services WHERE active = 0) AS services_archived, ' +
            '(SELECT COUNT(*) FROM bookings) AS bookings_total, ' +
            "(SELECT COUNT(*) FROM bookings WHERE status = 'pending') AS bookings_pending, " +
            "(SELECT COUNT(*) FROM bookings WHERE status = 'accepted') AS bookings_accepted, " +
            "(SELECT COUNT(*) FROM bookings WHERE status = 'rejected') AS bookings_rejected, " +
            "(SELECT COUNT(*) FROM bookings WHERE status = 'completed') AS bookings_completed, " +
            'COALESCE((SELECT SUM(price) FROM bookings), 0) AS bookings_value_total, ' +
            "COALESCE((SELECT SUM(price) FROM bookings WHERE status = 'completed'), 0) AS bookings_value_completed, " +
            '(SELECT COUNT(*) FROM payments) AS payments_count, ' +
            'COALESCE((SELECT SUM(amount) FROM payments), 0) AS payments_total'
        );
        return res.json(rows[0]);
    } catch (err) {
        console.error(err);
        return res.status(500).json({ error: 'Could not load statistics' });
    }
});

module.exports = router;
