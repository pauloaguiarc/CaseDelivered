import http from 'node:http';
import crypto from 'node:crypto';
import path from 'node:path';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { openDb } from './db.js';
import { VENUES, ZONES, CAMPUS_BOUNDS, venueById, zoneById, walkMinutes, suggestFeeCents, metres } from './campus.js';
import { award, revoke, summary, RULES, LEVELS, RESTRICT_STRIKES } from './reputation.js';

const PUBLIC_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');
const SESSION_COOKIE = 'cd_session';
const SESSION_DAYS = 30;
const MAX_BODY = 2 * 1024 * 1024;
const MAX_IMAGE_CHARS = 1_500_000;
const MAX_ACTIVE_JOBS = 3;           // a courier may batch up to 3 deliveries
const ACTIVE = ['accepted', 'picked_up', 'arrived'];
const MIN = 60 * 1000;
const NEAR_M = 400;                  // GPS + approximate campus points: generous radius for "near"
const LOCATION_FRESH_MS = 2 * MIN;   // a pickup/arrival needs a GPS fix this recent
const PING_MIN_GAP_MS = 4000;        // ignore pings closer together than this
const PING_KEEP_DAYS = 7;
const tsMs = (sqlTs) => (sqlTs ? Date.parse(sqlTs.replace(' ', 'T') + 'Z') : null);

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
const fail = (status, message) => { throw new HttpError(status, message); };

// ---------- small helpers ----------
const now = () => Date.now();
const sqlNow = () => new Date().toISOString().replace('T', ' ').slice(0, 19);

function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(password, salt, 64);
  return `${salt.toString('hex')}:${hash.toString('hex')}`;
}
function checkPassword(password, stored) {
  const [saltHex, hashHex] = String(stored).split(':');
  if (!saltHex || !hashHex) return false;
  const hash = crypto.scryptSync(password, Buffer.from(saltHex, 'hex'), 64);
  const expected = Buffer.from(hashHex, 'hex');
  return expected.length === hash.length && crypto.timingSafeEqual(expected, hash);
}
const randomDigits = (n) => Array.from({ length: n }, () => crypto.randomInt(10)).join('');

function str(v, { max = 200, required = false, name = 'field' } = {}) {
  const s = typeof v === 'string' ? v.trim() : v == null ? '' : String(v).trim();
  if (required && !s) fail(400, `${name} is required`);
  if (s.length > max) fail(400, `${name} is too long (max ${max} characters)`);
  return s;
}
function cents(v, { min = 0, max = 100000, name = 'amount' } = {}) {
  const n = Math.round(Number(v));
  if (!Number.isFinite(n) || n < min || n > max) fail(400, `${name} must be between ${min / 100} and ${max / 100} dollars`);
  return n;
}

function parseCookies(header = '') {
  const out = {};
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.png': 'image/png',
};

// ---------- the app ----------
export function createApp({
  dbFile = ':memory:',
  production = process.env.NODE_ENV === 'production',
  allowedDomains = (process.env.ALLOWED_EMAIL_DOMAINS || 'case.edu').split(',').map((d) => d.trim().toLowerCase()).filter(Boolean),
  secureCookies = production,
  // No email provider is connected yet, so the sign-up code is shown on screen. Set HIDE_SIGNUP_CODES=1
  // only once real emails are sent; until then hiding it makes sign-up impossible.
  showSignupCodes = process.env.HIDE_SIGNUP_CODES !== '1',
  // Google Maps (browser key, restrict it to your site's address in Google Cloud). Without one the app
  // draws its own schematic campus map.
  mapsKey = process.env.GOOGLE_MAPS_API_KEY || '',
  mapId = process.env.GOOGLE_MAPS_MAP_ID || 'DEMO_MAP_ID',
  log = console.log,
  requireLocation = process.env.REQUIRE_COURIER_LOCATION !== '0', // couriers must share GPS while on a job
  noShowMinutes = Number(process.env.NO_SHOW_MINUTES || 10),       // wait at drop-off before reporting a no-show
  staleAcceptMinutes = Number(process.env.STALE_ACCEPT_MINUTES || 45), // accepted but not picked up → auto-release
  releaseGraceMinutes = 3,
} = {}) {
  const db = openDb(dbFile);
  const q = (sql) => db.prepare(sql);

  // ----- realtime (Server-Sent Events) -----
  const streams = new Map(); // userId -> Set<res>
  function push(userId, type, data = {}) {
    const set = streams.get(userId);
    if (!set) return;
    const frame = `event: ${type}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const res of set) res.write(frame);
  }
  function pushBoard() {
    for (const { id } of q('SELECT id FROM users WHERE on_duty = 1').all()) push(id, 'board');
  }
  function pushOrder(order) {
    push(order.requester_id, 'order', { id: order.id });
    if (order.courier_id) push(order.courier_id, 'order', { id: order.id });
  }
  // Every minute: hand back jobs accepted but never picked up, and forget old GPS points.
  function sweep() {
    const cutoff = new Date(now() - staleAcceptMinutes * MIN).toISOString().replace('T', ' ').slice(0, 19);
    for (const o of q("SELECT * FROM orders WHERE status = 'accepted' AND accepted_at < ?").all(cutoff)) {
      q("UPDATE orders SET courier_id = NULL, status = 'open', accepted_at = NULL WHERE id = ?").run(o.id);
      award(db, o.courier_id, o.id, 'abandoned');
      systemMessage(o.id, o.courier_id, `The courier didn't pick this up within ${staleAcceptMinutes} minutes, so it's open again.`);
      push(o.courier_id, 'order', { id: o.id });
      push(o.requester_id, 'order', { id: o.id });
      pushBoard();
    }
    q('DELETE FROM courier_pings WHERE at < ?').run(now() - PING_KEEP_DAYS * 864e5);
  }
  const sweeper = setInterval(sweep, MIN);
  sweeper.unref();

  const heartbeat = setInterval(() => {
    for (const set of streams.values()) for (const res of set) res.write(': ping\n\n');
  }, 25000);
  heartbeat.unref();

  // ----- rate limiting for login / code entry -----
  const attempts = new Map(); // key -> { n, until }
  function limited(key, max = 10, windowMs = 15 * 60 * 1000) {
    const a = attempts.get(key);
    if (a && a.until > now() && a.n >= max) fail(429, 'Too many attempts. Try again in a few minutes.');
  }
  function bump(key, windowMs = 15 * 60 * 1000) {
    const a = attempts.get(key);
    if (!a || a.until < now()) attempts.set(key, { n: 1, until: now() + windowMs });
    else a.n += 1;
  }

  // ----- sessions -----
  function startSession(res, userId) {
    const token = crypto.randomBytes(32).toString('hex');
    q('INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, ?)').run(token, userId, now() + SESSION_DAYS * 864e5);
    res.setHeader('Set-Cookie', `${SESSION_COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_DAYS * 86400}${secureCookies ? '; Secure' : ''}`);
  }
  function currentUser(req) {
    const token = parseCookies(req.headers.cookie)[SESSION_COOKIE];
    if (!token) return null;
    const row = q('SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token = ? AND s.expires_at > ?').get(token, now());
    return row || null;
  }

  // ----- views -----
  function ratingOf(userId) {
    const r = q('SELECT AVG(stars) avg, COUNT(*) n FROM ratings WHERE ratee_id = ?').get(userId);
    return { avg: r.n ? Math.round(r.avg * 10) / 10 : null, count: r.n };
  }
  function publicUser(id, { full = false } = {}) {
    const u = q('SELECT * FROM users WHERE id = ?').get(id);
    if (!u) return null;
    const delivered = q("SELECT COUNT(*) n FROM orders WHERE courier_id = ? AND status = 'delivered'").get(id).n;
    const rep = summary(db, id);
    const out = {
      id: u.id,
      name: full ? u.name : u.name.split(/\s+/)[0],
      rating: ratingOf(id),
      deliveries: delivered,
      vehicle: u.courier_vehicle,
      level: rep.level,
      points: rep.points,
      standing: rep.standing,
      courierReliability: rep.courierReliability,
      requesterReliability: rep.requesterReliability,
    };
    if (full) { out.phone = u.phone; out.payHandle = u.pay_handle; }
    return out;
  }
  function me(u) {
    const earned = q("SELECT COALESCE(SUM(fee_cents),0) s FROM orders WHERE courier_id = ? AND status = 'delivered'").get(u.id).s;
    return {
      id: u.id, email: u.email, name: u.name, phone: u.phone, payHandle: u.pay_handle,
      defaultZone: u.default_zone, defaultBuilding: u.default_building,
      courierVehicle: u.courier_vehicle, courierBio: u.courier_bio,
      onDuty: !!u.on_duty, dutyZone: u.duty_zone,
      rating: ratingOf(u.id),
      reputation: summary(db, u.id, { history: true }),
      stats: {
        delivered: q("SELECT COUNT(*) n FROM orders WHERE courier_id = ? AND status = 'delivered'").get(u.id).n,
        received: q("SELECT COUNT(*) n FROM orders WHERE requester_id = ? AND status = 'delivered'").get(u.id).n,
        earnedCents: earned,
      },
    };
  }

  function placeNames(o) {
    const venue = venueById(o.venue_id);
    const zone = zoneById(o.dropoff_zone);
    return {
      venueName: o.venue_id === 'other' ? o.venue_other : venue?.name || o.venue_id,
      zoneName: zone?.name || o.dropoff_zone,
      walkMin: walkMinutes(venue, zone),
    };
  }

  /** What `viewer` may see of an order. The pickup code, receipt and exact room stay hidden until a courier accepts. */
  function orderView(o, viewer, { withThread = false } = {}) {
    const isRequester = viewer.id === o.requester_id;
    const isCourier = viewer.id === o.courier_id;
    const party = isRequester || isCourier;
    const v = {
      id: o.id, status: o.status, source: o.source,
      venueId: o.venue_id, ...placeNames(o),
      moOrderNumber: o.source === 'mobile_order' ? (party ? o.mo_order_number : `…${o.mo_order_number.slice(-3)}`) : '',
      moPickup: o.mo_pickup, moReady: !!o.mo_ready, moReadyAt: o.mo_ready_at,
      lockerHoldMin: venueById(o.venue_id)?.lockerHoldMin || null,
      items: o.items, estCostCents: o.est_cost_cents,
      dropoffZone: o.dropoff_zone,
      deliverBy: o.deliver_by, feeCents: o.fee_cents,
      createdAt: o.created_at, acceptedAt: o.accepted_at, pickedAt: o.picked_at,
      arrivedAt: o.arrived_at, deliveredAt: o.delivered_at, cancelledAt: o.cancelled_at, cancelReason: o.cancel_reason,
      role: isRequester ? 'requester' : isCourier ? 'courier' : 'viewer',
      requester: publicUser(o.requester_id, { full: isCourier && o.status !== 'open' }),
      courier: o.courier_id ? publicUser(o.courier_id, { full: isRequester }) : null,
    };
    if (party) {
      v.dropoffBuilding = o.dropoff_building;
      v.dropoffNotes = o.dropoff_notes;
      v.pickupCode = o.pickup_code;
      v.hasReceipt = !!o.receipt_image;
    } else {
      v.dropoffBuilding = '';
      v.hasReceipt = !!o.receipt_image;
    }
    if (isRequester) v.handoffPin = o.handoff_pin;
    if (party) {
      v.pickupDistM = o.pickup_dist_m;
      v.arriveDistM = o.arrive_dist_m;
      // Live courier position: only to the two parties, only while the job is active.
      if (o.courier_id && ACTIVE.includes(o.status)) v.courierLocation = lastPing(o.courier_id, 10 * MIN);
      if (o.status === 'arrived') v.noShowAllowedAt = tsMs(o.arrived_at) + noShowMinutes * MIN;
    }
    if (withThread && party) {
      v.messages = q('SELECT m.id, m.body, m.system, m.created_at createdAt, m.user_id userId FROM messages m WHERE order_id = ? ORDER BY m.id').all(o.id);
      v.myRating = q('SELECT stars, comment FROM ratings WHERE order_id = ? AND rater_id = ?').get(o.id, viewer.id) || null;
    }
    return v;
  }

  function loadOrder(id) {
    const o = q('SELECT * FROM orders WHERE id = ?').get(Number(id));
    if (!o) fail(404, 'Order not found');
    return o;
  }
  function loadParty(id, user) {
    const o = loadOrder(id);
    if (o.requester_id !== user.id && o.courier_id !== user.id) fail(404, 'Order not found');
    return o;
  }
  function lastPing(courierId, maxAgeMs) {
    const p = q('SELECT lat, lng, accuracy, at FROM courier_pings WHERE courier_id = ? ORDER BY at DESC LIMIT 1').get(courierId);
    return p && now() - p.at <= maxAgeMs ? p : null;
  }
  /** Distance from the courier's fresh GPS fix to a place; fails if location is required and missing. */
  function checkNear(user, place, what) {
    const p = lastPing(user.id, LOCATION_FRESH_MS);
    if (!p) {
      if (requireLocation) fail(428, 'Turn on location sharing first: couriers share their location while delivering.');
      return null;
    }
    const d = place ? Math.round(metres(p, place)) : null;
    if (d != null && d > NEAR_M * 2.5 && requireLocation) fail(409, `Your location is about ${d} m from ${what}. Get closer and try again.`);
    return d;
  }
  function systemMessage(orderId, userId, body) {
    q('INSERT INTO messages (order_id, user_id, body, system) VALUES (?, ?, ?, 1)').run(orderId, userId, body);
  }

  // ----- routes -----
  const routes = [];
  const route = (method, pattern, handler, { auth = true } = {}) => {
    const keys = [];
    const re = new RegExp('^' + pattern.replace(/:(\w+)/g, (_, k) => { keys.push(k); return '([^/]+)'; }) + '$');
    routes.push({ method, re, keys, handler, auth });
  };

  // auth
  route('POST', '/api/auth/signup', ({ body }) => {
    const name = str(body.name, { required: true, max: 80, name: 'Name' });
    const email = str(body.email, { required: true, max: 120, name: 'Email' }).toLowerCase();
    const password = typeof body.password === 'string' ? body.password : '';
    const domain = email.split('@')[1] || '';
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) fail(400, 'Enter a valid email address');
    if (!allowedDomains.includes(domain)) fail(400, `Use your ${allowedDomains.map((d) => '@' + d).join(' or ')} email`);
    if (password.length < 8) fail(400, 'Password must be at least 8 characters');
    const existing = q('SELECT id, verified FROM users WHERE email = ?').get(email);
    if (existing?.verified) fail(409, 'An account with this email already exists. Log in instead.');
    if (existing) q('UPDATE users SET name = ?, pass_hash = ? WHERE id = ?').run(name, hashPassword(password), existing.id);
    else q('INSERT INTO users (email, name, pass_hash) VALUES (?, ?, ?)').run(email, name, hashPassword(password));
    const code = randomDigits(6);
    q('INSERT OR REPLACE INTO verify_codes (email, code, attempts, expires_at) VALUES (?, ?, 0, ?)').run(email, code, now() + 15 * 60 * 1000);
    // No mail is sent yet: the code goes back to the page (and the server log). Real verification needs an
    // email provider or, better, campus single sign-on.
    log(`[verify] code for ${email}: ${code}`);
    return { ok: true, email, ...(showSignupCodes ? { devCode: code } : {}) };
  }, { auth: false });

  route('POST', '/api/auth/verify', ({ body, res }) => {
    const email = str(body.email, { required: true, max: 120, name: 'Email' }).toLowerCase();
    const code = str(body.code, { required: true, max: 10, name: 'Code' });
    limited(`verify:${email}`, 8);
    const row = q('SELECT * FROM verify_codes WHERE email = ?').get(email);
    if (!row || row.expires_at < now() || row.attempts >= 5) fail(400, 'That code expired. Sign up again to get a new one.');
    if (row.code !== code) {
      q('UPDATE verify_codes SET attempts = attempts + 1 WHERE email = ?').run(email);
      bump(`verify:${email}`);
      fail(400, 'Wrong code');
    }
    q('DELETE FROM verify_codes WHERE email = ?').run(email);
    const user = q('SELECT * FROM users WHERE email = ?').get(email);
    q('UPDATE users SET verified = 1 WHERE id = ?').run(user.id);
    startSession(res, user.id);
    return { ok: true };
  }, { auth: false });

  route('POST', '/api/auth/login', ({ body, res }) => {
    const email = str(body.email, { required: true, max: 120, name: 'Email' }).toLowerCase();
    const password = typeof body.password === 'string' ? body.password : '';
    limited(`login:${email}`);
    const user = q('SELECT * FROM users WHERE email = ?').get(email);
    if (!user || !checkPassword(password, user.pass_hash)) { bump(`login:${email}`); fail(401, 'Wrong email or password'); }
    if (!user.verified) fail(403, 'Verify your email first: sign up again to get a new code.');
    startSession(res, user.id);
    return { ok: true };
  }, { auth: false });

  route('POST', '/api/auth/logout', ({ req, res }) => {
    const token = parseCookies(req.headers.cookie)[SESSION_COOKIE];
    if (token) q('DELETE FROM sessions WHERE token = ?').run(token);
    res.setHeader('Set-Cookie', `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`);
    return { ok: true };
  }, { auth: false });

  // profile
  route('GET', '/api/me', ({ user }) => me(user));
  route('PATCH', '/api/me', ({ user, body }) => {
    const fields = {
      name: ['name', (v) => str(v, { required: true, max: 80, name: 'Name' })],
      phone: ['phone', (v) => str(v, { max: 30, name: 'Phone' })],
      payHandle: ['pay_handle', (v) => str(v, { max: 60, name: 'Payment handle' })],
      defaultZone: ['default_zone', (v) => { const s = str(v, { max: 20 }); if (s && !zoneById(s)) fail(400, 'Unknown area'); return s; }],
      defaultBuilding: ['default_building', (v) => str(v, { max: 80, name: 'Building' })],
      courierVehicle: ['courier_vehicle', (v) => { const s = str(v, { max: 20 }); if (!['walk', 'bike', 'scooter', 'car'].includes(s)) fail(400, 'Unknown vehicle'); return s; }],
      courierBio: ['courier_bio', (v) => str(v, { max: 200, name: 'Bio' })],
    };
    for (const [key, [col, clean]] of Object.entries(fields)) {
      if (key in body) q(`UPDATE users SET ${col} = ? WHERE id = ?`).run(clean(body[key]), user.id);
    }
    return me(q('SELECT * FROM users WHERE id = ?').get(user.id));
  });

  // campus data + quote
  route('GET', '/api/campus', () => ({
    venues: VENUES, zones: ZONES, maxActiveJobs: MAX_ACTIVE_JOBS,
    reputation: { rules: RULES, levels: LEVELS, restrictStrikes: RESTRICT_STRIKES },
    requireLocation, noShowMinutes, staleAcceptMinutes,
    bounds: CAMPUS_BOUNDS, maps: mapsKey ? { key: mapsKey, mapId } : null,
  }), { auth: false });
  route('GET', '/api/quote', ({ query }) => {
    const minutes = walkMinutes(venueById(query.get('venue')), zoneById(query.get('zone')));
    return { walkMin: minutes, suggestedFeeCents: suggestFeeCents(minutes ?? 8) };
  });

  // orders
  route('POST', '/api/orders', ({ user, body }) => {
    const source = body.source === 'courier_buys' ? 'courier_buys' : body.source === 'mobile_order' ? 'mobile_order' : fail(400, 'Choose how the food is being ordered');
    const venueId = str(body.venueId, { required: true, max: 20, name: 'Pickup place' });
    const venueOther = venueId === 'other' ? str(body.venueOther, { required: true, max: 80, name: 'Pickup place' }) : '';
    if (venueId !== 'other' && !venueById(venueId)) fail(400, 'Unknown pickup place');
    const zone = str(body.dropoffZone, { required: true, max: 20, name: 'Drop-off area' });
    if (!zoneById(zone)) fail(400, 'Unknown drop-off area');

    let moOrderNumber = '', moPickup = '', pickupCode = '', receipt = null, items = '', est = 0;
    if (source === 'mobile_order') {
      // Accept a pasted receipt line such as "Order 137685163 Receipt" and keep the number.
      const raw = str(body.moOrderNumber, { required: true, max: 80, name: 'Order number' });
      moOrderNumber = (raw.match(/\d+/g) || []).sort((a, b) => b.length - a.length)[0] || '';
      if (moOrderNumber.length < 4 || moOrderNumber.length > 16) fail(400, 'Order number should be the digits from your Mobile/Web Order receipt');
      moPickup = body.moPickup === 'counter' ? 'counter' : 'locker';
      pickupCode = str(body.pickupCode, { max: 60, name: 'Pickup code' });
      if (body.receiptImage) {
        receipt = String(body.receiptImage);
        if (!/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(receipt)) fail(400, 'Receipt must be a PNG, JPEG or WebP image');
        if (receipt.length > MAX_IMAGE_CHARS) fail(400, 'Receipt image is too large');
      }
      items = str(body.items, { max: 500, name: 'Items' });
    } else {
      items = str(body.items, { required: true, max: 500, name: 'What to buy' });
      est = cents(body.estCostCents, { min: 0, max: 10000, name: 'Estimated cost' });
    }
    const feeCents = cents(body.feeCents, { min: 0, max: 2500, name: 'Courier fee' });
    const deliverBy = str(body.deliverBy, { max: 40, name: 'Deliver by' });

    const active = q("SELECT COUNT(*) n FROM orders WHERE requester_id = ? AND status IN ('open','accepted','picked_up','arrived')").get(user.id).n;
    const maxRequests = summary(db, user.id).standing === 'restricted' ? 1 : 3;
    if (active >= maxRequests) fail(409, maxRequests === 1
      ? 'Your account has too many recent strikes, so you can have only 1 active request at a time.'
      : 'You already have 3 active requests. Finish or cancel one first.');

    const r = q(`INSERT INTO orders (requester_id, source, venue_id, venue_other, mo_order_number, mo_pickup, pickup_code, receipt_image,
      items, est_cost_cents, dropoff_zone, dropoff_building, dropoff_notes, deliver_by, fee_cents, handoff_pin)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
      user.id, source, venueId, venueOther, moOrderNumber, moPickup, pickupCode, receipt,
      items, est, zone,
      str(body.dropoffBuilding, { required: true, max: 80, name: 'Building' }),
      str(body.dropoffNotes, { max: 300, name: 'Notes' }),
      deliverBy, feeCents, randomDigits(4),
    );
    if (source === 'mobile_order' && body.moReady) q('UPDATE orders SET mo_ready = 1 WHERE id = ?').run(r.lastInsertRowid);
    const o = loadOrder(r.lastInsertRowid);
    pushBoard();
    return orderView(o, user);
  });

  route('GET', '/api/orders', ({ user }) => {
    const rows = q('SELECT * FROM orders WHERE requester_id = ? OR courier_id = ? ORDER BY id DESC LIMIT 100').all(user.id, user.id);
    return rows.map((o) => orderView(o, user));
  });

  route('GET', '/api/orders/:id', ({ user, params }) => {
    const o = loadOrder(params.id);
    const party = o.requester_id === user.id || o.courier_id === user.id;
    // Couriers may preview an open job before accepting; everything else is private to the two parties.
    if (!party && !(o.status === 'open' && user.on_duty)) fail(404, 'Order not found');
    return orderView(o, user, { withThread: true });
  });

  route('GET', '/api/orders/:id/receipt', ({ user, params, res }) => {
    const o = loadParty(params.id, user);
    if (!o.receipt_image) fail(404, 'No receipt image');
    const m = /^data:(image\/[a-z]+);base64,(.*)$/.exec(o.receipt_image);
    res.writeHead(200, { 'Content-Type': m[1], 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' });
    res.end(Buffer.from(m[2], 'base64'));
    return undefined;
  });

  // board: open requests for couriers
  route('GET', '/api/board', ({ user }) => {
    const here = zoneById(user.duty_zone) || zoneById(user.default_zone);
    const rows = q("SELECT * FROM orders WHERE status = 'open' AND requester_id != ? ORDER BY id DESC LIMIT 200").all(user.id);
    const jobs = rows.map((o) => {
      const v = orderView(o, user);
      v.toPickupMin = here ? walkMinutes(here, venueById(o.venue_id)) : null;
      v.totalMin = (v.toPickupMin ?? 0) + (v.walkMin ?? 0);
      return v;
    });
    // Best jobs first: most fee per minute of walking.
    jobs.sort((a, b) => (b.feeCents / Math.max(1, b.totalMin)) - (a.feeCents / Math.max(1, a.totalMin)));
    const active = q(`SELECT COUNT(*) n FROM orders WHERE courier_id = ? AND status IN ('accepted','picked_up','arrived')`).get(user.id).n;
    return { onDuty: !!user.on_duty, dutyZone: user.duty_zone, active, maxActive: MAX_ACTIVE_JOBS, jobs };
  });

  route('POST', '/api/duty', ({ user, body }) => {
    const zone = str(body.zone, { max: 20 });
    if (zone && !zoneById(zone)) fail(400, 'Unknown area');
    q('UPDATE users SET on_duty = ?, duty_zone = ? WHERE id = ?').run(body.on ? 1 : 0, zone || user.duty_zone, user.id);
    return me(q('SELECT * FROM users WHERE id = ?').get(user.id));
  });

  // status transitions
  route('POST', '/api/orders/:id/accept', ({ user, params }) => {
    const o = loadOrder(params.id);
    if (o.requester_id === user.id) fail(400, "You can't deliver your own request");
    if (summary(db, user.id).standing === 'restricted') fail(403, `You have ${RESTRICT_STRIKES}+ strikes in the last 30 days, so you can't accept jobs right now. Strikes expire after 30 days.`);
    const active = q(`SELECT COUNT(*) n FROM orders WHERE courier_id = ? AND status IN ('accepted','picked_up','arrived')`).get(user.id).n;
    if (active >= MAX_ACTIVE_JOBS) fail(409, `You can carry at most ${MAX_ACTIVE_JOBS} deliveries at once`);
    const r = q("UPDATE orders SET courier_id = ?, status = 'accepted', accepted_at = ? WHERE id = ? AND status = 'open'").run(user.id, sqlNow(), o.id);
    if (r.changes !== 1) fail(409, 'Someone else already took this one');
    systemMessage(o.id, user.id, `${user.name.split(/\s+/)[0]} accepted your request and is heading to ${placeNames(o).venueName}.`);
    const fresh = loadOrder(o.id);
    pushOrder(fresh); pushBoard();
    return orderView(fresh, user);
  });

  route('POST', '/api/orders/:id/release', ({ user, params }) => {
    const o = loadParty(params.id, user);
    if (o.courier_id !== user.id) fail(403, 'Only the courier can hand a job back');
    if (o.status !== 'accepted') fail(409, 'You can only hand back a job before picking it up');
    const late = now() - tsMs(o.accepted_at) > releaseGraceMinutes * MIN;
    q("UPDATE orders SET courier_id = NULL, status = 'open', accepted_at = NULL WHERE id = ?").run(o.id);
    if (late) award(db, user.id, o.id, 'late_release');
    systemMessage(o.id, user.id, 'The courier handed this job back. It is open for someone else.');
    push(o.requester_id, 'order', { id: o.id }); pushBoard();
    return orderView(loadOrder(o.id), user);
  });

  route('POST', '/api/orders/:id/ready', ({ user, params, body }) => {
    const o = loadParty(params.id, user);
    if (o.requester_id !== user.id) fail(403, 'Only the requester can mark the order ready');
    if (o.source !== 'mobile_order') fail(400, 'Only Mobile/Web Order requests have a ready status');
    const ready = body.ready === false ? 0 : 1;
    q('UPDATE orders SET mo_ready = ?, mo_ready_at = ? WHERE id = ?').run(ready, ready ? now() : null, o.id);
    if (ready) systemMessage(o.id, user.id, 'Mobile/Web Order says the food is READY for pickup.');
    const fresh = loadOrder(o.id);
    pushOrder(fresh); if (fresh.status === 'open') pushBoard();
    return orderView(fresh, user);
  });

  function courierStep(from, to, col, note, near) {
    return ({ user, params }) => {
      const o = loadParty(params.id, user);
      if (o.courier_id !== user.id) fail(403, 'Only the courier can do that');
      if (!from.includes(o.status)) fail(409, `This order is ${o.status.replace('_', ' ')}`);
      const [place, label, distCol] = near(o);
      const dist = checkNear(user, place, label);
      q(`UPDATE orders SET status = ?, ${col} = ?, ${distCol} = ? WHERE id = ?`).run(to, sqlNow(), dist, o.id);
      systemMessage(o.id, user.id, note);
      const fresh = loadOrder(o.id);
      pushOrder(fresh);
      return orderView(fresh, user);
    };
  }
  route('POST', '/api/orders/:id/pickup', courierStep(['accepted'], 'picked_up', 'picked_at', 'Picked up. On the way.',
    (o) => [venueById(o.venue_id), placeNames(o).venueName, 'pickup_dist_m']));
  route('POST', '/api/orders/:id/arrive', courierStep(['picked_up'], 'arrived', 'arrived_at', "I'm at the drop-off. Have your 4-digit handoff PIN ready.",
    (o) => [zoneById(o.dropoff_zone), 'the drop-off', 'arrive_dist_m']));

  route('POST', '/api/orders/:id/no-show', ({ user, params }) => {
    const o = loadParty(params.id, user);
    if (o.courier_id !== user.id) fail(403, 'Only the courier can report a no-show');
    if (o.status !== 'arrived') fail(409, 'Tap "I\'m at the drop-off" first');
    const waited = now() - tsMs(o.arrived_at);
    if (waited < noShowMinutes * MIN) fail(409, `Wait ${noShowMinutes} minutes at the drop-off before reporting a no-show (${Math.ceil((noShowMinutes * MIN - waited) / MIN)} min left).`);
    checkNear(user, zoneById(o.dropoff_zone), 'the drop-off');
    q("UPDATE orders SET status = 'no_show', no_show_at = ? WHERE id = ?").run(sqlNow(), o.id);
    award(db, o.requester_id, o.id, 'no_show');
    award(db, user.id, o.id, 'no_show_comp');
    systemMessage(o.id, user.id, `The courier waited ${Math.round(waited / MIN)} minutes at the drop-off and reported a no-show.`);
    const fresh = loadOrder(o.id);
    pushOrder(fresh);
    return orderView(fresh, user);
  });

  // Courier GPS: accepted only while the courier has an active job, never otherwise.
  route('POST', '/api/location', ({ user, body }) => {
    const lat = Number(body.lat), lng = Number(body.lng), accuracy = Math.max(0, Number(body.accuracy) || 0);
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) fail(400, 'Bad coordinates');
    const jobs = q(`SELECT * FROM orders WHERE courier_id = ? AND status IN ('accepted','picked_up','arrived')`).all(user.id);
    if (!jobs.length) return { ok: true, tracking: false };
    const last = q('SELECT lat, lng, at FROM courier_pings WHERE courier_id = ? ORDER BY at DESC LIMIT 1').get(user.id);
    if (!last || now() - last.at >= PING_MIN_GAP_MS || metres(last, { lat, lng }) > 20) {
      q('INSERT INTO courier_pings (courier_id, lat, lng, accuracy, at) VALUES (?, ?, ?, ?, ?)').run(user.id, lat, lng, accuracy, now());
      for (const o of jobs) push(o.requester_id, 'location', { orderId: o.id, lat, lng, accuracy, at: now() });
    }
    return { ok: true, tracking: true };
  });

  route('POST', '/api/orders/:id/deliver', ({ user, params, body }) => {
    const o = loadParty(params.id, user);
    if (!['picked_up', 'arrived'].includes(o.status)) fail(409, 'Pick the order up first');
    if (o.courier_id === user.id) {
      // Courier confirms with the PIN the requester reads out at handoff.
      if (o.pin_attempts >= 5) fail(429, 'Too many wrong PINs. Ask the requester to tap "I got it".');
      if (str(body.pin, { max: 10 }) !== o.handoff_pin) {
        q('UPDATE orders SET pin_attempts = pin_attempts + 1 WHERE id = ?').run(o.id);
        fail(400, 'Wrong PIN. Ask the requester for the 4-digit code on their screen.');
      }
    } else if (o.requester_id !== user.id) fail(403, 'Not your order');
    q("UPDATE orders SET status = 'delivered', delivered_at = ? WHERE id = ?").run(sqlNow(), o.id);
    award(db, o.courier_id, o.id, 'delivered');
    if (now() - tsMs(o.accepted_at) <= 30 * MIN) award(db, o.courier_id, o.id, 'fast_delivery');
    award(db, o.requester_id, o.id, 'received');
    systemMessage(o.id, user.id, 'Delivered. Thanks! Please rate each other.');
    const fresh = loadOrder(o.id);
    pushOrder(fresh);
    return orderView(fresh, user);
  });

  route('POST', '/api/orders/:id/cancel', ({ user, params, body }) => {
    const o = loadParty(params.id, user);
    if (o.requester_id !== user.id) fail(403, 'Only the requester can cancel. Couriers can hand the job back instead.');
    if (!['open', 'accepted'].includes(o.status)) fail(409, 'The courier already has the food; message them instead.');
    q("UPDATE orders SET status = 'cancelled', cancelled_at = ?, cancel_reason = ? WHERE id = ?").run(sqlNow(), str(body.reason, { max: 200 }), o.id);
    if (o.status === 'accepted') award(db, user.id, o.id, 'late_cancel');
    const fresh = loadOrder(o.id);
    pushOrder(fresh); pushBoard();
    return orderView(fresh, user);
  });

  route('POST', '/api/orders/:id/messages', ({ user, params, body }) => {
    const o = loadParty(params.id, user);
    if (!o.courier_id) fail(409, 'Chat opens once a courier accepts');
    const text = str(body.body, { required: true, max: 500, name: 'Message' });
    q('INSERT INTO messages (order_id, user_id, body) VALUES (?, ?, ?)').run(o.id, user.id, text);
    pushOrder(o);
    return { ok: true };
  });

  route('POST', '/api/orders/:id/rate', ({ user, params, body }) => {
    const o = loadParty(params.id, user);
    if (o.status !== 'delivered') fail(409, 'You can rate once the order is delivered');
    const stars = Number(body.stars);
    if (!Number.isInteger(stars) || stars < 1 || stars > 5) fail(400, 'Stars must be 1 to 5');
    const ratee = user.id === o.requester_id ? o.courier_id : o.requester_id;
    q('INSERT OR REPLACE INTO ratings (order_id, rater_id, ratee_id, stars, comment) VALUES (?, ?, ?, ?, ?)')
      .run(o.id, user.id, ratee, stars, str(body.comment, { max: 300, name: 'Comment' }));
    revoke(db, ratee, o.id, ['five_star', 'low_rating']);
    if (stars === 5) award(db, ratee, o.id, 'five_star');
    else if (stars <= 2) award(db, ratee, o.id, 'low_rating');
    pushOrder(o);
    return { ok: true };
  });

  route('POST', '/api/orders/:id/report', ({ user, params, body }) => {
    const o = loadParty(params.id, user);
    q('INSERT INTO reports (order_id, reporter_id, body) VALUES (?, ?, ?)').run(o.id, user.id, str(body.body, { required: true, max: 1000, name: 'Report' }));
    log(`[report] order ${o.id} by user ${user.id}`);
    return { ok: true };
  });

  // realtime stream
  route('GET', '/api/events', ({ user, req, res }) => {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
    res.write('retry: 3000\n\n');
    if (!streams.has(user.id)) streams.set(user.id, new Set());
    streams.get(user.id).add(res);
    req.on('close', () => {
      const set = streams.get(user.id);
      set?.delete(res);
      if (set && !set.size) streams.delete(user.id);
    });
    return undefined;
  });

  // ----- request handling -----
  async function readBody(req) {
    const chunks = [];
    let size = 0;
    for await (const c of req) {
      size += c.length;
      if (size > MAX_BODY) fail(413, 'Request too large');
      chunks.push(c);
    }
    if (!size) return {};
    try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { fail(400, 'Invalid JSON'); }
  }

  async function serveStatic(req, res, pathname) {
    const rel = pathname === '/' ? 'index.html' : decodeURIComponent(pathname).replace(/^\/+/, '');
    const file = path.normalize(path.join(PUBLIC_DIR, rel));
    if (!file.startsWith(PUBLIC_DIR)) { res.writeHead(403).end(); return; }
    try {
      const data = await readFile(file);
      res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'X-Content-Type-Options': 'nosniff' });
      res.end(data);
    } catch {
      // SPA fallback
      const html = await readFile(path.join(PUBLIC_DIR, 'index.html'));
      res.writeHead(200, { 'Content-Type': MIME['.html'] }).end(html);
    }
  }

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    res.setHeader('Referrer-Policy', 'same-origin');
    res.setHeader('X-Frame-Options', 'DENY');
    try {
      if (!url.pathname.startsWith('/api/')) return await serveStatic(req, res, url.pathname);
      const match = routes.find((r) => r.method === req.method && r.re.test(url.pathname));
      if (!match) fail(404, 'Not found');
      // CSRF guard: state-changing calls must carry a custom header, which a cross-site form cannot set.
      if (req.method !== 'GET' && req.headers['x-requested-with'] !== 'CaseDelivered') fail(403, 'Missing request header');
      const user = currentUser(req);
      if (match.auth && !user) fail(401, 'Please log in');
      const m = match.re.exec(url.pathname);
      const params = Object.fromEntries(match.keys.map((k, i) => [k, m[i + 1]]));
      const body = req.method === 'GET' ? {} : await readBody(req);
      const out = await match.handler({ req, res, user, params, body, query: url.searchParams });
      if (out !== undefined && !res.headersSent) {
        res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify(out));
      }
    } catch (err) {
      const status = err.status || 500;
      if (status === 500) log(err);
      if (!res.headersSent) res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: status === 500 ? 'Something went wrong' : err.message }));
    }
  });

  function close() {
    clearInterval(heartbeat);
    clearInterval(sweeper);
    for (const set of streams.values()) for (const r of set) r.end();
    server.close();
    db.close();
  }

  return { server, db, close, hashPassword, sweep };
}
