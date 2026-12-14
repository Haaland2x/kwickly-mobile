// Simulated payments: one per booking, charged at the booking's stored price
// snapshot (bookings.price, captured at booking creation). No card data, no
// gateway, no real money movement. Amount is NEVER taken from the client.
const express = require('express');
const pool = require('../database/connection');
const { requireRole } = require('../middleware/auth');

const router = express.Router();

const ID_RE = /^\d+$/;

// Record a simulated payment for the customer's own accepted booking.
router.post('/', requireRole('customer'), async (req, res) => {
    const { booking_id } = (req.body || {});
    if (!ID_RE.test(String(booking_id))) return res.status(400).json({ error: 'Invalid booking id' });
    const conn = await pool.getConnection();
    try {
        await conn.beginTransaction();
        // Lock the booking (and its service) row: serializes payment vs. payment,
        // payment vs. completion and payment vs. cancellation.
        const [rows] = await conn.execute(
            'SELECT b.booking_id, b.customer_id, b.status, b.price FROM bookings b ' +
            'JOIN services s ON s.service_id = b.service_id WHERE b.booking_id = ? FOR UPDATE',
            [booking_id]
        );
        if (!rows.length || rows[0].customer_id !== req.user.user_id) {
            await conn.rollback();
            return res.status(404).json({ error: 'Booking not found' });
        }
        const booking = rows[0];
        if (booking.status !== 'accepted') {
            await conn.rollback();
            return res.status(409).json({ error: 'Only accepted bookings can be paid' });
        }
        const [existing] = await conn.execute(
            'SELECT payment_id FROM payments WHERE booking_id = ? FOR UPDATE',
            [booking_id]
        );
        if (existing.length) {
            await conn.rollback();
            return res.status(409).json({ error: 'This booking has already been paid' });
        }
        // Charged amount = booking price snapshot from MySQL, never a client value.
        await conn.execute(
            'INSERT INTO payments (booking_id, customer_id, amount, status) VALUES (?, ?, ?, ?)',
            [booking_id, req.user.user_id, booking.price, 'succeeded']
        );
        await conn.commit();
        return res.status(201).json({
            message: 'Payment recorded (simulated). No real charge was made.',
            payment: { booking_id: Number(booking_id), amount: booking.price, status: 'succeeded' }
        });
    } catch (err) {
        try { await conn.rollback(); } catch (_) { /* connection already unusable */ }
        // UNIQUE(booking_id) is the final duplicate-payment guard under concurrency.
        if (err && err.code === 'ER_DUP_ENTRY') {
            return res.status(409).json({ error: 'This booking has already been paid' });
        }
        console.error(err);
        return res.status(500).json({ error: 'Could not record the payment' });
    } finally {
        conn.release();
    }
});

module.exports = router;
