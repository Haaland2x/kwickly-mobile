// Repeatable migration: bookings.price snapshot + simulated payments table.
// Usage: node scripts/migrate-payments.js   (safe to re-run; preserves all rows)
//
// Backfill limitation (historical data): pre-existing bookings did not record a
// price. They are backfilled with the service's CURRENT price at migration time,
// which may differ from the price that was shown when the booking was originally
// made — the original value was never stored, so it cannot be recovered.
require('dotenv').config();
const pool = require('../database/connection');

function log(msg) { console.log('[migrate] ' + msg); }

async function columnExists(table, column) {
    const [rows] = await pool.query(
        'SELECT COUNT(*) AS n FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?',
        [table, column]
    );
    return Number(rows[0].n) > 0;
}

async function main() {
    // 1. Snapshot counts before touching anything (proves data preservation).
    const before = (await pool.query(
        'SELECT (SELECT COUNT(*) FROM users) u, (SELECT COUNT(*) FROM services) s, (SELECT COUNT(*) FROM bookings) b'
    ))[0][0];
    log('before: users=' + before.u + ' services=' + before.s + ' bookings=' + before.b);

    // 2. payments table (idempotent).
    await pool.query(
        'CREATE TABLE IF NOT EXISTS payments (' +
        ' payment_id INT AUTO_INCREMENT PRIMARY KEY,' +
        ' booking_id INT NOT NULL UNIQUE,' +
        ' customer_id INT NOT NULL,' +
        ' amount DECIMAL(10,2) NOT NULL CHECK (amount >= 0),' +
        " status ENUM('succeeded') NOT NULL DEFAULT 'succeeded'," +
        ' created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,' +
        ' FOREIGN KEY (booking_id) REFERENCES bookings(booking_id),' +
        ' FOREIGN KEY (customer_id) REFERENCES users(user_id)' +
        ')'
    );
    log('payments table present (UNIQUE booking_id)');

    // 3. bookings.price column (idempotent: check information_schema first).
    if (!(await columnExists('bookings', 'price'))) {
        await pool.query('ALTER TABLE bookings ADD COLUMN price DECIMAL(10,2) NULL CHECK (price >= 0)');
        log('added bookings.price column');
    } else {
        log('bookings.price already exists');
    }

    // 4. Backfill only rows that still have no price (repeatable, never overwrites).
    const [backfill] = await pool.query(
        'UPDATE bookings b JOIN services s ON s.service_id = b.service_id SET b.price = s.price WHERE b.price IS NULL'
    );
    log('backfilled ' + backfill.affectedRows +
        ' booking(s) with the service current price (historical limitation: original price unknown)');

    // 5. Tighten to NOT NULL once every row has a price.
    const [nulls] = await pool.query('SELECT COUNT(*) AS n FROM bookings WHERE price IS NULL');
    if (Number(nulls[0].n) === 0) {
        const [cols] = await pool.query(
            "SELECT IS_NULLABLE FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'bookings' AND COLUMN_NAME = 'price'"
        );
        if (cols[0] && cols[0].IS_NULLABLE === 'YES') {
            await pool.query('ALTER TABLE bookings MODIFY price DECIMAL(10,2) NOT NULL');
            log('bookings.price tightened to NOT NULL');
        } else {
            log('bookings.price already NOT NULL');
        }
    } else {
        log('WARNING: ' + nulls[0].n + ' booking(s) still lack a price; NOT NULL not applied');
    }

    // 6. Snapshot counts after (must match step 1).
    const after = (await pool.query(
        'SELECT (SELECT COUNT(*) FROM users) u, (SELECT COUNT(*) FROM services) s, (SELECT COUNT(*) FROM bookings) b'
    ))[0][0];
    const same = after.u === before.u && after.s === before.s && after.b === before.b;
    log('after:  users=' + after.u + ' services=' + after.s + ' bookings=' + after.b +
        ' -> ' + (same ? 'PRESERVED' : 'CHANGED (INVESTIGATE!)'));
    const [payCount] = await pool.query('SELECT COUNT(*) AS n FROM payments');
    log('payments rows: ' + payCount[0].n + ' (none created by migration)');
    if (!same) process.exitCode = 1;
}

main()
    .then(() => pool.end())
    .catch(err => { console.error('[migrate] FAILED: ' + err.message); process.exit(1); });
