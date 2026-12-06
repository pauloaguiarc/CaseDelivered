// CaseDelivered client: a small hash-routed single-page app, no build step.

const $ = (sel, el = document) => el.querySelector(sel);
const $$ = (sel, el = document) => [...el.querySelectorAll(sel)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const money = (c) => '$' + (Number(c || 0) / 100).toFixed(2);
const view = $('#view');

const state = { me: null, campus: null, events: null, draft: null };

// ---------------------------------------------------------------- api
async function api(method, url, body) {
  const res = await fetch(url, {
    method,
    headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'CaseDelivered' },
    body: body === undefined ? undefined : JSON.stringify(body),
    credentials: 'same-origin',
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || `Request failed (${res.status})`);
    err.status = res.status;
    throw err;
  }
  return data;
}

function toast(text, kind = '') {
  const el = document.createElement('div');
  el.className = `toast ${kind}`;
  el.textContent = text;
  $('#toasts').append(el);
  setTimeout(() => el.remove(), 3800);
}

/** Wrap a button click: disable while running, toast errors. */
function act(btn, fn) {
  btn.addEventListener('click', async (e) => {
    e.preventDefault();
    btn.disabled = true;
    try { await fn(); } catch (err) { toast(err.message, 'err'); } finally { btn.disabled = false; }
  });
}

// ---------------------------------------------------------------- status helpers
const STEPS = [
  { key: 'open', label: 'Requested', icon: '<path d="M8 3h8v3H8zM6 5H5v16h14V5h-1M8 11h8M8 15h6"/>' },
  { key: 'accepted', label: 'Accepted', icon: '<circle cx="12" cy="8" r="4"/><path d="M4 21c1.5-4 4.5-6 8-6s6.5 2 8 6"/>' },
  { key: 'picked_up', label: 'Picked up', icon: '<path d="M5 9h14l-1.5 11h-11zM9 9V7a3 3 0 0 1 6 0v2"/>' },
  { key: 'delivered', label: 'Delivered', icon: '<circle cx="12" cy="12" r="9"/><path d="M8 12.5l3 3 5-6"/>' },
];
const stepIndex = (s) => ({ open: 0, accepted: 1, picked_up: 2, arrived: 2, delivered: 3 }[s] ?? 0);

function tracker(o) {
  const idx = stepIndex(o.status);
  return `<div class="tracker">${STEPS.map((s, i) => `
    <div class="${i < idx ? 'done' : i === idx ? 'now' : ''}">
      <div class="ico"><svg viewBox="0 0 24 24">${s.icon}</svg></div>
      <div>${i === 2 && o.status === 'arrived' ? 'At drop-off' : s.label}</div>
    </div>`).join('')}</div>`;
}
const miniTrack = (o) => `<div class="mini-track">${STEPS.map((_, i) => `<span class="${i <= stepIndex(o.status) ? 'on' : ''}"></span>`).join('')}</div>`;

function headline(o) {
  const r = o.role === 'courier';
  switch (o.status) {
    case 'open': return o.role === 'requester' ? ['Finding a courier', 'Students on duty can see your request'] : ['Open request', 'Accept it to see the pickup details'];
    case 'accepted': return r ? [`Pick up at ${o.venueName}`, o.source === 'mobile_order' ? (o.moPickup === 'locker' ? 'Scan the QR code at the locker' : 'Collect it at the counter') : 'Buy the items on the list'] : ['Courier on the way', `Heading to ${o.venueName}`];
    case 'picked_up': return r ? ['Deliver now', `To ${o.dropoffBuilding || o.zoneName}`] : ['On the way to you', `${o.walkMin ? '~' + o.walkMin + ' min walk' : ''}`];
    case 'arrived': return r ? ['At the drop-off', 'Ask for the 4-digit handoff PIN'] : ['Your courier is here', 'Meet them and read out your PIN'];
    case 'delivered': return ['Delivered', o.deliveredAt ? `at ${timeOf(o.deliveredAt)}` : ''];
    case 'cancelled': return ['Cancelled', o.cancelReason || ''];
    default: return [o.status, ''];
  }
}
function statusBadge(o) {
  const map = { open: ['Waiting', 'amber'], accepted: ['Accepted', ''], picked_up: ['On the way', ''], arrived: ['At drop-off', 'green'], delivered: ['Delivered', 'green'], cancelled: ['Cancelled', 'red'] };
  const [t, c] = map[o.status] || [o.status, ''];
  return `<span class="badge ${c}">${t}</span>`;
}
function timeOf(sqlTs) {
  if (!sqlTs) return '';
  const d = new Date(sqlTs.replace(' ', 'T') + 'Z');
  return d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}
function ago(sqlTs) {
  const mins = Math.round((Date.now() - new Date(sqlTs.replace(' ', 'T') + 'Z')) / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins} min ago`;
  return `${Math.round(mins / 60)} h ago`;
}
const ratingText = (r) => (r?.avg ? `★ ${r.avg} (${r.count})` : 'New');

// ---------------------------------------------------------------- router
const routes = [
  [/^#\/login$/, renderAuth],
  [/^#\/new$/, renderNew],
  [/^#\/order\/(\d+)$/, renderOrder],
  [/^#\/deliver$/, renderDeliver],
  [/^#\/profile$/, renderProfile],
  [/^(#\/?)?$/, renderHome],
];

// Each navigation gets a number; a screen whose data arrives after the user moved on is dropped.
let navSeq = 0;
const isStale = (n) => n !== navSeq;

async function router() {
  navSeq += 1;
  const hash = location.hash || '#/';
  if (!state.me && hash !== '#/login') { location.hash = '#/login'; return; }
  const loggedIn = !!state.me;
  $('#topbar').hidden = !loggedIn;
  $('#tabbar').hidden = !loggedIn;
  const tab = hash.startsWith('#/deliver') ? 'deliver' : hash.startsWith('#/profile') ? 'profile' : 'home';
  $$('#tabbar a').forEach((a) => a.classList.toggle('active', a.dataset.tab === tab));
  $('#newBtn').hidden = hash === '#/new';
  for (const [re, fn] of routes) {
    const m = re.exec(hash);
    if (m) {
      try { await fn(...m.slice(1)); } catch (err) {
        if (err.status === 401) { state.me = null; location.hash = '#/login'; return; }
        view.innerHTML = `<div class="card pad"><p>${esc(err.message)}</p><a href="#/">Back to my orders</a></div>`;
      }
      return;
    }
  }
  location.hash = '#/';
}
window.addEventListener('hashchange', () => { window.scrollTo(0, 0); router(); });

// Re-render the current screen without losing what the user is typing.
async function refresh() {
  const active = document.activeElement;
  const keep = active && active.id && ['INPUT', 'TEXTAREA'].includes(active.tagName) ? { id: active.id, value: active.value } : null;
  if (keep && !keep.id.startsWith('chat')) return; // don't yank a form out from under someone
  await router();
  if (keep) { const el = document.getElementById(keep.id); if (el) { el.value = keep.value; el.focus(); } }
}

// ---------------------------------------------------------------- realtime
function connectEvents() {
  if (state.events) state.events.close();
  const es = new EventSource('/api/events');
  es.addEventListener('order', async (e) => {
    const { id } = JSON.parse(e.data);
    const h = location.hash;
    if (h === `#/order/${id}` || h === '#/' || h === '' || h === '#/deliver') await refresh();
    else toast(`Update on order #${id}`);
  });
  es.addEventListener('board', async () => {
    if (location.hash === '#/deliver') await refresh();
    else if (state.me?.onDuty) notify('New delivery request nearby');
  });
  state.events = es;
}
function notify(text) {
  toast(text);
  if ('Notification' in window && Notification.permission === 'granted' && document.hidden) new Notification('CaseDelivered', { body: text, icon: '/icon.svg' });
}

// ---------------------------------------------------------------- auth
function renderAuth() {
  let mode = 'login';
  let pendingEmail = '';
  const draw = (devCode) => {
    view.innerHTML = `
      <div class="auth">
        <div class="logo"><img src="/icon.svg" width="64" height="64" alt=""><strong>CaseDelivered</strong>
          <span class="small">Students delivering for students, right on campus.</span></div>
        <div class="card">
          ${mode === 'verify' ? '' : `<div class="tabs"><button data-m="login" class="${mode === 'login' ? 'on' : ''}">Log in</button><button data-m="signup" class="${mode === 'signup' ? 'on' : ''}">Create account</button></div>`}
          <form class="pad" id="authForm" novalidate>
            ${mode === 'signup' ? `<label for="name">Full name</label><input id="name" autocomplete="name" required>` : ''}
            ${mode !== 'verify' ? `
              <label for="email">University email</label><input id="email" type="email" autocomplete="email" placeholder="abc123@case.edu" required>
              <label for="password">Password</label><input id="password" type="password" autocomplete="${mode === 'signup' ? 'new-password' : 'current-password'}" minlength="8" required>
              ${mode === 'signup' ? '<div class="hint">Only @case.edu addresses can join, so everyone here is a student or staff member.</div>' : ''}` : `
              <h1>Check your email</h1>
              <p class="sub">We sent a 6-digit code to <strong>${esc(pendingEmail)}</strong>.</p>
              ${devCode ? `<div class="notice navy">Dev mode: no email is sent. Your code is <strong>${esc(devCode)}</strong> (also printed in the server console).</div>` : ''}
              <label for="code">Verification code</label><input id="code" inputmode="numeric" autocomplete="one-time-code" maxlength="6" required>`}
            <button class="btn btn-block" type="submit">${mode === 'login' ? 'Log in' : mode === 'signup' ? 'Create account' : 'Verify and continue'}</button>
            <div class="error" id="authErr"></div>
          </form>
        </div>
      </div>`;
    $$('.tabs button').forEach((b) => b.addEventListener('click', () => { mode = b.dataset.m; draw(); }));
    $('#authForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const btn = $('#authForm button[type=submit]');
      btn.disabled = true;
      $('#authErr').textContent = '';
      try {
        if (mode === 'login') {
          await api('POST', '/api/auth/login', { email: $('#email').value, password: $('#password').value });
          await boot();
        } else if (mode === 'signup') {
          const r = await api('POST', '/api/auth/signup', { name: $('#name').value, email: $('#email').value, password: $('#password').value });
          pendingEmail = r.email; mode = 'verify'; draw(r.devCode); return;
        } else {
          await api('POST', '/api/auth/verify', { email: pendingEmail, code: $('#code').value });
          await boot();
          toast('Welcome! Set your dorm in Profile so requests fill in faster.');
        }
      } catch (err) { $('#authErr').textContent = err.message; }
      btn.disabled = false;
    });
  };
  draw();
}

// ---------------------------------------------------------------- home (my orders)
async function renderHome() {
  const my = navSeq;
  const orders = await api('GET', '/api/orders');
  if (isStale(my)) return;
  const mine = orders.filter((o) => o.role === 'requester');
  const jobs = orders.filter((o) => o.role === 'courier');
  const live = (o) => !['delivered', 'cancelled'].includes(o.status);
  const activeMine = mine.filter(live);
  const activeJobs = jobs.filter(live);
  const past = orders.filter((o) => !live(o)).slice(0, 15);

  view.innerHTML = `
    <div class="card hero">
      <h1>Hi ${esc(state.me.name.split(' ')[0])}</h1>
      <p>Ordered on Mobile/Web Order but don't want to walk to the locker? Post it here and a student on duty brings it to your door.</p>
      <a class="btn btn-white" href="#/new">New delivery request</a>
    </div>
    ${activeJobs.length ? `<h2>You're delivering</h2><div class="card">${activeJobs.map(orderCard).join('')}</div>` : ''}
    <h2>Your requests</h2>
    <div class="card">${activeMine.length ? activeMine.map(orderCard).join('') : `<div class="empty">No active requests.<br><a href="#/new">Request a delivery</a></div>`}</div>
    ${past.length ? `<h2>History</h2><div class="card">${past.map(orderCard).join('')}</div>` : ''}
    <h2>How it works with Mobile/Web Order</h2>
    <div class="card rows">
      <div><span class="label">1. Order and pay in Mobile/Web Order as usual (meal plan or CaseCash).</span></div>
      <div><span class="label">2. Post a request here with your order number and a screenshot of the receipt QR.</span></div>
      <div><span class="label">3. A courier accepts, scans your QR at the locker and walks it over.</span></div>
      <div><span class="label">4. Read your 4-digit PIN to the courier at handoff, then tip them their fee.</span></div>
    </div>`;
}

function orderCard(o) {
  const who = o.role === 'courier' ? `For ${esc(o.requester?.name || '')}` : o.courier ? `Courier: ${esc(o.courier.name)}` : 'Waiting for a courier';
  return `<a class="order-card" href="#/order/${o.id}">
    <div class="top"><span class="route">${esc(o.venueName)} → ${esc(o.zoneName)}</span><span class="fee">${money(o.feeCents)}</span></div>
    <div class="small">${who} · ${ago(o.createdAt)}</div>
    <div class="badges">${statusBadge(o)}${o.source === 'mobile_order' ? `<span class="badge">Mobile Order ${esc(o.moOrderNumber)}</span>` : '<span class="badge">Courier buys</span>'}${o.moReady && o.status !== 'delivered' ? '<span class="badge green">Food ready</span>' : ''}</div>
    ${o.status !== 'cancelled' ? miniTrack(o) : ''}
  </a>`;
}

// ---------------------------------------------------------------- new request
async function renderNew() {
  const { venues, zones } = state.campus;
  const me = state.me;
  const d = state.draft || (state.draft = {
    source: 'mobile_order', venueId: venues[0].id, moPickup: venues[0].pickup, dropoffZone: me.defaultZone || zones[0].id,
    dropoffBuilding: me.defaultBuilding || '', feeCents: null, receiptImage: null,
  });

  const venueOptions = (list) => list.map((v) => `<option value="${v.id}" ${v.id === d.venueId ? 'selected' : ''}>${esc(v.name)}${v.verify ? ' (location to confirm)' : ''}</option>`).join('');
  const moVenues = venues.filter((v) => v.mobileOrder);

  view.innerHTML = `
    <h1>New delivery request</h1>
    <p class="sub">Couriers see the pickup spot, drop-off area and fee. Your order code, receipt and room only show to the courier who accepts.</p>
    <form id="newForm" novalidate>
      <div class="card pad">
        <label style="margin-top:0">How is the food being ordered?</label>
        <div class="seg">
          <button type="button" data-src="mobile_order" class="${d.source === 'mobile_order' ? 'on' : ''}"><strong>I ordered on Mobile/Web Order</strong><span>You pay with your meal plan; the courier just picks it up.</span></button>
          <button type="button" data-src="courier_buys" class="${d.source === 'courier_buys' ? 'on' : ''}"><strong>Courier buys it for me</strong><span>You pay the courier back for the food plus the fee.</span></button>
        </div>

        <label for="venueId">Pickup from</label>
        <select id="venueId">
          ${d.source === 'mobile_order' ? venueOptions(moVenues) : venueOptions(venues)}
          <option value="other" ${d.venueId === 'other' ? 'selected' : ''}>Somewhere else…</option>
        </select>
        <input id="venueOther" placeholder="Where?" value="${esc(d.venueOther || '')}" ${d.venueId === 'other' ? '' : 'hidden'} style="margin-top:8px">

        ${d.source === 'mobile_order' ? `
          <label for="moOrderNumber">Mobile/Web Order number</label>
          <input id="moOrderNumber" inputmode="numeric" placeholder="e.g. 137685163" value="${esc(d.moOrderNumber || '')}">
          <div class="hint">Shown on the order screen as "Order ######### Receipt". You can paste that whole line.</div>
          <div class="grid2">
            <div><label for="moPickup">Pickup method</label>
              <select id="moPickup"><option value="locker" ${d.moPickup === 'locker' ? 'selected' : ''}>Locker (QR code)</option><option value="counter" ${d.moPickup === 'counter' ? 'selected' : ''}>Counter (name on order)</option></select></div>
            <div><label for="pickupCode">Locker # / name on order <span class="opt">(optional)</span></label>
              <input id="pickupCode" value="${esc(d.pickupCode || '')}" placeholder="Locker 12"></div>
          </div>
          <label for="receipt">Receipt QR screenshot <span class="opt">(needed for lockers)</span></label>
          <input id="receipt" type="file" accept="image/png,image/jpeg,image/webp">
          <div class="hint">Open your order in Mobile/Web Order, tap the receipt, screenshot the QR. Only your courier can see it.</div>
          ${d.receiptImage ? `<img class="receipt-preview" src="${d.receiptImage}" alt="Receipt preview">` : ''}
          <label class="check"><input type="checkbox" id="moReady" ${d.moReady ? 'checked' : ''}> It already says <strong>Ready</strong></label>
          <label for="items">What's in the order <span class="opt">(optional)</span></label>
          <textarea id="items" placeholder="Helps the courier check the bag">${esc(d.items || '')}</textarea>
        ` : `
          <label for="items">What should they buy?</label>
          <textarea id="items" placeholder="1 large iced coffee, oat milk&#10;1 everything bagel with cream cheese">${esc(d.items || '')}</textarea>
          <label for="estCost">Estimated cost of the food ($)</label>
          <input id="estCost" type="number" min="0" step="0.25" inputmode="decimal" value="${d.estCostCents != null ? (d.estCostCents / 100).toFixed(2) : ''}">
          <div class="hint">You pay this back to the courier at handoff, on top of the fee.</div>
        `}
      </div>

      <div class="card pad">
        <label style="margin-top:0" for="dropoffZone">Deliver to</label>
        <select id="dropoffZone">${zones.map((z) => `<option value="${z.id}" ${z.id === d.dropoffZone ? 'selected' : ''}>${esc(z.name)}</option>`).join('')}</select>
        <label for="dropoffBuilding">Building and room</label>
        <input id="dropoffBuilding" value="${esc(d.dropoffBuilding || '')}" placeholder="Clarke Tower, room 512">
        <label for="dropoffNotes">Handoff notes <span class="opt">(optional)</span></label>
        <input id="dropoffNotes" value="${esc(d.dropoffNotes || '')}" placeholder="I'll meet you in the lobby">
        <label for="deliverBy">Deliver by <span class="opt">(optional)</span></label>
        <input id="deliverBy" type="time" value="${esc(d.deliverBy || '')}">
      </div>

      <div class="card pad">
        <label style="margin-top:0" for="fee">Courier fee ($)</label>
        <input id="fee" type="number" min="0" max="25" step="0.25" inputmode="decimal">
        <div class="hint" id="quote">Working out a fair fee…</div>
        <div class="chips" id="feeChips">${[200, 300, 400, 500].map((c) => `<button type="button" class="chip" data-c="${c}">${money(c)}</button>`).join('')}</div>
      </div>

      <button class="btn btn-block" type="submit" id="submitNew">Post request</button>
      <div class="error" id="newErr"></div>
    </form>`;

  const save = () => {
    const val = (id) => $('#' + id)?.value;
    Object.assign(d, {
      venueId: val('venueId'), venueOther: val('venueOther'), moOrderNumber: val('moOrderNumber') ?? d.moOrderNumber,
      moPickup: val('moPickup') ?? d.moPickup, pickupCode: val('pickupCode') ?? d.pickupCode, moReady: $('#moReady')?.checked ?? d.moReady,
      items: val('items'), dropoffZone: val('dropoffZone'), dropoffBuilding: val('dropoffBuilding'), dropoffNotes: val('dropoffNotes'),
      deliverBy: val('deliverBy'),
    });
    if ($('#estCost')) d.estCostCents = $('#estCost').value === '' ? null : Math.round(Number($('#estCost').value) * 100);
    if ($('#fee').value !== '') d.feeCents = Math.round(Number($('#fee').value) * 100);
  };

  $$('.seg button').forEach((b) => b.addEventListener('click', () => {
    save();
    d.source = b.dataset.src;
    if (d.source === 'mobile_order' && !moVenues.some((v) => v.id === d.venueId) && d.venueId !== 'other') d.venueId = moVenues[0].id;
    renderNew();
  }));

  const venueSel = $('#venueId');
  venueSel.addEventListener('change', () => {
    $('#venueOther').hidden = venueSel.value !== 'other';
    const v = venues.find((x) => x.id === venueSel.value);
    if (v && $('#moPickup')) $('#moPickup').value = v.pickup;
    updateQuote();
  });
  $('#dropoffZone').addEventListener('change', updateQuote);

  const orderNo = $('#moOrderNumber');
  if (orderNo) orderNo.addEventListener('input', () => {
    const m = /(\d{6,})/.exec(orderNo.value);
    if (m && m[1] !== orderNo.value) orderNo.value = m[1];
  });

  const receipt = $('#receipt');
  if (receipt) receipt.addEventListener('change', async () => {
    const file = receipt.files[0];
    if (!file) return;
    try {
      save();
      d.receiptImage = await shrinkImage(file);
      renderNew();
    } catch { toast('Could not read that image', 'err'); }
  });

  const fee = $('#fee');
  if (d.feeCents != null) fee.value = (d.feeCents / 100).toFixed(2);
  const syncChips = () => $$('#feeChips .chip').forEach((c) => c.classList.toggle('on', Math.round(Number(fee.value) * 100) === Number(c.dataset.c)));
  $$('#feeChips .chip').forEach((c) => c.addEventListener('click', () => { fee.value = (c.dataset.c / 100).toFixed(2); d.feeCents = Number(c.dataset.c); syncChips(); }));
  fee.addEventListener('input', () => { d.feeCents = Math.round(Number(fee.value) * 100); syncChips(); });

  async function updateQuote() {
    try {
      const q = await api('GET', `/api/quote?venue=${encodeURIComponent(venueSel.value)}&zone=${encodeURIComponent($('#dropoffZone').value)}`);
      $('#quote').textContent = q.walkMin ? `About a ${q.walkMin}-minute walk from pickup to drop-off. Suggested fee: ${money(q.suggestedFeeCents)}.` : `Suggested fee: ${money(q.suggestedFeeCents)}.`;
      if (d.feeCents == null) { fee.value = (q.suggestedFeeCents / 100).toFixed(2); }
      syncChips();
    } catch { $('#quote').textContent = ''; }
  }
  updateQuote();

  $('#newForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    save();
    const btn = $('#submitNew');
    btn.disabled = true; $('#newErr').textContent = '';
    try {
      const o = await api('POST', '/api/orders', {
        ...d,
        feeCents: Math.round(Number(fee.value || 0) * 100),
        estCostCents: d.estCostCents ?? 0,
        receiptImage: d.source === 'mobile_order' ? d.receiptImage : null,
      });
      if (d.source === 'mobile_order' && d.moPickup === 'locker' && !d.receiptImage) toast('Tip: add the receipt QR from the order screen so your courier can open the locker.');
      state.draft = null;
      location.hash = `#/order/${o.id}`;
    } catch (err) { $('#newErr').textContent = err.message; btn.disabled = false; }
  });
}

async function shrinkImage(file) {
  const img = await createImageBitmap(file);
  const scale = Math.min(1, 1100 / Math.max(img.width, img.height));
  const c = document.createElement('canvas');
  c.width = Math.round(img.width * scale); c.height = Math.round(img.height * scale);
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
  ctx.drawImage(img, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', 0.9);
}

// ---------------------------------------------------------------- order detail
async function renderOrder(id) {
  const my = navSeq;
  const o = await api('GET', `/api/orders/${id}`);
  if (isStale(my)) return;
  const [title, subtitle] = headline(o);
  const isReq = o.role === 'requester';
  const isCour = o.role === 'courier';
  const other = isReq ? o.courier : o.requester;
  const live = !['delivered', 'cancelled'].includes(o.status);

  const infoRows = [
    o.source === 'mobile_order' ? ['Mobile/Web Order', `#${esc(o.moOrderNumber)} · ${o.moPickup === 'locker' ? 'locker pickup' : 'counter pickup'}`] : ['Courier buys', `about ${money(o.estCostCents)} of food`],
    o.items ? ['Items', esc(o.items).replace(/\n/g, '<br>')] : null,
    ['Pickup', esc(o.venueName)],
    ['Drop-off', esc(o.zoneName) + (o.dropoffBuilding ? `<br>${esc(o.dropoffBuilding)}` : '')],
    o.dropoffNotes ? ['Notes', esc(o.dropoffNotes)] : null,
    o.deliverBy ? ['Deliver by', esc(o.deliverBy)] : null,
    ['Courier fee', `<span class="fee">${money(o.feeCents)}</span>`],
    o.walkMin ? ['Walk', `~${o.walkMin} min pickup → drop-off`] : null,
  ].filter(Boolean);

  view.innerHTML = `
    <div class="card">
      <div class="big-status">${esc(title)}</div>
      <p class="sub center">${esc(subtitle)}</p>
      ${o.status === 'cancelled' ? '' : tracker(o)}
      ${o.source === 'mobile_order' && live ? `<div class="pad" style="padding-bottom:0">${o.moReady ? '<div class="notice green">Mobile/Web Order says the food is <strong>ready</strong>.</div>' : '<div class="notice amber">Food is still being prepared in Mobile/Web Order.</div>'}</div>` : ''}
      <div class="pad" id="actionsBox"></div>
    </div>

    ${isCour && live ? pickupBox(o) : ''}

    <h2>Details</h2>
    <div class="card rows">${infoRows.map(([k, v]) => `<div><span class="label">${k}</span><span class="value">${v}</span></div>`).join('')}</div>

    ${other ? `<h2>${isReq ? 'Your courier' : 'Requester'}</h2>
      <div class="card rows">
        <div><span class="label"><strong>${esc(other.name)}</strong><br><span class="small">${ratingText(other.rating)} · ${other.deliveries} deliveries${isReq ? ' · ' + esc(other.vehicle) : ''}</span></span>
          ${other.phone ? `<a class="btn btn-small btn-light" href="tel:${esc(other.phone)}">Call</a>` : ''}</div>
        ${isReq && other.payHandle ? `<div><span class="label">Pay the fee to</span><span class="value">${esc(other.payHandle)}</span></div>` : ''}
      </div>` : ''}

    ${o.messages && o.courier ? `<h2>Chat</h2>
      <div class="card"><div class="chat" id="chat">${o.messages.length ? o.messages.map((m) => `<div class="msg ${m.system ? 'sys' : m.userId === state.me.id ? 'mine' : ''}">${esc(m.body)}<div class="t">${timeOf(m.createdAt)}</div></div>`).join('') : '<div class="small center">Say hi.</div>'}</div>
      ${o.status !== 'cancelled' ? `<form class="chat-form" id="chatForm"><input id="chatInput" placeholder="Message" autocomplete="off" maxlength="500"><button class="btn btn-small">Send</button></form>` : ''}</div>` : ''}

    ${o.status === 'delivered' && (isReq || isCour) ? rateBox(o) : ''}
    ${isReq || isCour ? `<p class="center"><button class="btn btn-ghost btn-small" id="reportBtn">Report a problem</button></p>` : ''}
  `;

  const chat = $('#chat');
  if (chat) chat.scrollTop = chat.scrollHeight;
  const chatForm = $('#chatForm');
  if (chatForm) chatForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const input = $('#chatInput');
    if (!input.value.trim()) return;
    try { await api('POST', `/api/orders/${o.id}/messages`, { body: input.value }); input.value = ''; await refresh(); } catch (err) { toast(err.message, 'err'); }
  });

  // actions per role and status
  const box = $('#actionsBox');
  const post = (path, body) => api('POST', `/api/orders/${o.id}/${path}`, body).then(() => refresh());
  const buttons = [];
  if (isReq) {
    if (live) box.innerHTML += `<div class="small center">Handoff PIN: read it to your courier when they arrive</div><div class="pin">${esc(o.handoffPin)}</div>`;
    if (o.source === 'mobile_order' && live && !o.moReady) buttons.push(['btn-light', 'Mobile Order says Ready', () => post('ready', { ready: true })]);
    if (['picked_up', 'arrived'].includes(o.status)) buttons.push(['btn-green', 'I got it', () => post('deliver', {})]);
    if (['open', 'accepted'].includes(o.status)) buttons.push(['btn-danger', 'Cancel request', async () => {
      const reason = prompt('Cancel this request? Optional: tell the courier why.');
      if (reason === null) return;
      await post('cancel', { reason });
    }]);
  } else if (isCour) {
    if (o.status === 'accepted') {
      buttons.push(['btn-green', "I've picked it up", () => post('pickup')]);
      buttons.push(['btn-ghost', 'Hand job back', async () => { if (confirm('Hand this job back to the board?')) { await post('release'); location.hash = '#/deliver'; } }]);
    }
    if (o.status === 'picked_up') buttons.push(['btn-light', "I'm at the drop-off", () => post('arrive')]);
    if (['picked_up', 'arrived'].includes(o.status)) {
      box.innerHTML += `<label for="pinInput">Requester's 4-digit PIN</label><input id="pinInput" inputmode="numeric" maxlength="4" placeholder="••••">`;
      buttons.push(['btn-green', 'Confirm delivery', () => post('deliver', { pin: $('#pinInput').value })]);
    }
  } else if (o.status === 'open') {
    box.innerHTML += `<div class="notice navy">Accept to see the order number, receipt QR and exact room.</div>`;
    buttons.push(['', `Accept for ${money(o.feeCents)}`, async () => { await api('POST', `/api/orders/${o.id}/accept`); await refresh(); }]);
  }
  if (buttons.length) {
    const wrap = document.createElement('div');
    wrap.className = 'actions';
    for (const [cls, label, fn] of buttons) {
      const b = document.createElement('button');
      b.className = `btn ${cls}`; b.textContent = label;
      act(b, fn); wrap.append(b);
    }
    box.append(wrap);
  }
  if (!box.innerHTML) box.remove();

  const rb = $('#reportBtn');
  if (rb) act(rb, async () => {
    const text = prompt('What went wrong? This goes to the CaseDelivered team, not the other person.');
    if (!text) return;
    await api('POST', `/api/orders/${o.id}/report`, { body: text });
    toast('Report sent. Thanks for flagging it.');
  });

  const stars = $('#stars');
  if (stars) {
    let chosen = 0;
    $$('#stars button').forEach((b) => b.addEventListener('click', () => {
      chosen = Number(b.dataset.s);
      $$('#stars button').forEach((x) => x.classList.toggle('on', Number(x.dataset.s) <= chosen));
    }));
    act($('#rateBtn'), async () => {
      if (!chosen) throw new Error('Pick 1 to 5 stars');
      await api('POST', `/api/orders/${o.id}/rate`, { stars: chosen, comment: $('#rateComment').value });
      toast('Thanks for the rating!');
      await refresh();
    });
  }
}

function pickupBox(o) {
  if (o.source === 'mobile_order') {
    return `<h2>Pickup</h2><div class="card pad"><div class="pickup-box">
      <strong>${esc(o.venueName)}</strong> · Order <strong>#${esc(o.moOrderNumber)}</strong><br>
      ${o.moPickup === 'locker' ? 'Locker pickup: scan this QR at the locker screen.' : 'Counter pickup: give the order number and name.'}
      ${o.pickupCode ? `<br>Locker / name: <strong>${esc(o.pickupCode)}</strong>` : ''}
      ${o.hasReceipt ? `<img src="/api/orders/${o.id}/receipt" alt="Mobile/Web Order receipt QR">` : '<div class="notice amber" style="margin-top:10px">No receipt QR was attached. Message the requester for it.</div>'}
    </div><div class="hint">Turn your screen brightness up before scanning.</div></div>`;
  }
  return `<h2>Shopping list</h2><div class="card pad"><div class="pickup-box">
    <strong>${esc(o.venueName)}</strong><br>${esc(o.items).replace(/\n/g, '<br>')}<br><span class="small">Expected about ${money(o.estCostCents)}. Keep the receipt; the requester pays you back at handoff.</span>
  </div></div>`;
}

function rateBox(o) {
  if (o.myRating) return `<h2>Your rating</h2><div class="card pad center"><div class="stars">${[1, 2, 3, 4, 5].map((s) => `<button class="${s <= o.myRating.stars ? 'on' : ''}" disabled>★</button>`).join('')}</div>${o.myRating.comment ? `<p class="small">"${esc(o.myRating.comment)}"</p>` : ''}</div>`;
  return `<h2>Rate ${o.role === 'requester' ? 'your courier' : 'the requester'}</h2>
    <div class="card pad">
      <div class="stars" id="stars">${[1, 2, 3, 4, 5].map((s) => `<button type="button" data-s="${s}" aria-label="${s} stars">★</button>`).join('')}</div>
      <input id="rateComment" placeholder="Anything to add? (optional)" maxlength="300" style="margin-top:10px">
      <button class="btn btn-block" id="rateBtn">Submit rating</button>
    </div>`;
}

// ---------------------------------------------------------------- deliver (courier board)
async function renderDeliver() {
  const my = navSeq;
  const [board, all] = await Promise.all([api('GET', '/api/board'), api('GET', '/api/orders')]);
  if (isStale(my)) return;
  const myJobs = all.filter((o) => o.role === 'courier' && !['delivered', 'cancelled'].includes(o.status));
  const { zones } = state.campus;
  const myVenues = new Set(myJobs.map((j) => j.venueId));
  const byVenue = {};
  for (const j of board.jobs) (byVenue[j.venueId] ||= []).push(j);

  view.innerHTML = `
    <div class="card pad">
      <div style="display:flex;align-items:center;gap:12px">
        <div style="flex:1"><strong>${board.onDuty ? "You're on duty" : 'Off duty'}</strong>
          <div class="small">${board.onDuty ? 'You get live alerts for new requests.' : 'Go on duty to get alerts when someone needs a delivery.'}</div></div>
        <label class="switch" aria-label="On duty"><input type="checkbox" id="dutyToggle" ${board.onDuty ? 'checked' : ''}><span></span></label>
      </div>
      <label for="dutyZone">I'm near</label>
      <select id="dutyZone">${zones.map((z) => `<option value="${z.id}" ${z.id === (board.dutyZone || state.me.defaultZone) ? 'selected' : ''}>${esc(z.name)}</option>`).join('')}</select>
    </div>

    ${myJobs.length ? `<h2>Your active deliveries (${board.active}/${board.maxActive})</h2><div class="card">${myJobs.map(orderCard).join('')}</div>` : ''}

    <h2>Open requests (${board.jobs.length})</h2>
    <div class="card">${board.jobs.length ? board.jobs.map((j) => jobCard(j, myVenues, byVenue, board.active >= board.maxActive)).join('') : '<div class="empty">No open requests right now. Stay on duty and we\'ll ping you.</div>'}</div>
    <p class="small center">Sorted by fee per minute of walking from where you are.</p>`;

  const toggle = $('#dutyToggle');
  const zoneSel = $('#dutyZone');
  const setDuty = async () => {
    state.me = await api('POST', '/api/duty', { on: toggle.checked, zone: zoneSel.value });
    if (toggle.checked && 'Notification' in window && Notification.permission === 'default') Notification.requestPermission();
    await refresh();
  };
  toggle.addEventListener('change', () => setDuty().catch((e) => toast(e.message, 'err')));
  zoneSel.addEventListener('change', () => setDuty().catch((e) => toast(e.message, 'err')));

  $$('[data-accept]').forEach((b) => act(b, async () => {
    const o = await api('POST', `/api/orders/${b.dataset.accept}/accept`);
    toast('Accepted. Pickup details unlocked.');
    location.hash = `#/order/${o.id}`;
  }));
}

function jobCard(j, myVenues, byVenue, full) {
  const sameRun = myVenues.has(j.venueId);
  const cluster = byVenue[j.venueId].length;
  return `<div class="order-card">
    <div class="top"><span class="route">${esc(j.venueName)} → ${esc(j.zoneName)}</span><span class="fee fee-big">${money(j.feeCents)}</span></div>
    <div class="small">${esc(j.requester?.name || '')} (${ratingText(j.requester?.rating)}) · posted ${ago(j.createdAt)}${j.deliverBy ? ` · by ${esc(j.deliverBy)}` : ''}</div>
    <div class="badges">
      ${j.source === 'mobile_order' ? `<span class="badge">Mobile Order · ${j.moPickup === 'locker' ? 'locker' : 'counter'}</span>` : `<span class="badge amber">Courier buys ~${money(j.estCostCents)}</span>`}
      ${j.source === 'mobile_order' ? (j.moReady ? '<span class="badge green">Ready now</span>' : '<span class="badge">Still preparing</span>') : ''}
      ${j.totalMin ? `<span class="badge">~${j.totalMin} min total</span>` : ''}
      ${sameRun ? '<span class="badge green">Same pickup as your current job</span>' : cluster > 1 ? `<span class="badge">${cluster} requests from here</span>` : ''}
    </div>
    ${j.items ? `<div class="small" style="margin-top:6px">${esc(j.items)}</div>` : ''}
    <div class="job-actions">
      <button class="btn btn-small" data-accept="${j.id}" ${full ? 'disabled' : ''}>Accept</button>
      <a class="btn btn-small btn-light" href="#/order/${j.id}">Details</a>
    </div>
  </div>`;
}

// ---------------------------------------------------------------- profile
async function renderProfile() {
  const my = navSeq;
  state.me = await api('GET', '/api/me');
  if (isStale(my)) return;
  const m = state.me;
  const { zones } = state.campus;
  view.innerHTML = `
    <h1>${esc(m.name)}</h1>
    <p class="sub">${esc(m.email)}</p>
    <div class="card stats">
      <div><strong>${m.stats.delivered}</strong><span>Delivered</span></div>
      <div><strong>${m.stats.received}</strong><span>Received</span></div>
      <div><strong>${money(m.stats.earnedCents)}</strong><span>Fees earned</span></div>
      <div><strong>${m.rating.avg ?? '–'}</strong><span>Rating (${m.rating.count})</span></div>
    </div>
    <form id="profileForm">
      <h2>You</h2>
      <div class="card pad">
        <label for="pName" style="margin-top:0">Name</label><input id="pName" value="${esc(m.name)}" maxlength="80">
        <label for="pPhone">Phone <span class="opt">(shared only with your courier or requester)</span></label><input id="pPhone" type="tel" value="${esc(m.phone)}" maxlength="30">
        <label for="pPay">Payment handle <span class="opt">(Venmo, Zelle…)</span></label><input id="pPay" value="${esc(m.payHandle)}" placeholder="@your-handle" maxlength="60">
        <div class="hint">Shown to people you deliver for, so they can send your fee.</div>
      </div>
      <h2>Where you live</h2>
      <div class="card pad">
        <label for="pZone" style="margin-top:0">Area</label>
        <select id="pZone"><option value="">Choose…</option>${zones.map((z) => `<option value="${z.id}" ${z.id === m.defaultZone ? 'selected' : ''}>${esc(z.name)}</option>`).join('')}</select>
        <label for="pBuilding">Building and room</label><input id="pBuilding" value="${esc(m.defaultBuilding)}" maxlength="80">
      </div>
      <h2>As a courier</h2>
      <div class="card pad">
        <label for="pVehicle" style="margin-top:0">How you get around</label>
        <select id="pVehicle">${['walk', 'bike', 'scooter', 'car'].map((v) => `<option ${v === m.courierVehicle ? 'selected' : ''}>${v}</option>`).join('')}</select>
        <label for="pBio">Short bio <span class="opt">(optional)</span></label><input id="pBio" value="${esc(m.courierBio)}" maxlength="200" placeholder="Usually around Tink between classes">
      </div>
      <button class="btn btn-block" id="saveProfile">Save profile</button>
    </form>
    <button class="btn btn-block btn-light" id="logoutBtn">Log out</button>
    <h2>Safety</h2>
    <div class="card rows">
      <div><span class="label">Meet in lobbies and public spaces, not inside rooms.</span></div>
      <div><span class="label">Couriers only finish a delivery with the requester's PIN.</span></div>
      <div><span class="label">Never share your meal plan login or ID card. The receipt QR is enough.</span></div>
    </div>`;

  act($('#saveProfile'), async () => {
    state.me = await api('PATCH', '/api/me', {
      name: $('#pName').value, phone: $('#pPhone').value, payHandle: $('#pPay').value,
      defaultZone: $('#pZone').value, defaultBuilding: $('#pBuilding').value,
      courierVehicle: $('#pVehicle').value, courierBio: $('#pBio').value,
    });
    toast('Profile saved');
  });
  act($('#logoutBtn'), async () => {
    await api('POST', '/api/auth/logout');
    state.me = null; state.events?.close(); state.events = null;
    location.hash = '#/login';
  });
}

// ---------------------------------------------------------------- boot
async function boot() {
  state.campus ||= await api('GET', '/api/campus');
  try { state.me = await api('GET', '/api/me'); } catch { state.me = null; }
  if (state.me) {
    connectEvents();
    if (location.hash === '#/login') { location.hash = '#/'; return; }
  }
  await router();
}
boot();
