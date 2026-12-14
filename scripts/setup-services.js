// Idempotent test catalogue for mobile / API testing.
// Usage: npm run setup:services
//
// Creates 3 realistic services for each of the 12 supported categories
// (36 total) in kwickly_mobile_db ONLY (refuses to run against any other
// schema), owned by approved (active) providers. Safe to re-run:
//   - existing fixture rows (matched by provider + title) are never deleted
//     or duplicated; only their category is corrected if it drifted from the
//     supported list (fixture data created by earlier runs of this script);
//   - no other rows are read or written.
// Provider names and descriptions are fictional demo content: no service is
// advertised as background-checked, licensed, insured or verified.
require('dotenv').config();
const bcrypt = require('bcryptjs');
const pool = require('../database/connection');

// Fictional test providers, active from the start (no admin approval needed).
// All test accounts share the local test password below (see README);
// fictional data only, never real credentials.
const PROVIDERS = [
    { name: 'Ava Bennett', email: 'ava.bennett@kwickly.test', password: 'Apple01*' },
    { name: 'Liam Foster', email: 'liam.foster@kwickly.test', password: 'Apple01*' },
];

// The 12 supported categories, in display order.
const CATEGORIES = [
    'Pet Care', 'Childcare', 'Tutoring', 'Repairs & Handyman', 'Cleaning',
    'Tech Support', 'Moving & Delivery', 'Outdoor Services', 'Beauty & Wellness',
    'Personal Assistance', 'Plumbing', 'Electrical',
];

// title, description, category, price, location, provider email.
const SERVICES = [
    // --- Pet Care ---
    {
        title: 'Dog Walking',
        description: 'Thirty-minute neighbourhood walk for one dog, with a water break and a short play session at the end. Route shared with you afterwards.',
        category: 'Pet Care', price: '20.00', location: 'Riverside', provider: 'demo.provider@kwickly.test',
    },
    {
        title: 'Dog Sitting',
        description: 'In-home day sitting for one or two dogs: feeding, playtime and a midday walk. Drop-in updates with photos during the day.',
        category: 'Pet Care', price: '45.00', location: 'Northgate', provider: 'ava.bennett@kwickly.test',
    },
    {
        title: 'Cat Visits',
        description: 'Two short visits a day for cats: feeding, litter refresh and gentle play. Suitable for shy cats that prefer a quiet home.',
        category: 'Pet Care', price: '15.00', location: 'Central District', provider: 'liam.foster@kwickly.test',
    },

    // --- Childcare ---
    {
        title: 'Evening Babysitting',
        description: 'Childcare at your home from early evening until you return, including dinner, bath time and bedtime routine. Ages 1 to 10.',
        category: 'Childcare', price: '40.00', location: 'Riverside', provider: 'ava.bennett@kwickly.test',
    },
    {
        title: 'After-School Pick-Up and Care',
        description: 'School pick-up, snack and supervised homework time until 6pm on weekdays. Pick-up address confirmed before the first session.',
        category: 'Childcare', price: '30.00', location: 'Central District', provider: 'demo.provider@kwickly.test',
    },
    {
        title: 'Weekend Childcare',
        description: 'Daytime childcare on Saturdays and Sundays so you can work or run errands. Indoor and outdoor play, meals provided by you.',
        category: 'Childcare', price: '45.00', location: 'Northgate', provider: 'liam.foster@kwickly.test',
    },

    // --- Tutoring ---
    {
        title: 'Maths Tutoring (ages 11-16)',
        description: 'One-hour weekly maths sessions covering classwork, exam practice and tricky topics. Worked examples sent after each lesson.',
        category: 'Tutoring', price: '35.00', location: 'Central District', provider: 'demo.provider@kwickly.test',
    },
    {
        title: 'English Reading Help',
        description: 'Reading and comprehension practice for primary-age learners, using books the child already enjoys. Short progress notes to parents.',
        category: 'Tutoring', price: '30.00', location: 'Riverside', provider: 'liam.foster@kwickly.test',
    },
    {
        title: 'Science Homework Support',
        description: 'Guided help with science homework and revision: biology, chemistry and physics up to GCSE level. Bring your current assignments.',
        category: 'Tutoring', price: '35.00', location: 'Northgate', provider: 'ava.bennett@kwickly.test',
    },

    // --- Repairs & Handyman ---
    {
        title: 'Furniture Repair',
        description: 'Repair of loose joints, wobbly chairs, drawer runners and small chips in wooden furniture. Materials quoted before work starts.',
        category: 'Repairs & Handyman', price: '55.00', location: 'Northgate', provider: 'demo.provider@kwickly.test',
    },
    {
        title: 'Flat-Pack Furniture Assembly',
        description: 'Assembly of wardrobes, desks, shelving and beds from flat-pack, including packaging removal. One standard item per booking.',
        category: 'Repairs & Handyman', price: '40.00', location: 'Riverside', provider: 'ava.bennett@kwickly.test',
    },
    {
        title: 'Shelf and Curtain Rail Fitting',
        description: 'Wall fitting for shelves, curtain rails and coat hooks, using appropriate fixings for the wall type you have.',
        category: 'Repairs & Handyman', price: '45.00', location: 'Central District', provider: 'liam.foster@kwickly.test',
    },

    // --- Cleaning (2 existing + 1) ---
    {
        title: 'Deep Clean Home',
        description: 'Full deep clean of kitchens, bathrooms and living areas, including inside cupboards and behind appliances. Eco-friendly products used on request.',
        category: 'Cleaning', price: '45.00', location: 'Riverside', provider: 'demo.provider@kwickly.test',
    },
    {
        title: 'Weekly Office Tidy',
        description: 'Weekly evening tidy-up for small offices: desks, kitchenette, bins and common areas, finished with a quick vacuum.',
        category: 'Cleaning', price: '35.00', location: 'Central District', provider: 'ava.bennett@kwickly.test',
    },
    {
        title: 'Ironing and Laundry Service',
        description: 'Collection, ironing and folding of a standard laundry basket within 48 hours. Delivered back on hangers where needed.',
        category: 'Cleaning', price: '28.00', location: 'Northgate', provider: 'liam.foster@kwickly.test',
    },

    // --- Tech Support ---
    {
        title: 'Computer Repair',
        description: 'Diagnosis and repair of desktop and laptop faults: startup problems, storage cleanups and component replacement. Quote given before parts.',
        category: 'Tech Support', price: '50.00', location: 'Central District', provider: 'demo.provider@kwickly.test',
    },
    {
        title: 'Laptop Setup and Tune-Up',
        description: 'New laptop setup, updates, backups and a speed check, plus a short handover so you know where everything lives.',
        category: 'Tech Support', price: '40.00', location: 'Riverside', provider: 'ava.bennett@kwickly.test',
    },
    {
        title: 'Home Wi-Fi Troubleshooting',
        description: 'Find and fix dead spots and dropouts: router placement, channel choice and mesh setup where needed.',
        category: 'Tech Support', price: '35.00', location: 'Northgate', provider: 'liam.foster@kwickly.test',
    },

    // --- Moving & Delivery ---
    {
        title: 'Two-Person Moving Help',
        description: 'Two people for up to three hours to lift, carry and load boxes and furniture. You arrange the transport; we bring straps and covers.',
        category: 'Moving & Delivery', price: '70.00', location: 'Riverside', provider: 'demo.provider@kwickly.test',
    },
    {
        title: 'Furniture Delivery',
        description: 'Local delivery of a sofa, bed or wardrobe from shop to home, with two-person carry-up included for flats without a lift.',
        category: 'Moving & Delivery', price: '45.00', location: 'Central District', provider: 'ava.bennett@kwickly.test',
    },
    {
        title: 'Small Item Delivery',
        description: 'Same-day delivery of parcels, groceries or small appliances within the city. Proof of delivery photo sent on arrival.',
        category: 'Moving & Delivery', price: '25.00', location: 'Northgate', provider: 'liam.foster@kwickly.test',
    },

    // --- Outdoor Services ---
    {
        title: 'Lawn Mowing',
        description: 'Mow, edge and clear a small to medium lawn, with clippings bagged and taken away unless you want them for compost.',
        category: 'Outdoor Services', price: '30.00', location: 'Northgate', provider: 'demo.provider@kwickly.test',
    },
    {
        title: 'Garden Tidy-Up',
        description: 'Weeding, pruning and clearing of an overgrown bed or border, with a before-and-after photo of the finished space.',
        category: 'Outdoor Services', price: '55.00', location: 'Riverside', provider: 'ava.bennett@kwickly.test',
    },
    {
        title: 'Hedge Trimming',
        description: 'Trimming and shaping of hedges up to two metres, with all green waste removed from the site.',
        category: 'Outdoor Services', price: '40.00', location: 'Central District', provider: 'liam.foster@kwickly.test',
    },

    // --- Beauty & Wellness (2 existing + 1) ---
    {
        title: 'Classic Manicure',
        description: 'File, cuticle care, hand massage and polish of your choice. Hygiene-first setup with single-use files.',
        category: 'Beauty & Wellness', price: '30.00', location: 'Riverside', provider: 'demo.provider@kwickly.test',
    },
    {
        title: 'Express Blow-Dry',
        description: 'Wash and blow-dry with light styling, ready in about thirty minutes. Suitable for shoulder-length hair.',
        category: 'Beauty & Wellness', price: '25.00', location: 'Central District', provider: 'liam.foster@kwickly.test',
    },
    {
        title: 'Back and Shoulder Massage',
        description: 'Relaxing thirty-minute massage for tired shoulders and upper back. Tell your provider about any injuries before the session; not a medical treatment.',
        category: 'Beauty & Wellness', price: '45.00', location: 'Northgate', provider: 'ava.bennett@kwickly.test',
    },

    // --- Personal Assistance ---
    {
        title: 'Grocery Shopping and Errands',
        description: 'Weekly shop or a list of small errands collected and dropped at your door, with receipts kept and totals reported back.',
        category: 'Personal Assistance', price: '25.00', location: 'Riverside', provider: 'demo.provider@kwickly.test',
    },
    {
        title: 'Inbox and Admin Help',
        description: 'Two hours of inbox triage, form filling and appointment booking, working from your notes and priorities.',
        category: 'Personal Assistance', price: '35.00', location: 'Central District', provider: 'ava.bennett@kwickly.test',
    },
    {
        title: 'Wardrobe and Home Organisation',
        description: 'Sort, fold and reorganise a wardrobe or storage room, with a simple labelling system you can keep up yourself.',
        category: 'Personal Assistance', price: '40.00', location: 'Northgate', provider: 'liam.foster@kwickly.test',
    },

    // --- Plumbing (2 existing + 1) ---
    {
        title: 'Leaking Tap Repair',
        description: 'Diagnosis and replacement of washer, cartridge or seal on a dripping tap. Parts quoted separately before any work starts.',
        category: 'Plumbing', price: '60.00', location: 'Riverside', provider: 'demo.provider@kwickly.test',
    },
    {
        title: 'Drain Unclogging',
        description: 'Clearing a blocked sink, shower or toilet drain using a drain snake and manual inspection. Includes a flow test afterwards.',
        category: 'Plumbing', price: '75.00', location: 'Northgate', provider: 'ava.bennett@kwickly.test',
    },
    {
        title: 'Toilet Flush Repair',
        description: 'Fixing a running or loose toilet flush: cable, seal or handle replacement, with a leak check before leaving.',
        category: 'Plumbing', price: '65.00', location: 'Central District', provider: 'liam.foster@kwickly.test',
    },

    // --- Electrical (2 existing + 1) ---
    {
        title: 'Light Fixture Installation',
        description: 'Safe replacement or installation of one ceiling light, pendant or wall sconce. Existing wiring assumed sound; faults reported before work.',
        category: 'Electrical', price: '80.00', location: 'Central District', provider: 'demo.provider@kwickly.test',
    },
    {
        title: 'Socket and Switch Check',
        description: 'Visual and functional check of up to ten sockets and switches, with replacement of any faceplates found damaged or loose.',
        category: 'Electrical', price: '55.00', location: 'Northgate', provider: 'liam.foster@kwickly.test',
    },
    {
        title: 'Ceiling Fan Installation',
        description: 'Installation of one ceiling fan where an existing ceiling point allows it, including secure mounting and a speed test.',
        category: 'Electrical', price: '85.00', location: 'Riverside', provider: 'liam.foster@kwickly.test',
    },
];

function fail(message) {
    console.error(message);
    process.exit(1);
}

async function ensureProvider(spec) {
    const [existing] = await pool.execute(
        'SELECT user_id, status FROM users WHERE email = ?', [spec.email]
    );
    if (existing.length) return existing[0].user_id;
    const hash = await bcrypt.hash(spec.password, 10);
    const [result] = await pool.execute(
        'INSERT INTO users (name, email, password_hash, role, status) VALUES (?, ?, ?, \'provider\', \'active\')',
        [spec.name, spec.email, hash]
    );
    return result.insertId;
}

async function main() {
    // Safety: never touch the original Kwickly schema.
    const [meta] = await pool.query('SELECT DATABASE() AS db');
    if (meta[0].db !== 'kwickly_mobile_db') {
        fail('Refusing to run: expected kwickly_mobile_db, got ' + meta[0].db);
    }

    const providerIds = {};
    for (const spec of PROVIDERS) {
        providerIds[spec.email] = await ensureProvider(spec);
    }
    // The original demo provider from setup:demo.
    const [demo] = await pool.execute(
        'SELECT user_id FROM users WHERE email = ?', ['demo.provider@kwickly.test']
    );
    if (!demo.length) fail('Demo provider missing; run "npm run setup:demo" first.');
    providerIds['demo.provider@kwickly.test'] = demo[0].user_id;

    let created = 0;
    let updated = 0;
    let unchanged = 0;
    let conflicts = 0;
    for (const service of SERVICES) {
        const providerId = providerIds[service.provider];
        const [rows] = await pool.execute(
            'SELECT service_id, category FROM services WHERE provider_id = ? AND title = ?',
            [providerId, service.title]
        );
        if (!rows.length) {
            // Guard: never create a second row for a fixture title, even if a
            // previous run attached it to a different provider.
            const [sameTitle] = await pool.execute(
                'SELECT service_id FROM services WHERE title = ?', [service.title]
            );
            if (sameTitle.length) {
                conflicts += 1;
                console.warn('  ! "' + service.title + '" already exists under another provider; skipped.');
                continue;
            }
            await pool.execute(
                'INSERT INTO services (provider_id, title, description, category, price, location) VALUES (?, ?, ?, ?, ?, ?)',
                [providerId, service.title, service.description, service.category,
                    service.price, service.location]
            );
            created += 1;
            continue;
        }
        // Fixture row already exists: only correct its category if it is not
        // one of the supported categories (e.g. the earlier "Beauty" label).
        if (CATEGORIES.includes(rows[0].category)) {
            unchanged += 1;
            continue;
        }
        await pool.execute('UPDATE services SET category = ? WHERE service_id = ?', [
            service.category, rows[0].service_id,
        ]);
        updated += 1;
    }

    const [count] = await pool.execute('SELECT COUNT(*) AS n FROM services');
    const [cats] = await pool.execute(
        'SELECT DISTINCT category FROM services ORDER BY category'
    );
    console.log('Test catalogue ready: ' + created + ' created, ' + updated +
        ' category-corrected, ' + unchanged + ' already present, ' + conflicts +
        ' title conflicts skipped (' + count[0].n + ' services total).');
    console.log('Categories in DB (' + cats.length + '): ' +
        cats.map(row => row.category).join(', '));
    process.exit(0);
}

main().catch((err) => fail(err.message));
