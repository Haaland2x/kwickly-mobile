require('dotenv').config();
const express = require('express');

if (!process.env.JWT_SECRET) {
    console.error('JWT_SECRET is not set in the environment');
    process.exit(1);
}

const app = express();

app.use(express.json());

app.get('/health', (req, res) => res.json({
    status: 'ok',
    uptime: process.uptime(),
    timestamp: new Date().toISOString()
}));

// Bearer JWT auth: invalid tokens are rejected outright here; valid ones set
// req.user for the role/ownership guards in the routers below.
app.use('/api', require('./middleware/auth').bearerAuth);

// MySQL-backed services API (public browse + provider CRUD).
app.use('/api/services', require('./routes/services'));
app.use('/api/auth', require('./routes/auth'));
app.use('/api/admin', require('./routes/admin'));
app.use('/api/bookings', require('./routes/bookings'));
app.use('/api/payments', require('./routes/payments'));
app.use('/api', (req, res) => res.status(501).json({ error: 'API not implemented yet' }));

app.listen(process.env.PORT || 4000, () =>
    console.log('Kwickly running on port ' + (process.env.PORT || 4000)));
