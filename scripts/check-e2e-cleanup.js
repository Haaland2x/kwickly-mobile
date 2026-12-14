// One-off Phase 14 check: confirm the e2e run left no temp rows behind.
require('dotenv').config({ path: require('path').resolve(__dirname, '..', '.env') });
const pool = require('../database/connection');
(async () => {
  const n = async (sql) => { const [r] = await pool.query(sql); return Number(Object.values(r[0])[0]); };
  console.log('tmp14 users:', await n("SELECT COUNT(*) AS n FROM users WHERE email LIKE 'tmp14.%'"));
  console.log('E2E services:', await n("SELECT COUNT(*) AS n FROM services WHERE title LIKE 'E2E %'"));
  console.log('E2E bookings:', await n(
    "SELECT COUNT(*) AS n FROM bookings b JOIN services s ON s.service_id = b.service_id WHERE s.title LIKE 'E2E %'"
  ));
  console.log('E2E payments:', await n(
    "SELECT COUNT(*) AS n FROM payments p JOIN bookings b ON b.booking_id = p.booking_id " +
    "JOIN services s ON s.service_id = b.service_id WHERE s.title LIKE 'E2E %'"
  ));
  await pool.end();
})();
