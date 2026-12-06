import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../server/app.js';

let app, base;
before(async () => {
  app = createApp({ dbFile: ':memory:', production: false, log: () => {} });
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

const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

test('only university emails can sign up', async () => {
  const c = client();
  const r = await c('POST', '/api/auth/signup', { name: 'X', email: 'x@gmail.com', password: 'longenough1' });
  assert.equal(r.status, 400);
  assert.match(r.data.error, /case\.edu/);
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

  // Can't deliver before pickup; requester can't cancel after pickup.
  assert.equal((await cour('POST', `/api/orders/${o.id}/deliver`, { pin: o.handoffPin })).status, 409);
  assert.equal((await cour('POST', `/api/orders/${o.id}/pickup`)).data.status, 'picked_up');
  assert.equal((await req('POST', `/api/orders/${o.id}/cancel`, {})).status, 409);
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
});

test('logged-out users get 401 and static files are served', async () => {
  const c = client();
  assert.equal((await c('GET', '/api/me')).status, 401);
  const res = await fetch(base + '/');
  assert.match(await res.text(), /CaseDelivered/);
  const trav = await fetch(base + '/..%2fserver%2fapp.js');
  assert.doesNotMatch(await trav.text(), /createApp/);
});
