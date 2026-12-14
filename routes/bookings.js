// Booking API: customers request/cancel, providers accept/reject/complete.
// Price: bookings.price is a snapshot taken at booking CREATION from
// services.price; payments charge that stored amount even if the provider
// changes the service price later. Backfill limitation for pre-existing rows
// (original price unknown, current service price used) is documented in
// scripts/migrate-payments.js. Completion requires a recorded payment.
const express = require('express');
const pool = require('../database/connection');
const { requireRole } = require('../middleware/auth');

const router = express.Router();

const ID_RE = /^\d+$/;

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

// Only these transitions exist; anything else is a 409.
const NEXT_STATUS = { accept: ['pending'], reject: ['pending'], complete: ['accepted'] };

const TARGET_STATUS = { accept: 'accepted', reject: 'rejected', complete: 'completed' };

const ACTION_MESSAGE = {
    accept: 'Booking accepted',
    reject: 'Booking rejected',
    complete: 'Booking completed'
};

function pad(value) { return String(value).padStart(2, '0'); }

function formatDate(date) {
    return date.getFullYear() + '-' + pad(date.getMonth() + 1) + '-' + pad(date.getDate());
}

function today() { return formatDate(new Date()); }

// mysql2 returns DATE columns as JS Date; expose plain YYYY-MM-DD to the UI.
function dateText(value) {
    return value instanceof Date ? formatDate(value) : String(value);
}

function serializeDates(row) {
    return Object.assign({}, row, { booking_date: dateText(row.booking_date) });
}

// Real calendar date, today <= date <= today + 365 days.
function validBookingDate(value) {
    if (typeof value !== 'string' || !DATE_RE.test(value)) return false;
    const year = Number(value.slice(0, 4));
    const month = Number(value.slice(5, 7));
    const day = Number(value.slice(8, 10));
    const probe = new Date(year, month - 1, day);
    if (probe.getFullYear() !== year || probe.getMonth() !== month - 1 || probe.getDate() !== day) return false;
    const max = new Date();
    max.setDate(max.getDate() + 365);
    return value >= today() && value <= formatDate(max);
}

// Request a booking for an active service (active provider required).
// Transaction + FOR UPDATE on the service row prevents duplicate/conflicting
// bookings and races with provider delete/archive.
router.post('/', requireRole('customer'), async (req, res) => {
    const { service_id, booking_date } = (req.body || {});
    if (!ID_RE.test(String(service_id))) return res.status(400).json({ error: 'Invalid service id' });
    if (!validBookingDate(booking_date)) {
        return res.status(400).json({
            error: 'Booking date must be a valid date between today and one year ahead'
        });
    }
    const conn = await pool.getConnection();
    try {
        await conn.beginTransaction();
        const [services] = await conn.execute(
            'SELECT s.service_id, s.active, s.price, u.status AS provider_status FROM services s JOIN users u ON u.user_id = s.provider_id WHERE s.service_id = ? FOR UPDATE',
            [service_id]
        );
        if (!services.length) {
            await conn.rollback();
            return res.status(404).json({ error: 'Service not found' });
        }
        if (!Number(services[0].active)) {
            await conn.rollback();
            return res.status(409).json({ error: 'This service is no longer available' });
        }
        if (services[0].provider_status !== 'active') {
            await conn.rollback();
            return res.status(409).json({ error: 'This provider is not active' });
        }
        const customerId = req.user.user_id;
        const [dupes] = await conn.execute(
            'SELECT booking_id FROM bookings WHERE customer_id = ? AND service_id = ? AND booking_date = ? AND status IN (?, ?) LIMIT 1',
            [customerId, service_id, booking_date, 'pending', 'accepted']
        );
        if (dupes.length) {
            await conn.rollback();
            return res.status(409).json({
                error: 'You already have an open booking for this service on that date'
            });
        }
        const [conflicts] = await conn.execute(
            'SELECT booking_id FROM bookings WHERE service_id = ? AND booking_date = ? AND status IN (?, ?) AND customer_id <> ? LIMIT 1',
            [service_id, booking_date, 'pending', 'accepted', customerId]
        );
        if (conflicts.length) {
            await conn.rollback();
            return res.status(409).json({ error: 'This service is already booked for that date' });
        }
        const [result] = await conn.execute(
            'INSERT INTO bookings (customer_id, service_id, booking_date, status, price) VALUES (?, ?, ?, ?, ?)',
            [customerId, service_id, booking_date, 'pending', services[0].price]
        );
        await conn.commit();
        return res.status(201).json({
            message: 'Booking requested. Waiting for the provider to accept.',
            booking_id: result.insertId
        });
    } catch (err) {
        try { await conn.rollback(); } catch (_) { /* connection already unusable */ }
        console.error(err);
        return res.status(500).json({ error: 'Could not request the booking' });
    } finally {
        conn.release();
    }
});

// The customer's own bookings (current price from MySQL via JOIN).
// provider_name/location come from the service's provider so the mobile
// Bookings tab can render them without a second request per row (a service
// refetch would 404 for archived services, which history rows often are).
router.get('/mine', requireRole('customer'), async (req, res) => {
    try {
        const [rows] = await pool.execute(
            'SELECT b.booking_id, b.booking_date, b.status, b.price, s.title AS service_title, s.active, ' +
            'u.name AS provider_name, s.location, ' +
            '(p.payment_id IS NOT NULL) AS paid, p.amount AS paid_amount ' +
            'FROM bookings b JOIN services s ON s.service_id = b.service_id ' +
            'JOIN users u ON u.user_id = s.provider_id ' +
            'LEFT JOIN payments p ON p.booking_id = b.booking_id ' +
            'WHERE b.customer_id = ? ORDER BY b.booking_date, b.booking_id',
            [req.user.user_id]
        );
        return res.json(rows.map(serializeDates));
    } catch (err) {
        console.error(err);
        return res.status(500).json({ error: 'Could not load your bookings' });
    }
});

// Cancel: own booking, pending only, hard delete (no schema change).
router.delete('/:id', requireRole('customer'), async (req, res) => {
    if (!ID_RE.test(req.params.id)) return res.status(400).json({ error: 'Invalid booking id' });
    const conn = await pool.getConnection();
    try {
        await conn.beginTransaction();
        const [rows] = await conn.execute(
            'SELECT booking_id, status FROM bookings WHERE booking_id = ? AND customer_id = ? FOR UPDATE',
            [req.params.id, req.user.user_id]
        );
        if (!rows.length) {
            await conn.rollback();
            return res.status(404).json({ error: 'Booking not found' });
        }
        if (rows[0].status !== 'pending') {
            await conn.rollback();
            return res.status(409).json({ error: 'Only pending bookings can be cancelled' });
        }
        await conn.execute('DELETE FROM bookings WHERE booking_id = ?', [req.params.id]);
        await conn.commit();
        return res.json({ message: 'Booking cancelled' });
    } catch (err) {
        try { await conn.rollback(); } catch (_) { /* connection already unusable */ }
        console.error(err);
        return res.status(500).json({ error: 'Could not cancel the booking' });
    } finally {
        conn.release();
    }
});

// Requests for this provider's own services.
router.get('/requests', requireRole('provider'), async (req, res) => {
    try {
        const [rows] = await pool.execute(
            'SELECT b.booking_id, b.booking_date, b.status, b.price, u.name AS customer_name, s.title AS service_title, ' +
            '(p.payment_id IS NOT NULL) AS paid, p.amount AS paid_amount ' +
            'FROM bookings b JOIN services s ON s.service_id = b.service_id JOIN users u ON u.user_id = b.customer_id ' +
            'LEFT JOIN payments p ON p.booking_id = b.booking_id ' +
            'WHERE s.provider_id = ? ORDER BY b.booking_date, b.booking_id',
            [req.user.user_id]
        );
        return res.json(rows.map(serializeDates));
    } catch (err) {
        console.error(err);
        return res.status(500).json({ error: 'Could not load booking requests' });
    }
});

// Provider transition: pending -> accepted/rejected, accepted -> completed.
// Completion is blocked before the scheduled date. Ownership via provider_id in SQL.
router.patch('/:id', requireRole('provider'), async (req, res) => {
    if (!ID_RE.test(req.params.id)) return res.status(400).json({ error: 'Invalid booking id' });
    const action = (req.body || {}).action;
    if (!Object.prototype.hasOwnProperty.call(NEXT_STATUS, action)) {
        return res.status(400).json({ error: 'Action must be accept, reject or complete' });
    }
    const conn = await pool.getConnection();
    try {
        await conn.beginTransaction();
        const [rows] = await conn.execute(
            'SELECT b.booking_id, b.booking_date, b.status FROM bookings b ' +
            'JOIN services s ON s.service_id = b.service_id WHERE b.booking_id = ? AND s.provider_id = ? FOR UPDATE',
            [req.params.id, req.user.user_id]
        );
        if (!rows.length) {
            await conn.rollback();
            return res.status(404).json({ error: 'Booking not found' });
        }
        const booking = rows[0];
        if (!NEXT_STATUS[action].includes(booking.status)) {
            await conn.rollback();
            const expected = action === 'complete' ? 'accepted' : 'pending';
            return res.status(409).json({ error: 'Only ' + expected + ' bookings can be ' + action + 'ed' });
        }
        if (action === 'complete' && dateText(booking.booking_date) > today()) {
            await conn.rollback();
            return res.status(409).json({ error: 'A booking cannot be completed before its scheduled date' });
        }
        if (action === 'complete') {
            // Booking row is already locked by FOR UPDATE, so this read is current.
            const [payments] = await conn.execute(
                'SELECT payment_id FROM payments WHERE booking_id = ? FOR UPDATE',
                [req.params.id]
            );
            if (!payments.length) {
                await conn.rollback();
                return res.status(409).json({ error: 'Payment is required before completing this booking' });
            }
        }
        await conn.execute(
            'UPDATE bookings SET status = ? WHERE booking_id = ?',
            [TARGET_STATUS[action], req.params.id]
        );
        await conn.commit();
        return res.json({ message: ACTION_MESSAGE[action] });
    } catch (err) {
        try { await conn.rollback(); } catch (_) { /* connection already unusable */ }
        console.error(err);
        return res.status(500).json({ error: 'Could not update the booking' });
    } finally {
        conn.release();
    }
});

module.exports = router;
