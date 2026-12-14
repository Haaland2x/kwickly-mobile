// Service CRUD: public browsing plus provider-owned create/update/delete.
const express = require('express');
const pool = require('../database/connection');
const { requireRole } = require('../middleware/auth');

const router = express.Router();

// Categories are free-form labels (letters, spaces and "&") so the catalogue
// can grow without a schema change; mobile derives its filter chips from data.
const CATEGORY_RE = /^[A-Za-z][A-Za-z &]{0,49}$/;

const PRICE_RE = /^\d{1,8}(\.\d{1,2})?$/;

const ID_RE = /^\d+$/;

// Server-side input validation (mirrors the client rules).
function validTitle(value) {
    return typeof value === 'string' && value.length >= 1 && value.length <= 100 && /\S/.test(value);
}

function validDescription(value) {
    return typeof value === 'string' && value.length >= 1 && value.length <= 1000 && /\S/.test(value);
}

function validCategory(value) {
    return typeof value === 'string' && CATEGORY_RE.test(value);
}

function validPrice(value) {
    return typeof value === 'string' && PRICE_RE.test(value) && Number(value) > 0;
}

function validLocation(value) {
    return typeof value === 'string' && value.length >= 1 && value.length <= 100 && /\S/.test(value);
}

// Returns an error message, or the normalized fields to persist.
function validateService(body) {
    const source = body || {};
    const price = typeof source.price === 'number' ? String(source.price) : source.price;
    if (!validTitle(source.title)) return {
        error: 'Title must be 1-100 characters and contain a non-space character'
    };
    if (!validDescription(source.description)) return { error: 'Description must be 1-1000 characters' };
    if (!validCategory(source.category)) return {
        error: 'Category must be 1-50 letters, spaces or "&", starting with a letter'
    };
    if (!validPrice(price)) return { error: 'Price must be a positive number with up to two decimals' };
    if (!validLocation(source.location)) return {
        error: 'Location must be 1-100 characters and contain a non-space character'
    };
    return {
        fields: {
            title: source.title,
            description: source.description,
            category: source.category.trim(),
            price: price,
            location: source.location.trim()
        }
    };
}

// LIKE pattern that treats %, _ and \ as literals.
function likePattern(value) {
    return '%' + String(value).replace(/[\\%_]/g, match => '\\' + match) + '%';
}

// Public catalogue: active services only, optional filters, parameterized SQL.
router.get('/', async (req, res) => {
    const { q = '', category = '', location = '', maxPrice = '' } = req.query;
    if (![q, category, location, maxPrice].every(value => typeof value === 'string')) {
        return res.status(400).json({ error: 'Invalid filters' });
    }
    if (maxPrice !== '' && !/^\d+(\.\d{1,2})?$/.test(maxPrice)) {
        return res.status(400).json({ error: 'Invalid filters' });
    }
    // Only active services from active providers are publicly visible.
    let sql =
        'SELECT s.service_id AS id, s.title, s.description, s.category, s.location, s.price, ' +
        'u.name AS provider_name ' +
        'FROM services s JOIN users u ON u.user_id = s.provider_id WHERE s.active = 1 AND u.status = \'active\'';
    const params = [];
    if (q) {
        sql += ' AND (s.title LIKE ? OR s.description LIKE ?)';
        params.push(likePattern(q), likePattern(q));
    }
    if (category) {
        sql += ' AND s.category = ?';
        params.push(category);
    }
    if (location) {
        sql += ' AND s.location LIKE ?';
        params.push(likePattern(location));
    }
    if (maxPrice) {
        sql += ' AND s.price <= ?';
        params.push(maxPrice);
    }
    sql += ' ORDER BY s.service_id';
    try {
        const [rows] = await pool.execute(sql, params);
        return res.json(rows);
    } catch (err) {
        console.error(err);
        return res.status(500).json({ error: 'Could not load services' });
    }
});

// The logged-in provider's own services (including archived ones).
// Declared BEFORE GET /:id so "mine" is not captured by the :id pattern.
router.get('/mine', requireRole('provider'), async (req, res) => {
    try {
        const [rows] = await pool.execute(
            'SELECT service_id AS id, title, description, category, price, location, active FROM services WHERE provider_id = ? ORDER BY service_id',
            [req.user.user_id]
        );
        return res.json(rows);
    } catch (err) {
        console.error(err);
        return res.status(500).json({ error: 'Could not load your services' });
    }
});

// Public single-service lookup (same visibility rules as the list above).
router.get('/:id', async (req, res) => {
    if (!ID_RE.test(req.params.id)) return res.status(400).json({ error: 'Invalid service id' });
    try {
        const [rows] = await pool.execute(
            'SELECT s.service_id AS id, s.title, s.description, s.category, s.location, s.price, ' +
            'u.name AS provider_name ' +
            'FROM services s JOIN users u ON u.user_id = s.provider_id ' +
            'WHERE s.service_id = ? AND s.active = 1 AND u.status = \'active\'',
            [req.params.id]
        );
        // Unknown, archived and disabled-provider services all report 404.
        if (!rows.length) return res.status(404).json({ error: 'Service not found' });
        return res.json(rows[0]);
    } catch (err) {
        console.error(err);
        return res.status(500).json({ error: 'Could not load the service' });
    }
});

// Create: provider_id always comes from the session, never the body.
router.post('/', requireRole('provider'), async (req, res) => {
    const checked = validateService(req.body);
    if (checked.error) return res.status(400).json({ error: checked.error });
    try {
        const [result] = await pool.execute(
            'INSERT INTO services (provider_id, title, description, category, price, location) VALUES (?, ?, ?, ?, ?, ?)',
            [
                req.user.user_id, checked.fields.title, checked.fields.description,
                checked.fields.category, checked.fields.price, checked.fields.location
            ]
        );
        return res.status(201).json({ message: 'Service created', id: result.insertId });
    } catch (err) {
        console.error(err);
        return res.status(500).json({ error: 'Could not create the service' });
    }
});

// Update: ownership enforced by provider_id in the WHERE clause.
router.put('/:id', requireRole('provider'), async (req, res) => {
    if (!ID_RE.test(req.params.id)) return res.status(400).json({ error: 'Invalid service id' });
    const checked = validateService(req.body);
    if (checked.error) return res.status(400).json({ error: checked.error });
    try {
        const [result] = await pool.execute(
            'UPDATE services SET title = ?, description = ?, category = ?, price = ?, location = ? WHERE service_id = ? AND provider_id = ?',
            [
                checked.fields.title, checked.fields.description, checked.fields.category,
                checked.fields.price, checked.fields.location, req.params.id, req.user.user_id
            ]
        );
        // Unknown id and another provider's id both report 404 so ownership is not leaked.
        if (!result.affectedRows) return res.status(404).json({ error: 'Service not found' });
        return res.json({ message: 'Service updated' });
    } catch (err) {
        console.error(err);
        return res.status(500).json({ error: 'Could not update the service' });
    }
});

// Delete: unused services are removed; services referenced by bookings are archived
// (active = 0) so booking integrity is preserved, including under concurrent requests.
router.delete('/:id', requireRole('provider'), async (req, res) => {
    if (!ID_RE.test(req.params.id)) return res.status(400).json({ error: 'Invalid service id' });
    const conn = await pool.getConnection();
    try {
        await conn.beginTransaction();
        const [owned] = await conn.execute(
            'SELECT service_id FROM services WHERE service_id = ? AND provider_id = ? FOR UPDATE',
            [req.params.id, req.user.user_id]
        );
        if (!owned.length) {
            await conn.rollback();
            return res.status(404).json({ error: 'Service not found' });
        }
        const [bookings] = await conn.execute(
            'SELECT COUNT(*) AS n FROM bookings WHERE service_id = ?',
            [req.params.id]
        );
        if (Number(bookings[0].n) > 0) {
            await conn.execute('UPDATE services SET active = 0 WHERE service_id = ?', [req.params.id]);
            await conn.commit();
            return res.json({ message: 'Service archived because it has bookings', archived: true });
        }
        try {
            const [result] = await conn.execute(
                'DELETE FROM services WHERE service_id = ?',
                [req.params.id]
            );
            await conn.commit();
            if (!result.affectedRows) return res.status(404).json({ error: 'Service not found' });
            return res.json({ message: 'Service deleted' });
        } catch (err) {
            // A booking raced the delete; the FK rejected it, so archive instead.
            if (err && (err.code === 'ER_ROW_IS_REFERRED_TO_2' || err.errno === 1217)) {
                await conn.execute('UPDATE services SET active = 0 WHERE service_id = ?', [req.params.id]);
                await conn.commit();
                return res.json({ message: 'Service archived because it has bookings', archived: true });
            }
            throw err;
        }
    } catch (err) {
        try { await conn.rollback(); } catch (_) { /* connection already unusable */ }
        console.error(err);
        return res.status(500).json({ error: 'Could not delete the service' });
    } finally {
        conn.release();
    }
});

module.exports = router;
