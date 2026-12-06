import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../server/app.js';

let app, base;
before(async () => {
  app = createApp({ dbFile: ':memory:', production: false, log: () => {}, noShowMinutes: 0 });
  await new Promise((r) => app.server.listen(0, r));
  base = `http://127.0.0.1:${app.server.address().port}`;
});
after(() => app.close());

function client() {
  let cookie = '';
  return async (method, path, body, headers = { 'X-Requested-With': 'CaseDelivered' }) => {
    const res = await fetch(base + path, {
      method,
      headers: { 'Content-Type': 'application/json', ...headers, ...(cookie ? { Cookie: cookie } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const set = res.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
    const data = res.headers.get('content-type')?.includes('json') ? await res.json() : await res.arrayBuffer();
    return { status: res.status, data };
  };
}

async function signup(c, name, email) {
  const s = await c('POST', '/api/auth/signup', { name, email, password: 'longenough1' });
  assert.equal(s.status, 200, JSON.stringify(s.data));
  const v = await c('POST', '/api/auth/verify', { email, code: s.data.devCode });
  assert.equal(v.status, 200);
}

// Approximate campus points (match server/campus.js).
const AT = { den: { lat: 41.5120, lng: -81.6061 }, nrv: { lat: 41.5143, lng: -81.6060 }, ksl: { lat: 41.5074, lng: -81.6095 },
  quad: { lat: 41.5030, lng: -81.6080 }, downtown: { lat: 41.4993, lng: -81.6944 } };
const goTo = (c, place) => c('POST', '/api/location', { ...AT[place], accuracy: 15 });

const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

test('only university emails can sign up', async () => {
  const c = client();
  const r = await c('POST', '/api/auth/signup', { name: 'X', email: 'x@gmail.com', password: 'longenough1' });
  assert.equal(r.status, 400);
  assert.match(r.data.error, /case\.edu/);
});

test('sign-up works in production mode (Render sets NODE_ENV=production) while no email is sent', async () => {
  const prod = createApp({ dbFile: ':memory:', production: true, log: () => {} });
  await new Promise((r) => prod.server.listen(0, r));
  try {
    const url = `http://127.0.0.1:${prod.server.address().port}`;
    const headers = { 'Content-Type': 'application/json', 'X-Requested-With': 'CaseDelivered' };
    const s = await (await fetch(url + '/api/auth/signup', { method: 'POST', headers, body: JSON.stringify({ name: 'P Q', email: 'pq@case.edu', password: 'longenough1' }) })).json();
    assert.match(s.devCode, /^\d{6}$/);
    const v = await fetch(url + '/api/auth/verify', { method: 'POST', headers, body: JSON.stringify({ email: 'pq@case.edu', code: s.devCode }) });
    assert.equal(v.status, 200);
    assert.match(v.headers.get('set-cookie'), /Secure/, 'production cookies are https-only');
  } finally { prod.close(); }
});

test('state-changing calls need the CSRF header', async () => {
  const c = client();
  const r = await c('POST', '/api/auth/login', { email: 'a@case.edu', password: 'x' }, {});
  assert.equal(r.status, 403);
});

test('wrong verification code is refused', async () => {
  const c = client();
  await c('POST', '/api/auth/signup', { name: 'W', email: 'w@case.edu', password: 'longenough1' });
  const r = await c('POST', '/api/auth/verify', { email: 'w@case.edu', code: '000000x' });
  assert.equal(r.status, 400);
});

test('full Mobile/Web Order delivery: request, accept, pickup, PIN handoff, rating', async () => {
  const req = client(), cour = client(), stranger = client();
  await signup(req, 'Riley Requester', 'riley@case.edu');
  await signup(cour, 'Casey Courier', 'casey@case.edu');
  await signup(stranger, 'Sol Stranger', 'sol@case.edu');

  const q = await req('GET', '/api/quote?venue=leutner&zone=srv');
  assert.ok(q.data.walkMin > 5 && q.data.suggestedFeeCents >= 200);

  const created = await req('POST', '/api/orders', {
    source: 'mobile_order', venueId: 'den', moOrderNumber: 'Order 137685163 Receipt', moPickup: 'locker',
    pickupCode: 'Locker 12', receiptImage: PNG, items: 'Tenders', dropoffZone: 'nrv',
    dropoffBuilding: 'Clarke Tower 512', dropoffNotes: 'lobby', feeCents: 300,
  });
  assert.equal(created.status, 200, JSON.stringify(created.data));
  const o = created.data;
  assert.equal(o.moOrderNumber, '137685163', 'pasted receipt line is reduced to digits');
  assert.match(o.handoffPin, /^\d{4}$/);

  // The courier goes on duty and sees the job, without the private parts.
  await cour('POST', '/api/duty', { on: true, zone: 'tink' });
  const board = await cour('GET', '/api/board');
  const job = board.data.jobs.find((j) => j.id === o.id);
  assert.ok(job);
  assert.equal(job.pickupCode, undefined);
  assert.equal(job.handoffPin, undefined);
  assert.equal(job.dropoffBuilding, '');
  assert.equal(job.moOrderNumber, '…163');
  assert.equal(job.requester.name, 'Riley', 'only first name before accepting');
  assert.equal((await cour('GET', `/api/orders/${o.id}/receipt`)).status, 404, 'receipt hidden before accept');

  // Requester can't take their own job; a stranger who is off duty can't peek.
  assert.equal((await req('POST', `/api/orders/${o.id}/accept`)).status, 400);
  assert.equal((await stranger('GET', `/api/orders/${o.id}`)).status, 404);

  const acc = await cour('POST', `/api/orders/${o.id}/accept`);
  assert.equal(acc.status, 200);
  assert.equal(acc.data.pickupCode, 'Locker 12');
  assert.equal(acc.data.dropoffBuilding, 'Clarke Tower 512');
  assert.equal(acc.data.handoffPin, undefined, 'courier never sees the PIN');
  const img = await cour('GET', `/api/orders/${o.id}/receipt`);
  assert.equal(img.status, 200);

  // Double-accept race loses cleanly.
  await stranger('POST', '/api/duty', { on: true, zone: 'nrv' });
  assert.equal((await stranger('POST', `/api/orders/${o.id}/accept`)).status, 409);
  assert.equal((await stranger('GET', `/api/orders/${o.id}/receipt`)).status, 404);

  assert.equal((await req('POST', `/api/orders/${o.id}/ready`, { ready: true })).data.moReady, true);
  assert.equal((await req('POST', `/api/orders/${o.id}/messages`, { body: 'thanks!' })).status, 200);

  // Can't deliver before pickup.
  assert.equal((await cour('POST', `/api/orders/${o.id}/deliver`, { pin: o.handoffPin })).status, 409);

  // Pickup needs the courier's GPS, and it has to be near the venue.
  assert.equal((await cour('POST', `/api/orders/${o.id}/pickup`)).status, 428, 'no location shared yet');
  assert.equal((await goTo(cour, 'downtown')).data.tracking, true);
  const far = await cour('POST', `/api/orders/${o.id}/pickup`);
  assert.equal(far.status, 409);
  assert.match(far.data.error, /m from/);
  await goTo(cour, 'den');
  const picked = await cour('POST', `/api/orders/${o.id}/pickup`);
  assert.equal(picked.data.status, 'picked_up');
  assert.ok(picked.data.pickupDistM < 100);

  // The requester sees the courier live; a stranger sees nothing.
  const live = await req('GET', `/api/orders/${o.id}`);
  assert.equal(live.data.courierLocation.lat, AT.den.lat);
  assert.equal((await stranger('GET', `/api/orders/${o.id}`)).status, 404);

  assert.equal((await req('POST', `/api/orders/${o.id}/cancel`, {})).status, 409, "can't cancel after pickup");
  await goTo(cour, 'nrv');
  assert.equal((await cour('POST', `/api/orders/${o.id}/arrive`)).data.status, 'arrived');

  const wrongPin = o.handoffPin === '0000' ? '1111' : '0000';
  assert.equal((await cour('POST', `/api/orders/${o.id}/deliver`, { pin: wrongPin })).status, 400);
  const done = await cour('POST', `/api/orders/${o.id}/deliver`, { pin: o.handoffPin });
  assert.equal(done.data.status, 'delivered');

  assert.equal((await req('POST', `/api/orders/${o.id}/rate`, { stars: 5, comment: 'fast' })).status, 200);
  assert.equal((await cour('POST', `/api/orders/${o.id}/rate`, { stars: 4 })).status, 200);

  const me = await cour('GET', '/api/me');
  assert.equal(me.data.stats.delivered, 1);
  assert.equal(me.data.stats.earnedCents, 300);
  assert.equal(me.data.rating.avg, 5);
  // Courier: +10 delivered, +3 fast delivery, +3 for the 5-star rating from the requester.
  assert.equal(me.data.reputation.points, 16);
  assert.equal(me.data.reputation.courierReliability, 100);
  const rme = await req('GET', '/api/me');
  assert.equal(rme.data.reputation.points, 5, 'requester: +5 received');

  // After delivery the courier's location is no longer shared, and new pings aren't stored.
  assert.equal((await req('GET', `/api/orders/${o.id}`)).data.courierLocation, undefined);
  assert.equal((await goTo(cour, 'ksl')).data.tracking, false);

  const detail = await req('GET', `/api/orders/${o.id}`);
  assert.ok(detail.data.messages.length >= 5, 'system + chat messages recorded');
  assert.equal(detail.data.myRating.stars, 5);
});

test('courier-buys request, hand back, requester cancels', async () => {
  const req = client(), cour = client();
  await signup(req, 'Ana A', 'ana@case.edu');
  await signup(cour, 'Ben B', 'ben@case.edu');
  const bad = await req('POST', '/api/orders', { source: 'courier_buys', venueId: 'ksl', dropoffZone: 'quad', dropoffBuilding: 'Nord', feeCents: 300 });
  assert.equal(bad.status, 400, 'items are required when the courier buys');
  const o = (await req('POST', '/api/orders', {
    source: 'courier_buys', venueId: 'ksl', items: 'Latte', estCostCents: 550, dropoffZone: 'quad', dropoffBuilding: 'Nord', feeCents: 300,
  })).data;
  assert.equal((await cour('POST', `/api/orders/${o.id}/accept`)).status, 200);
  assert.equal((await cour('POST', `/api/orders/${o.id}/release`)).data.status, 'open');
  assert.equal((await cour('POST', `/api/orders/${o.id}/cancel`, {})).status, 404, 'a released courier is no longer a party');
  assert.equal((await req('POST', `/api/orders/${o.id}/cancel`, { reason: 'changed mind' })).data.status, 'cancelled');
  // Handing back inside the 3-minute grace and cancelling an open request cost nothing.
  assert.equal((await cour('GET', '/api/me')).data.reputation.points, 0);
  assert.equal((await req('GET', '/api/me')).data.reputation.points, 0);
});

const mkOrder = (c, extra = {}) => c('POST', '/api/orders', {
  source: 'courier_buys', venueId: 'ksl', items: 'Latte', estCostCents: 500, dropoffZone: 'quad', dropoffBuilding: 'Nord', feeCents: 300, ...extra,
}).then((r) => r.data);

test('late cancels give strikes; 3 strikes restrict the account', async () => {
  const req = client(), cour = client();
  await signup(req, 'Flaky Fran', 'fran@case.edu');
  await signup(cour, 'Patient Pat', 'pat@case.edu');
  for (let i = 0; i < 3; i++) {
    const o = await mkOrder(req);
    assert.equal((await cour('POST', `/api/orders/${o.id}/accept`)).status, 200);
    assert.equal((await req('POST', `/api/orders/${o.id}/cancel`, {})).data.status, 'cancelled');
  }
  const rep = (await req('GET', '/api/me')).data.reputation;
  assert.equal(rep.points, -30);
  assert.equal(rep.strikes, 3);
  assert.equal(rep.standing, 'restricted');
  assert.equal(rep.requesterReliability, 0);
  assert.equal(rep.history[0].kind, 'late_cancel');

  // Restricted requester: one active request at a time.
  assert.ok((await mkOrder(req)).id);
  const second = await req('POST', '/api/orders', { source: 'courier_buys', venueId: 'ksl', items: 'x', estCostCents: 100, dropoffZone: 'quad', dropoffBuilding: 'Nord', feeCents: 300 });
  assert.equal(second.status, 409);
  assert.match(second.data.error, /only 1 active request/);

  // Couriers see the requester's reliability on the board.
  const job = (await cour('GET', '/api/board')).data.jobs.find((j) => j.requester.name === 'Flaky');
  assert.equal(job.requester.requesterReliability, 0);
  assert.equal(job.requester.standing, 'restricted');
});

test('no-show: courier who waited at the drop-off is compensated, requester penalised', async () => {
  const req = client(), cour = client();
  await signup(req, 'Gone Gus', 'gus@case.edu');
  await signup(cour, 'Waiting Wes', 'wes@case.edu');
  const o = await mkOrder(req);
  await cour('POST', `/api/orders/${o.id}/accept`);
  assert.equal((await cour('POST', `/api/orders/${o.id}/no-show`)).status, 409, 'must be at the drop-off first');
  await goTo(cour, 'ksl');
  await cour('POST', `/api/orders/${o.id}/pickup`);
  await goTo(cour, 'quad');
  await cour('POST', `/api/orders/${o.id}/arrive`);
  assert.equal((await req('POST', `/api/orders/${o.id}/no-show`)).status, 403, 'only the courier reports it');
  const r = await cour('POST', `/api/orders/${o.id}/no-show`);
  assert.equal(r.data.status, 'no_show');
  assert.equal((await req('GET', '/api/me')).data.reputation.points, -20);
  assert.equal((await cour('GET', '/api/me')).data.reputation.points, 5);
});

test('jobs accepted but never picked up are released and the courier is penalised', async () => {
  const req = client(), cour = client();
  await signup(req, 'Hungry Hal', 'hal@case.edu');
  await signup(cour, 'Slow Sid', 'sid@case.edu');
  const o = await mkOrder(req);
  await cour('POST', `/api/orders/${o.id}/accept`);
  app.db.prepare("UPDATE orders SET accepted_at = datetime('now', '-50 minutes') WHERE id = ?").run(o.id);
  app.sweep();
  assert.equal((await req('GET', `/api/orders/${o.id}`)).data.status, 'open');
  const rep = (await cour('GET', '/api/me')).data.reputation;
  assert.equal(rep.points, -15);
  assert.equal(rep.courierReliability, 0);
});

test('marking the food ready records when, for the locker countdown', async () => {
  const req = client();
  await signup(req, 'Lou Locker', 'lou@case.edu');
  const o = (await req('POST', '/api/orders', {
    source: 'mobile_order', venueId: 'den', moOrderNumber: '12345678', moPickup: 'locker', dropoffZone: 'nrv', dropoffBuilding: 'Clarke', feeCents: 300,
  })).data;
  assert.equal(o.lockerHoldMin, 15);
  const r = await req('POST', `/api/orders/${o.id}/ready`, { ready: true });
  assert.ok(Math.abs(r.data.moReadyAt - Date.now()) < 5000);
});

test('logged-out users get 401 and static files are served', async () => {
  const c = client();
  assert.equal((await c('GET', '/api/me')).status, 401);
  const res = await fetch(base + '/');
  assert.match(await res.text(), /CaseDelivered/);
  const trav = await fetch(base + '/..%2fserver%2fapp.js');
  assert.doesNotMatch(await trav.text(), /createApp/);
});
