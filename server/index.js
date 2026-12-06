import path from 'node:path';
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createApp } from './app.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const dataDir = path.join(root, 'data');
mkdirSync(dataDir, { recursive: true });

const PORT = Number(process.env.PORT || 3000);
const { server, db, hashPassword } = createApp({ dbFile: process.env.DB_FILE || path.join(dataDir, 'casedelivered.db') });

// Demo accounts for local testing (dev only, first run only). Credentials are listed in README.md.
if (process.env.NODE_ENV !== 'production' && process.env.SEED_DEMO !== '0') {
  const count = db.prepare('SELECT COUNT(*) n FROM users').get().n;
  if (count === 0) {
    const add = db.prepare(`INSERT INTO users (email, name, pass_hash, verified, default_zone, default_building, pay_handle, courier_vehicle)
      VALUES (?, ?, ?, 1, ?, ?, ?, ?)`);
    const pw = hashPassword('demo-pass-1');
    const alex = add.run('alex.demo@case.edu', 'Alex Rivera', pw, 'nrv', 'Clarke Tower', '@alex-demo', 'walk').lastInsertRowid;
    add.run('sam.demo@case.edu', 'Sam Chen', pw, 'srv', 'Fribley area', '@sam-demo', 'bike');
    db.prepare(`INSERT INTO orders (requester_id, source, venue_id, mo_order_number, mo_pickup, pickup_code, items,
        dropoff_zone, dropoff_building, dropoff_notes, fee_cents, handoff_pin)
      VALUES (?, 'mobile_order', 'den', '137685163', 'locker', 'Locker 12', 'Chicken tenders basket, lemonade',
        'nrv', 'Clarke Tower', 'Meet me in the lobby, I will come down', 300, '4821')`).run(alex);
    console.log('[seed] demo accounts created (see README.md)');
  }
}

server.listen(PORT, () => console.log(`CaseDelivered running at http://localhost:${PORT}`));
