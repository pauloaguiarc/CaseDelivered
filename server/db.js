import { DatabaseSync } from 'node:sqlite';

const SCHEMA = `
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS users (
  id               INTEGER PRIMARY KEY,
  email            TEXT NOT NULL UNIQUE,
  name             TEXT NOT NULL,
  pass_hash        TEXT NOT NULL,
  verified         INTEGER NOT NULL DEFAULT 0,
  phone            TEXT NOT NULL DEFAULT '',
  pay_handle       TEXT NOT NULL DEFAULT '',   -- e.g. Venmo/Zelle handle, shown to the other party after delivery
  default_zone     TEXT NOT NULL DEFAULT '',
  default_building TEXT NOT NULL DEFAULT '',
  courier_vehicle  TEXT NOT NULL DEFAULT 'walk',
  courier_bio      TEXT NOT NULL DEFAULT '',
  on_duty          INTEGER NOT NULL DEFAULT 0,
  duty_zone        TEXT NOT NULL DEFAULT '',
  created_at       TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS verify_codes (
  email      TEXT PRIMARY KEY,
  code       TEXT NOT NULL,
  attempts   INTEGER NOT NULL DEFAULT 0,
  expires_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  token      TEXT PRIMARY KEY,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS orders (
  id               INTEGER PRIMARY KEY,
  requester_id     INTEGER NOT NULL REFERENCES users(id),
  courier_id       INTEGER REFERENCES users(id),
  status           TEXT NOT NULL DEFAULT 'open',  -- open | accepted | picked_up | arrived | delivered | cancelled | no_show
  source           TEXT NOT NULL,                 -- mobile_order | courier_buys
  venue_id         TEXT NOT NULL,
  venue_other      TEXT NOT NULL DEFAULT '',
  mo_order_number  TEXT NOT NULL DEFAULT '',
  mo_pickup        TEXT NOT NULL DEFAULT '',      -- locker | counter
  mo_ready         INTEGER NOT NULL DEFAULT 0,
  pickup_code      TEXT NOT NULL DEFAULT '',      -- locker code / name on order; courier sees it after accepting
  receipt_image    TEXT,                          -- data URL of the receipt QR screenshot
  items            TEXT NOT NULL DEFAULT '',
  est_cost_cents   INTEGER NOT NULL DEFAULT 0,
  dropoff_zone     TEXT NOT NULL,
  dropoff_building TEXT NOT NULL,
  dropoff_notes    TEXT NOT NULL DEFAULT '',
  deliver_by       TEXT NOT NULL DEFAULT '',
  fee_cents        INTEGER NOT NULL,
  handoff_pin      TEXT NOT NULL,
  pin_attempts     INTEGER NOT NULL DEFAULT 0,
  cancel_reason    TEXT NOT NULL DEFAULT '',
  created_at       TEXT NOT NULL DEFAULT (datetime('now')),
  accepted_at      TEXT,
  picked_at        TEXT,
  arrived_at       TEXT,
  delivered_at     TEXT,
  cancelled_at     TEXT
);
CREATE INDEX IF NOT EXISTS orders_status ON orders(status);
CREATE INDEX IF NOT EXISTS orders_requester ON orders(requester_id);
CREATE INDEX IF NOT EXISTS orders_courier ON orders(courier_id);

CREATE TABLE IF NOT EXISTS messages (
  id         INTEGER PRIMARY KEY,
  order_id   INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  user_id    INTEGER NOT NULL REFERENCES users(id),
  body       TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS ratings (
  order_id   INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  rater_id   INTEGER NOT NULL REFERENCES users(id),
  ratee_id   INTEGER NOT NULL REFERENCES users(id),
  stars      INTEGER NOT NULL CHECK (stars BETWEEN 1 AND 5),
  comment    TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (order_id, rater_id)
);

CREATE TABLE IF NOT EXISTS reports (
  id          INTEGER PRIMARY KEY,
  order_id    INTEGER REFERENCES orders(id),
  reporter_id INTEGER NOT NULL REFERENCES users(id),
  body        TEXT NOT NULL,
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Reputation ledger: one row per reward or penalty (see reputation.js).
CREATE TABLE IF NOT EXISTS rep_events (
  id         INTEGER PRIMARY KEY,
  user_id    INTEGER NOT NULL REFERENCES users(id),
  order_id   INTEGER REFERENCES orders(id),
  kind       TEXT NOT NULL,
  points     INTEGER NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (user_id, order_id, kind)
);
CREATE INDEX IF NOT EXISTS rep_user ON rep_events(user_id, created_at);

-- Courier GPS trail, recorded only while the courier has an active job. Purged after 7 days.
CREATE TABLE IF NOT EXISTS courier_pings (
  id         INTEGER PRIMARY KEY,
  courier_id INTEGER NOT NULL REFERENCES users(id),
  lat        REAL NOT NULL,
  lng        REAL NOT NULL,
  accuracy   REAL NOT NULL DEFAULT 0,
  at         INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS pings_courier ON courier_pings(courier_id, at);
`;

// Columns added after the first release, added to older databases on open.
const MIGRATIONS = [
  ['messages', 'system', 'INTEGER NOT NULL DEFAULT 0'],
  ['orders', 'mo_ready_at', 'INTEGER'],          // ms epoch when the food was marked ready
  ['orders', 'pickup_dist_m', 'INTEGER'],        // courier GPS distance from the venue at pickup
  ['orders', 'arrive_dist_m', 'INTEGER'],        // courier GPS distance from the drop-off at arrival
  ['orders', 'no_show_at', 'TEXT'],
];

export function openDb(file = ':memory:') {
  const db = new DatabaseSync(file);
  if (file !== ':memory:') db.exec('PRAGMA journal_mode = WAL;');
  db.exec(SCHEMA);
  const has = (table, col) => db.prepare(`PRAGMA table_info(${table})`).all().some((c) => c.name === col);
  for (const [table, col, type] of MIGRATIONS) if (!has(table, col)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${type}`);
  return db;
}

/** Run fn inside a transaction; rolls back on throw. */
export function tx(db, fn) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const out = fn();
    db.exec('COMMIT');
    return out;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}
