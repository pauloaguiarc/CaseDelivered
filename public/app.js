// CaseDelivered client: hash-routed single-page app, no build step.
// Layout: bottom tab bar on phones, sidebar on screens 900px and wider (see styles.css).

const $ = (sel, el = document) => el.querySelector(sel);
const $$ = (sel, el = document) => [...el.querySelectorAll(sel)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const money = (c) => '$' + (Number(c || 0) / 100).toFixed(2);
const view = $('#view');
const ACTIVE = ['accepted', 'picked_up', 'arrived'];
const LIVE = ['open', ...ACTIVE];

const state = { me: null, campus: null, events: null, draft: null, order: null, installPrompt: null };

// ---------------------------------------------------------------- icons (stroke, 24px grid)
const P = {
  list: '<path d="M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01"/>',
  bike: '<circle cx="5.5" cy="17" r="3.5"/><circle cx="18.5" cy="17" r="3.5"/><path d="M5.5 17l4-8h5l4 8M9.5 9L8 6H6m8.5 3L12 17"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  trophy: '<path d="M8 21h8M12 17v4M7 4h10v5a5 5 0 0 1-10 0zM7 6H4v1a3 3 0 0 0 3 3M17 6h3v1a3 3 0 0 1-3 3"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21c1.5-4 4.5-6 8-6s6.5 2 8 6"/>',
  receipt: '<path d="M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6M9 16h3"/>',
  bag: '<path d="M5 8h14l-1.2 12.2a1 1 0 0 1-1 .8H7.2a1 1 0 0 1-1-.8zM9 8V6a3 3 0 0 1 6 0v2"/>',
  check: '<circle cx="12" cy="12" r="9"/><path d="M8 12.5l3 3 5-6"/>',
  pin: '<path d="M12 21s-7-6.2-7-12a7 7 0 0 1 14 0c0 5.8-7 12-7 12z"/><circle cx="12" cy="9" r="2.5"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  lock: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>',
  phone: '<path d="M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2"/>',
  shield: '<path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z"/><path d="M9 12l2 2 4-4"/>',
  alert: '<path d="M12 3l10 18H2zM12 10v4M12 17.5h.01"/>',
  star: '<path d="M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9z"/>',
  qr: '<path d="M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h2v2h-2zM18 14h2M14 18h2v2M18 18h2v2"/>',
  cart: '<path d="M3 4h2l2.4 11h10.2L20 7H6.2M9 20h.01M17 20h.01"/>',
  nav: '<path d="M12 2l7 19-7-4-7 4z"/>',
  download: '<path d="M12 4v11M7 10l5 5 5-5M5 20h14"/>',
  chat: '<path d="M4 5h16v11H8l-4 4z"/>',
  logout: '<path d="M15 4h4v16h-4M10 8l-4 4 4 4M6 12h10"/>',
  home: '<path d="M4 11l8-7 8 7M6 9.5V20h12V9.5"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4"/>',
  chev: '<path d="M9 6l6 6-6 6"/>',
  down: '<path d="M6 9l6 6 6-6"/>',
};
const icon = (name, cls = '') => `<svg class="i ${cls}" viewBox="0 0 24 24" aria-hidden="true">${P[name] || ''}</svg>`;

// ---------------------------------------------------------------- api + feedback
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
  setTimeout(() => el.remove(), 4200);
}

/** Wire a button: disable while running, toast errors. */
function act(btn, fn) {
  if (!btn) return;
  btn.addEventListener('click', async (e) => {
    e.preventDefault();
    btn.disabled = true;
    try { await fn(); } catch (err) { toast(err.message, 'err'); } finally { btn.disabled = false; }
  });
}

// ---------------------------------------------------------------- formatting
const tsDate = (sqlTs) => new Date(sqlTs.replace(' ', 'T') + 'Z');
const timeOf = (sqlTs) => (sqlTs ? tsDate(sqlTs).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : '');
function ago(sqlTs) {
  const mins = Math.round((Date.now() - tsDate(sqlTs)) / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins} min ago`;
  if (mins < 1440) return `${Math.round(mins / 60)} h ago`;
  return tsDate(sqlTs).toLocaleDateString([], { month: 'short', day: 'numeric' });
}
const mmss = (ms) => { const s = Math.max(0, Math.round(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
const initials = (name) => String(name || '?').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join('');
const ratingText = (r) => (r?.avg ? `★ ${r.avg}` : 'New');
const levelPill = (level) => (level ? `<span class="level ${esc(level)}">${esc(level)}</span>` : '');

// Same walking model as the server (server/campus.js), for estimates on the client.
const rad = (d) => (d * Math.PI) / 180;
function metres(a, b) {
  const h = Math.sin(rad(b.lat - a.lat) / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lng - a.lng) / 2) ** 2;
  return 2 * 6371000 * Math.asin(Math.sqrt(h));
}
const walkMins = (a, b) => (a && b ? Math.max(1, Math.round((metres(a, b) * 1.3) / 80)) : null);
const suggestFee = (min) => Math.max(200, Math.round((150 + 25 * (min || 0)) / 25) * 25);
const zoneOf = (id) => state.campus.zones.find((z) => z.id === id);
const clockIn = (min) => new Date(Date.now() + min * 60000).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
const KIND = { coffee: '☕', pizza: '🍕', burger: '🍔', taco: '🌮', ramen: '🍜', sushi: '🍣', sandwich: '🥪', chicken: '🍗', indian: '🍛', bowls: '🥗', bakery: '🥐', market: '🛒', diner: '🍳', dining: '🍽️' };

const AREA_COLORS = {
  'North Campus': '#2563eb', 'Central Campus': '#7c3aed', 'Main Quad': '#0d9488', 'South Campus': '#ea580c',
  'Health Sciences': '#db2777', 'West Campus': '#65a30d', 'Kelvin Smith Library': '#475569',
};
const venueOf = (id) => state.campus.venues.find((v) => v.id === id);
function venueBadge(venueId, name) {
  const v = venueOf(venueId);
  const words = String(name || v?.name || '?').replace(/\(.*?\)|@.*$/g, '').split(/\s+/).filter((w) => w && !/^(the|by|at|&)$/i.test(w));
  const txt = words.length > 1 ? words[0][0] + words[1][0] : (words[0] || '?').slice(0, 2);
  return `<div class="venue-badge" style="background:${AREA_COLORS[v?.area] || '#64748b'}">${esc(txt.toUpperCase())}</div>`;
}

// ---------------------------------------------------------------- order status helpers
const STEPS = [
  { label: 'Requested', icon: 'receipt' },
  { label: 'Accepted', icon: 'user' },
  { label: 'Picked up', icon: 'bag' },
  { label: 'Delivered', icon: 'check' },
];
const stepIndex = (s) => ({ open: 0, accepted: 1, picked_up: 2, arrived: 2, delivered: 3 }[s] ?? 0);

const miniTrack = (o) => `<div class="mini-track">${STEPS.map((_, i) => `<span class="${i <= stepIndex(o.status) ? 'on' : ''}"></span>`).join('')}</div>`;

function headline(o) {
  const c = o.role === 'courier';
  switch (o.status) {
    case 'open': return o.role === 'requester' ? ['Waiting', 'Finding a courier'] : ['Open request', 'Accept to unlock pickup details'];
    case 'accepted': return c ? ['Go to pickup', o.venueName] : ['Courier on the way', `Heading to ${o.venueName}`];
    case 'picked_up': return c ? ['Deliver now', o.dropoffBuilding || o.zoneName] : ['On the way to you', o.walkMin ? `About ${o.walkMin} min away` : ''];
    case 'arrived': return c ? ['At the drop-off', 'Ask for the 4-digit PIN'] : ['Your courier is here', 'Meet them and read out your PIN'];
    case 'delivered': return ['Delivered', o.deliveredAt ? `at ${timeOf(o.deliveredAt)}` : ''];
    case 'cancelled': return ['Cancelled', o.cancelReason || ''];
    case 'no_show': return ['No-show', 'The courier waited at the drop-off'];
    default: return [o.status, ''];
  }
}
function statusBadge(o) {
  const map = { open: ['Waiting', 'amber'], accepted: ['Accepted', ''], picked_up: ['On the way', ''], arrived: ['At drop-off', 'green'], delivered: ['Delivered', 'green'], cancelled: ['Cancelled', 'red'], no_show: ['No-show', 'red'] };
  const [t, c] = map[o.status] || [o.status, ''];
  return `<span class="badge ${c}">${t}</span>`;
}
function lockerChip(o) {
  if (o.source !== 'mobile_order' || !o.moReadyAt || !o.lockerHoldMin || !['open', 'accepted'].includes(o.status)) return '';
  return `<span class="badge orange" data-deadline="${o.moReadyAt + o.lockerHoldMin * 60000}" data-kind="locker-chip">${icon('lock')} …</span>`;
}

/** Four-segment progress bar; the current segment animates while the order is live. */
function segbar(o) {
  const p = { open: 0, accepted: 1, picked_up: 2, arrived: 3, delivered: 4 }[o.status];
  if (p == null) return '';
  return `<div class="segbar">${[0, 1, 2, 3].map((i) => `<span class="${i < p ? 'done' : i === p ? 'now' : ''}"></span>`).join('')}</div>`;
}
/** Minutes until the food reaches the drop-off, from the courier's live position when there is one. */
function eta(o) {
  const v = venueOf(o.venueId), z = zoneOf(o.dropoffZone), c = o.courierLocation;
  if (o.status === 'accepted') return c && v && z ? walkMins(c, v) + walkMins(v, z) + 2 : null;
  if (o.status === 'picked_up') {
    if (c && z) return walkMins(c, z);
    if (o.pickedAt && o.walkMin) return Math.max(1, o.walkMin - Math.round((Date.now() - tsDate(o.pickedAt)) / 60000));
    return o.walkMin || null;
  }
  return null;
}

// ---------------------------------------------------------------- campus map (schematic, no tiles)
// Area-level points from the server, projected onto a flat SVG. It shows where things are relative
// to each other; it is not a street map.
function campusMap({ venue, zone, courier, jobs = [], me, height = 300, width = null }) {
  const H = height;
  const zones = state.campus.zones;
  const usesWest = [venue, zone, ...jobs.map((j) => j.venue)].some((p) => p && p.lng < -81.615);
  const ctx = zones.filter((z) => usesWest || z.id !== 'hec');
  // With a route, zoom to it (at least ~700 m across); otherwise show the whole campus.
  const focus = [venue, zone, courier].filter(Boolean);
  const pts = focus.length ? focus : [...ctx, me, ...jobs.map((j) => j.venue)].filter(Boolean);
  const k = Math.cos((41.507 * Math.PI) / 180);
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const p of pts) {
    const x = p.lng * k, y = -p.lat;
    minX = Math.min(minX, x); maxX = Math.max(maxX, x); minY = Math.min(minY, y); maxY = Math.max(maxY, y);
  }
  const padX = (maxX - minX) * 0.14 + 0.0006, padY = (maxY - minY) * 0.2 + 0.0006;
  minX -= padX; maxX += padX; minY -= padY; maxY += padY;
  if (focus.length) {
    const grow = (lo, hi, min) => { const c = (lo + hi) / 2, h = Math.max(hi - lo, min) / 2; return [c - h, c + h]; };
    [minY, maxY] = grow(minY, maxY, 0.0065);
    [minX, maxX] = grow(minX, maxX, 0.0065 * k * 1.6);
  }
  // Campus runs north-south: size the canvas to the data so it isn't squashed into a strip.
  const W = width || Math.round(Math.max(H * 1.05, Math.min(H * 1.9, (H * (maxX - minX)) / (maxY - minY))));
  const TOP = 56, BOTTOM = 34, SIDE = 40; // room for pins and their labels
  const s = Math.min((W - 2 * SIDE) / (maxX - minX), (H - TOP - BOTTOM) / (maxY - minY));
  const ox = (W - (maxX - minX) * s) / 2, oy = TOP + (H - TOP - BOTTOM - (maxY - minY) * s) / 2;
  const pr = (p) => [ox + (p.lng * k - minX) * s, oy + (-p.lat - minY) * s];
  const mPerPx = 111320 / s;

  let out = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Campus map">
    <defs><pattern id="g" width="32" height="32" patternUnits="userSpaceOnUse"><path d="M32 0H0V32" fill="none" stroke="currentColor" stroke-opacity=".07"/></pattern></defs>
    <rect width="${W}" height="${H}" fill="url(#g)" style="color:var(--ink)"/><!--ctx-->`;
  // Labels are placed in priority order; one that would overlap an earlier label is skipped.
  const placed = [];
  const fits = (x, y, text, size) => {
    const w = text.length * size * 0.56, h = size + 2;
    const box = [x - w / 2, y - h, x + w / 2, y + 2];
    if (placed.some((b) => box[0] < b[2] && box[2] > b[0] && box[1] < b[3] && box[3] > b[1])) return false;
    placed.push(box);
    return true;
  };
  const label = (x, y, text, size = 11, weight = 600, color = 'var(--muted)', force = false) =>
    !fits(x, y, text, size) && !force ? '' : `<text x="${x}" y="${y}" text-anchor="middle" font-size="${size}" font-weight="${weight}" fill="${color}" paint-order="stroke" stroke="var(--card)" stroke-width="3" stroke-linejoin="round">${esc(text)}</text>`;
  const ctxDots = [];
  const ctxLabels = () => ctx.filter((z) => !(zone && z.id === zone.id)).map((z) => {
    const [x, y] = pr(z);
    ctxDots.push(`<circle cx="${x}" cy="${y}" r="4" fill="var(--muted)" opacity=".45"/>`);
    return label(x, y - 9, z.name);
  }).join('');
  if (venue && zone) {
    const [x1, y1] = pr(venue), [x2, y2] = pr(zone);
    out += `<path d="M${x1} ${y1} L${x2} ${y2}" stroke="var(--navy-2)" stroke-width="3" stroke-dasharray="2 8" stroke-linecap="round" fill="none" opacity=".8"/>`;
  }
  for (const j of jobs) {
    const [x, y] = pr(j.venue);
    out += `<circle cx="${x}" cy="${y}" r="${12 + Math.min(j.count, 5) * 2}" fill="var(--accent)" opacity=".92"/>
      <text x="${x}" y="${y + 4.5}" text-anchor="middle" font-size="13" font-weight="800" fill="#fff">${j.count}</text>${label(x, y + 32, j.venue.name, 11, 700, 'var(--ink-2)', true)}`;
  }
  const pinAt = (p, color, text, above, dx = 0) => {
    const [x0, y] = pr(p);
    const x = x0 + dx;
    return `<path d="M${x} ${y} c-9 -12 -12 -16 -12 -21 a12 12 0 0 1 24 0 c0 5 -3 9 -12 21z" fill="${color}" stroke="#fff" stroke-width="2"/>
      <circle cx="${x}" cy="${y - 21}" r="4.5" fill="#fff"/>${label(x, above ? y - 40 : y + 17, text, 12, 700, 'var(--ink)', true)}`;
  };
  // If pickup and drop-off are practically the same spot, nudge the pins apart sideways.
  const close = venue && zone && Math.hypot(pr(venue)[0] - pr(zone)[0], pr(venue)[1] - pr(zone)[1]) < 26;
  if (venue) out += pinAt(venue, 'var(--accent)', venue.name, true, close ? -14 : 0);
  if (zone) out += pinAt(zone, 'var(--navy)', zone.name, false, close ? 14 : 0);
  const context = ctxLabels();
  out = out.replace('<!--ctx-->', ctxDots.join('')) + context;
  const dot = (p, color) => {
    const [x, y] = pr(p);
    const acc = Math.min(60, (p.accuracy || 0) / mPerPx);
    return `${acc > 8 ? `<circle cx="${x}" cy="${y}" r="${acc}" fill="${color}" opacity=".12"/>` : ''}
      <circle class="pulse" cx="${x}" cy="${y}" r="9" fill="${color}"/>
      <circle cx="${x}" cy="${y}" r="7" fill="${color}" stroke="#fff" stroke-width="2.5"/>`;
  };
  if (me) out += dot(me, '#2b7bc0');
  if (courier) out += dot(courier, 'var(--green)');
  return out + '</svg>';
}

// ---------------------------------------------------------------- maps: Google Maps when a key is set, else the schematic SVG
// A screen puts a placeholder in its HTML (mapSlot) and hydrateMaps() fills it after rendering.
// Google maps are kept per key and moved into the new placeholder when a screen re-renders, so a
// live update doesn't reload the map (every new map counts as a load on Google's bill).
const maps = { status: 'idle', loading: null, pool: new Map(), specs: new Map() };

function mapSlot(key, spec) {
  maps.specs.set(key, spec);
  return `<div class="map-slot" data-map="${esc(key)}"></div>`;
}

function loadGoogleMaps() {
  if (maps.loading) return maps.loading;
  maps.status = 'loading';
  maps.loading = new Promise((resolve, reject) => {
    window.gm_authFailure = () => mapsFailed('Google rejected the Maps API key');
    window.__cdMapsReady = resolve;
    const s = document.createElement('script');
    s.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(state.campus.maps.key)}&v=weekly&loading=async&libraries=marker&callback=__cdMapsReady`;
    s.async = true;
    s.onerror = () => reject(new Error('Google Maps did not load'));
    document.head.append(s);
  }).then(() => { if (maps.status !== 'failed') maps.status = 'ready'; }, (e) => mapsFailed(e.message));
  return maps.loading;
}
function mapsFailed(why) {
  if (maps.status === 'failed') return;
  console.warn('[maps] using the built-in campus map instead:', why);
  maps.status = 'failed';
  maps.pool.clear();
  hydrateMaps();
}

async function hydrateMaps() {
  if (!$$('.map-slot').length) return;
  const google = !!state.campus.maps && maps.status !== 'failed';
  if (google && maps.status !== 'ready') {
    for (const el of $$('.map-slot')) if (!el.firstChild) el.classList.add('g', 'loading');
    await loadGoogleMaps();
    if (maps.status === 'ready') hydrateMaps();
    return;
  }
  for (const el of $$('.map-slot')) {
    const spec = maps.specs.get(el.dataset.map);
    if (!spec) continue;
    if (google) attachGoogleMap(el, el.dataset.map, spec);
    else { el.classList.remove('g', 'loading'); el.innerHTML = campusMap(spec); }
  }
}

const ll = (p) => ({ lat: p.lat, lng: p.lng });
function attachGoogleMap(el, key, spec) {
  let m = maps.pool.get(key);
  if (!m) {
    const div = document.createElement('div');
    div.className = 'gmap';
    const b = state.campus.bounds;
    const opts = {
      mapId: state.campus.maps.mapId,
      center: { lat: (b.north + b.south) / 2, lng: (b.east + b.west) / 2 }, zoom: 15, minZoom: 14,
      restriction: { latLngBounds: b, strictBounds: false },
      disableDefaultUI: true, zoomControl: true, clickableIcons: false, gestureHandling: 'cooperative',
    };
    if (google.maps.ColorScheme) opts.colorScheme = google.maps.ColorScheme.FOLLOW_SYSTEM;
    m = { div, map: new google.maps.Map(div, opts), overlays: [], fitKey: null };
    maps.pool.set(key, m);
    if (maps.pool.size > 4) maps.pool.delete(maps.pool.keys().next().value);
  }
  el.classList.add('g'); el.classList.remove('loading');
  if (m.div.parentNode !== el) el.replaceChildren(m.div);
  drawGoogleOverlays(m, spec);
}

function markerEl(cls, html) {
  const d = document.createElement('div');
  d.className = cls; d.innerHTML = html;
  return d;
}
function drawGoogleOverlays(m, { venue, zone, courier, target, me, jobs = [] }) {
  const { map } = m;
  for (const o of m.overlays) { if (o instanceof google.maps.Polyline) o.setMap(null); else o.map = null; }
  m.overlays = [];
  const Marker = google.maps.marker.AdvancedMarkerElement;
  const mark = (p, content, title, zIndex) => m.overlays.push(new Marker({ map, position: ll(p), content, title, zIndex }));
  const dashed = (a, b, color) => m.overlays.push(new google.maps.Polyline({
    map, path: [ll(a), ll(b)], strokeOpacity: 0,
    icons: [{ icon: { path: 'M 0,-1 0,1', strokeOpacity: 0.9, strokeColor: color, scale: 3 }, offset: '0', repeat: '13px' }],
  }));
  if (venue && zone) dashed(venue, zone, '#15507d');
  if (courier && target) dashed(courier, target, '#0f8a5f');
  for (const j of jobs) mark(j.venue, markerEl('gcluster', `<b>${j.count}</b><span>${esc(j.venue.name)}</span>`), j.venue.name, 2);
  if (venue) mark(venue, markerEl('gpin pickup', `<span class="ic">${icon('bag')}</span><span>${esc(venue.name)}</span>`), 'Pickup', 3);
  if (zone) mark(zone, markerEl('gpin drop', `<span class="ic">${icon('home')}</span><span>${esc(zone.name)}</span>`), 'Drop-off', 3);
  if (me) mark(me, markerEl('gdot me', ''), 'You', 4);
  if (courier) mark(courier, markerEl('gdot courier', ''), 'Courier', 5);

  // Re-fit only when the places change, not on every courier ping (that would fight the user's panning).
  const pts = [venue, zone, ...jobs.map((j) => j.venue)].filter(Boolean);
  const fitKey = pts.map((p) => `${p.lat},${p.lng}`).join('|') || 'campus';
  if (m.fitKey === fitKey) return;
  m.fitKey = fitKey;
  const all = [...pts, courier, me].filter(Boolean);
  if (!all.length) { map.fitBounds(state.campus.bounds, 0); return; }
  if (all.length === 1) { map.setCenter(ll(all[0])); map.setZoom(17); return; }
  const bb = new google.maps.LatLngBounds();
  all.forEach((p) => bb.extend(ll(p)));
  map.fitBounds(bb, { top: 70, right: 50, bottom: 40, left: 50 });
  google.maps.event.addListenerOnce(map, 'idle', () => { if (map.getZoom() > 17) map.setZoom(17); });
}

function orderMapHtml(o) {
  const venue = venueOf(o.venueId);
  const zone = zoneOf(o.dropoffZone);
  const c = o.courierLocation;
  const showCourier = c && ACTIVE.includes(o.status);
  const spec = { venue, zone, courier: showCourier ? c : null, target: o.status === 'accepted' ? venue : zone, width: 480, height: 340 };
  return `<div class="map">${mapSlot(`order:${o.id}`, spec)}
    <div class="legend"><span><i style="background:var(--accent)"></i>Pickup</span><span><i style="background:#0a304e"></i>Drop-off</span>${showCourier ? '<span><i style="background:var(--green)"></i>Courier</span>' : ''}</div>
    ${showCourier ? `<div class="stamp" data-since="${c.at}">Live</div>` : ACTIVE.includes(o.status) ? '<div class="stamp">Waiting for courier GPS</div>' : ''}
  </div>`;
}

// ---------------------------------------------------------------- courier GPS
// Runs only while this user has an active delivery; the server also refuses pings otherwise.
const geo = { watchId: null, last: null, lastSent: 0, status: 'off' };

function setTracking(active) {
  const before = geo.status;
  if (active && geo.watchId == null) {
    if (!('geolocation' in navigator) || !window.isSecureContext) geo.status = 'unavailable';
    else {
      geo.status = 'starting';
      geo.watchId = navigator.geolocation.watchPosition(onPosition, (e) => { geo.status = e.code === 1 ? 'denied' : 'error'; renderChrome(); },
        { enableHighAccuracy: true, maximumAge: 5000, timeout: 20000 });
    }
  } else if (!active) {
    if (geo.watchId != null) navigator.geolocation.clearWatch(geo.watchId);
    geo.watchId = null; geo.status = 'off';
  }
  if (geo.status !== before) renderChrome();
}
function onPosition(p) {
  geo.last = { lat: p.coords.latitude, lng: p.coords.longitude, accuracy: Math.round(p.coords.accuracy) };
  if (geo.status !== 'on') { geo.status = 'on'; renderChrome(); }
  if (Date.now() - geo.lastSent > 5000) {
    geo.lastSent = Date.now();
    api('POST', '/api/location', geo.last).catch(() => {});
  }
}
/** Get one fresh fix and send it, so a pickup/arrival can be checked against it. */
async function sendFreshFix() {
  if (!('geolocation' in navigator) || !window.isSecureContext) {
    throw new Error('Location needs a secure (https) connection. Open CaseDelivered over https to deliver.');
  }
  try {
    const p = await new Promise((res, rej) => navigator.geolocation.getCurrentPosition(res, rej, { enableHighAccuracy: true, timeout: 12000, maximumAge: 15000 }));
    onPosition(p);
    geo.lastSent = Date.now();
    await api('POST', '/api/location', geo.last);
  } catch (e) {
    if (e.code === 1) throw new Error('Location is blocked for this site. Allow it in your browser settings: couriers share their location while delivering.');
    if (e.status) throw e;
    // Timeout or no fix: let the server decide (it may have a recent ping from the watcher).
  }
}
function syncTracking(orders) {
  setTracking(orders.some((o) => o.role === 'courier' && ACTIVE.includes(o.status)));
}
function gpsChip() {
  if (geo.status === 'off') return '';
  const map = { on: ['', 'Sharing location'], starting: ['', 'Finding GPS…'], denied: ['off', 'Location blocked'], error: ['off', 'No GPS signal'], unavailable: ['off', 'GPS needs https'] };
  const [cls, text] = map[geo.status] || ['off', geo.status];
  return `<span class="gps-chip ${cls}" title="Shared with your requester while you deliver">${text}</span>`;
}

// ---------------------------------------------------------------- countdowns (one ticker for the whole app)
function tick() {
  const now = Date.now();
  for (const el of $$('[data-deadline]')) {
    const left = Number(el.dataset.deadline) - now;
    const kind = el.dataset.kind;
    if (kind === 'locker' || kind === 'locker-chip') {
      const chip = kind === 'locker-chip';
      el.innerHTML = left > 0
        ? `${icon('lock')}${chip ? ` Locker ${mmss(left)}` : `<span>The locker holds it for about <strong>${mmss(left)}</strong> more. At peak times, uncollected orders are pulled after 15 minutes.</span>`}`
        : `${icon('alert')}${chip ? ' Locker time up' : '<span>Past the 15-minute locker window: the order may have been removed. Check Transact before walking over.</span>'}`;
      if (left <= 0) { el.classList.remove('orange'); el.classList.add('red'); }
    } else if (kind === 'noshow') {
      const btn = $('[data-noshow-btn]');
      if (btn) btn.disabled = left > 0;
      el.textContent = left > 0 ? `You can report a no-show in ${mmss(left)}` : 'You waited long enough: you can report a no-show.';
    }
  }
  for (const el of $$('[data-since]')) {
    const secs = Math.round((now - Number(el.dataset.since)) / 1000);
    el.textContent = secs < 15 ? 'Live' : `Updated ${secs < 60 ? secs + 's' : Math.round(secs / 60) + ' min'} ago`;
  }
}
setInterval(tick, 1000);

// ---------------------------------------------------------------- chrome: sidebar, top bar, tab bar
const NAV = [
  { tab: 'home', href: '#/', label: 'Home', icon: 'home' },
  { tab: 'orders', href: '#/orders', label: 'Orders', icon: 'receipt' },
  { tab: 'deliver', href: '#/deliver', label: 'Deliver', icon: 'bike' },
  { tab: 'rewards', href: '#/rewards', label: 'Rewards', icon: 'trophy' },
  { tab: 'profile', href: '#/profile', label: 'Account', icon: 'user' },
];
function currentTab() {
  const h = location.hash;
  if (h.startsWith('#/deliver')) return 'deliver';
  if (h.startsWith('#/rewards')) return 'rewards';
  if (h.startsWith('#/profile')) return 'profile';
  if (h.startsWith('#/new')) return 'new';
  if (h.startsWith('#/order')) return 'orders';
  return 'home';
}
function renderChrome() {
  const me = state.me;
  const on = !!me && location.hash !== '#/login';
  $('#sidebar').hidden = !on; $('#topbar').hidden = !on; $('#tabbar').hidden = !on;
  $('#shell').classList.toggle('authed', on);
  if (!on) return;
  const tab = currentTab();
  $('#sidebar').innerHTML = `
    <a href="#/" class="brand"><img src="/icon.svg" alt="" width="34" height="34">CaseDelivered</a>
    <a href="#/new" class="btn btn-accent new">${icon('plus')} New request</a>
    <nav>${NAV.map((n) => `<a href="${n.href}" class="${tab === n.tab ? 'active' : ''}">${icon(n.icon)}${n.label}</a>`).join('')}</nav>
    <a class="me-card" href="#/profile"><span class="avatar">${esc(initials(me.name))}</span>
      <span><span class="n">${esc(me.name)}</span><br>${levelPill(me.reputation?.level)} ${gpsChip()}</span></a>`;
  $('#topbar').innerHTML = `
    <a href="#/" class="brand"><img src="/icon.svg" alt="" width="30" height="30">CaseDelivered</a>
    <span class="spacer"></span>${gpsChip()}
    <a class="avatar" href="#/profile" aria-label="Account">${esc(initials(me.name))}</a>`;
  const t = (n) => `<a href="${n.href}" class="${tab === n.tab ? 'active' : ''}">${icon(n.icon)}<span>${n.label}</span></a>`;
  $('#tabbar').innerHTML = `${t(NAV[0])}${t(NAV[1])}<a href="#/new" aria-label="New request"><span class="fab">${icon('plus')}</span></a>${t(NAV[2])}${t(NAV[4])}`;
}

// ---------------------------------------------------------------- router
const routes = [
  [/^#\/login$/, renderAuth],
  [/^#\/new$/, renderNew],
  [/^#\/order\/(\d+)$/, renderOrder],
  [/^#\/orders$/, renderOrders],
  [/^#\/deliver$/, renderDeliver],
  [/^#\/rewards$/, renderRewards],
  [/^#\/profile$/, renderProfile],
  [/^(#\/?)?$/, renderHome],
];
// Each navigation gets a number; a screen whose data arrives after the user moved on is dropped.
let navSeq = 0;
const isStale = (n) => n !== navSeq;
const skeleton = () => '<div class="skeleton" style="height:110px"></div><div class="skeleton" style="height:220px;margin-top:16px"></div><div class="skeleton" style="height:160px;margin-top:16px"></div>';

async function router({ quiet = false } = {}) {
  navSeq += 1;
  const hash = location.hash || '#/';
  if (!state.me && hash !== '#/login') { location.hash = '#/login'; return; }
  renderChrome();
  const slow = quiet ? null : setTimeout(() => { view.innerHTML = skeleton(); }, 150);
  try {
    const match = routes.find(([re]) => re.test(hash));
    if (!match) { location.hash = '#/'; return; }
    await match[1](...match[0].exec(hash).slice(1));
  } catch (err) {
    if (err.status === 401) { state.me = null; location.hash = '#/login'; return; }
    view.innerHTML = `<div class="card pad"><p>${esc(err.message)}</p><a href="#/">Back to my orders</a></div>`;
  } finally {
    clearTimeout(slow);
    hydrateMaps();
    if (!quiet) { view.classList.remove('fade-in'); void view.offsetWidth; view.classList.add('fade-in'); }
    tick();
  }
}
window.addEventListener('hashchange', () => { window.scrollTo(0, 0); router(); });

// Re-render the current screen for a live update, without yanking a form from under the user.
async function refresh() {
  const a = document.activeElement;
  const typing = a && ['INPUT', 'TEXTAREA', 'SELECT'].includes(a.tagName);
  if (typing && a.id !== 'chatInput') return;
  const keep = typing ? a.value : null;
  await router({ quiet: true });
  if (keep != null) { const el = $('#chatInput'); if (el) { el.value = keep; el.focus(); } }
}

// ---------------------------------------------------------------- live events
function connectEvents() {
  state.events?.close();
  const es = new EventSource('/api/events');
  es.addEventListener('order', async (e) => {
    const { id } = JSON.parse(e.data);
    const h = location.hash;
    if (h === `#/order/${id}` || ['#/', '', '#/orders', '#/deliver', '#/rewards'].includes(h)) await refresh();
    else toast(`Update on order #${id}`);
  });
  es.addEventListener('board', async () => {
    if (location.hash === '#/deliver') await refresh();
    else if (state.me?.onDuty) notify('New delivery request on the board');
  });
  es.addEventListener('location', (e) => {
    const d = JSON.parse(e.data);
    if (state.order && state.order.id === d.orderId && location.hash === `#/order/${d.orderId}`) {
      state.order.courierLocation = d;
      const box = $('#mapBox');
      if (box) { box.innerHTML = orderMapHtml(state.order); hydrateMaps(); }
      const e = $('#etaLine');
      if (e) e.outerHTML = etaLine(state.order);
      tick();
    }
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
  const feat = (ic, t, d) => `<div class="feat"><div class="ic">${icon(ic)}</div><div><strong>${t}</strong><p>${d}</p></div></div>`;
  const draw = (devCode) => {
    view.innerHTML = `
      <div class="auth-wrap">
        <section class="auth-art">
          <h1>Campus food, carried by classmates.</h1>
          ${feat('qr', 'Works with Transact Mobile Ordering', 'Order and pay with your meal plan as usual. A courier collects it from the locker or counter.')}
          ${feat('shield', 'PIN handoff', 'An order only counts as delivered when the courier enters the code on your screen.')}
          ${feat('trophy', 'Reputation that matters', 'Reliable couriers and customers level up. Late cancels and no-shows cost points.')}
        </section>
        <section class="auth-main">
          <div class="logo"><img src="/icon.svg" width="48" height="48" alt=""><div><strong>CaseDelivered</strong><div class="small">Students delivering for students</div></div></div>
          <div class="card">
            ${mode === 'verify' ? '' : `<div class="tabs"><button data-m="login" class="${mode === 'login' ? 'on' : ''}">Log in</button><button data-m="signup" class="${mode === 'signup' ? 'on' : ''}">Create account</button></div>`}
            <form class="pad" id="authForm" novalidate>
              ${mode === 'signup' ? '<label for="name">Full name</label><input id="name" autocomplete="name" required>' : ''}
              ${mode !== 'verify' ? `
                <label for="email">University email</label><input id="email" type="email" autocomplete="email" placeholder="abc123@case.edu" required>
                <label for="password">Password</label><input id="password" type="password" autocomplete="${mode === 'signup' ? 'new-password' : 'current-password'}" minlength="8" required>
                ${mode === 'signup' ? '<div class="hint">Only @case.edu addresses can join, so everyone here is part of the university.</div>' : ''}` : `
                <h1>Check your email</h1>
                <p class="sub">${devCode ? 'Enter the 6-digit code for' : 'We sent a 6-digit code to'} <strong>${esc(pendingEmail)}</strong>.</p>
                ${devCode ? `<div class="notice navy">${icon('alert')}<span>Email isn't set up yet, so here is your code: <strong>${esc(devCode)}</strong></span></div>` : ''}
                <label for="code">Verification code</label><input id="code" inputmode="numeric" autocomplete="one-time-code" maxlength="6" required>`}
              <button class="btn btn-block" type="submit">${mode === 'login' ? 'Log in' : mode === 'signup' ? 'Create account' : 'Verify and continue'}</button>
              <div class="error" id="authErr"></div>
            </form>
          </div>
          <p class="small center" style="margin-top:18px">A student project. Not affiliated with CWRU Dining or Transact.</p>
        </section>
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
  view.classList.add('bare');
  draw();
}

// ---------------------------------------------------------------- home: browse campus spots
const FILTERS = [
  ['all', 'All'], ['locker', 'Locker pickup'], ['coffee', 'Coffee'], ['late', 'Late night'], ['buy', 'Courier buys'],
  ['North Campus', 'North'], ['Central Campus', 'Central'], ['Main Quad', 'Quad'], ['South Campus', 'South'],
];
async function renderHome() {
  const my = navSeq;
  const [orders, me] = await Promise.all([api('GET', '/api/orders'), api('GET', '/api/me')]);
  if (isStale(my)) return;
  state.me = me; renderChrome();
  syncTracking(orders);
  const { venues, zones } = state.campus;
  const here = zoneOf(me.defaultZone);
  const live = orders.filter((o) => LIVE.includes(o.status) && (o.role === 'requester' || o.role === 'courier'));
  const rep = me.reputation;
  const h = new Date().getHours();
  const greet = h < 5 ? 'Up late' : h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
  const list = venues.map((v) => ({ v, min: here ? walkMins(v, here) : null })).sort((a, b) => (a.min ?? 99) - (b.min ?? 99));

  view.innerHTML = `
    <div class="home-top">
      <label class="addr">${icon('pin')}<span><span class="small">Deliver to</span><strong>${esc(here?.name || 'Choose your area')}${me.defaultBuilding ? ` · ${esc(me.defaultBuilding)}` : ''}</strong></span>${icon('down')}
        <select id="addrZone" aria-label="Deliver to">${here ? '' : '<option value="">Choose…</option>'}${zones.map((z) => `<option value="${z.id}" ${z.id === here?.id ? 'selected' : ''}>${esc(z.name)}</option>`).join('')}</select></label>
      <a class="pts" href="#/rewards">${levelPill(rep.level)}<strong>${rep.points}</strong> pts</a>
    </div>
    <h1 class="greet">${greet}, ${esc(me.name.split(' ')[0])}</h1>
    ${rep.standing !== 'good' ? standingNotice(rep) : ''}
    ${live.map(liveBanner).join('')}
    <div class="search">${icon('search')}<input id="q" type="search" placeholder="Search The Den, Tink, coffee…" autocomplete="off" aria-label="Search places"></div>
    <div class="filters" id="filters">${FILTERS.map(([k, l], i) => `<button class="chip ${i ? '' : 'on'}" data-f="${esc(k)}">${l}</button>`).join('')}</div>
    <h2 class="section">${here ? 'Closest to you' : 'Places on campus'}</h2>
    <div class="venues" id="venues">${list.map(({ v, min }) => venueCard(v, min)).join('')}</div>
    <div class="empty" id="noVenues" hidden>Nothing matches.<br><a href="#/new">Request something from somewhere else</a></div>
    <h2 class="section">How it works</h2>
    <div class="how">
      <div><span class="n">1</span><strong>Order in Transact</strong><span class="small">Pay with your meal plan, CaseCash or card, like always.</span></div>
      <div><span class="n">2</span><strong>Post it here</strong><span class="small">Add the order number and the receipt QR. Only your courier sees it.</span></div>
      <div><span class="n">3</span><strong>Tap Ready when it's ready</strong><span class="small">Lockers clear food after 15 minutes at peak, so couriers get a countdown.</span></div>
      <div><span class="n">4</span><strong>Read out your PIN</strong><span class="small">Then rate each other and send the courier their fee.</span></div>
    </div>`;

  $('#addrZone').addEventListener('change', async (e) => {
    try { state.me = await api('PATCH', '/api/me', { defaultZone: e.target.value }); await refresh(); } catch (err) { toast(err.message, 'err'); }
  });
  $$('#venues .venue').forEach((a) => a.addEventListener('click', () => { state.draft = null; state.startVenue = a.dataset.venue; }));
  let filter = 'all';
  const apply = () => {
    const q = $('#q').value.trim().toLowerCase();
    let shown = 0;
    for (const el of $$('#venues .venue')) {
      const ok = (filter === 'all' || el.dataset.area === filter || el.dataset.flags.split(' ').includes(filter)) && (!q || el.dataset.search.includes(q));
      el.hidden = !ok; shown += ok;
    }
    $('#noVenues').hidden = shown > 0;
  };
  $('#q').addEventListener('input', apply);
  $$('#filters .chip').forEach((b) => b.addEventListener('click', () => {
    filter = b.dataset.f;
    $$('#filters .chip').forEach((x) => x.classList.toggle('on', x === b));
    apply();
  }));
}

function venueCard(v, min) {
  const flags = [v.pickup === 'locker' && 'locker', v.kind === 'coffee' && 'coffee', v.note && 'late', !v.mobileOrder && 'buy'].filter(Boolean);
  const tag = v.pickup === 'locker' ? 'Locker' : !v.mobileOrder ? 'Courier buys' : v.note ? 'Late night' : '';
  return `<a class="venue" href="#/new" data-venue="${v.id}" data-area="${esc(v.area)}" data-flags="${flags.join(' ')}"
      data-search="${esc(`${v.name} ${v.area} ${v.building || ''} ${v.kind || ''}`.toLowerCase())}">
    <div class="cover" style="--c:${AREA_COLORS[v.area] || '#64748b'}"><span class="emoji" aria-hidden="true">${KIND[v.kind] || '🍽️'}</span>${tag ? `<span class="tag">${tag}</span>` : ''}</div>
    <div class="vname">${esc(v.name)}</div>
    <div class="small">${min ? `${min} min walk · ` : ''}${money(suggestFee(min ?? 8))} delivery</div>
  </a>`;
}

/** The "your order is on its way" strip on Home and the courier board. */
function liveBanner(o) {
  const [k] = headline(o);
  const mins = eta(o);
  return `<a class="live-banner" href="#/order/${o.id}">
    ${venueBadge(o.venueId, o.venueName)}
    <div class="main"><div class="small">${o.role === 'courier' ? 'You\'re delivering' : 'Your order'} · ${esc(o.venueName)} → ${esc(o.zoneName)}</div>
      <strong>${esc(k)}${mins ? ` · ${mins} min` : ''}</strong>${segbar(o)}</div>
    ${icon('chev')}
  </a>`;
}

// ---------------------------------------------------------------- orders
async function renderOrders() {
  const my = navSeq;
  const orders = await api('GET', '/api/orders');
  if (isStale(my)) return;
  syncTracking(orders);
  const mine = orders.filter((o) => o.role === 'requester' && LIVE.includes(o.status));
  const jobs = orders.filter((o) => o.role === 'courier' && LIVE.includes(o.status));
  const past = orders.filter((o) => !LIVE.includes(o.status)).slice(0, 20);
  view.innerHTML = `
    <div class="page-head"><div><h1>Orders</h1></div><a class="btn btn-accent btn-small" href="#/new">${icon('plus')} New request</a></div>
    ${jobs.length ? `<h2 class="section">You're delivering <span class="count">${jobs.length}</span></h2><div class="card list">${jobs.map(orderItem).join('')}</div>` : ''}
    <h2 class="section">In progress <span class="count">${mine.length}</span></h2>
    <div class="card list">${mine.length ? mine.map(orderItem).join('') : `<div class="empty">${icon('bag')}<br>Nothing on the way.<br><a href="#/">Find something to eat</a></div>`}</div>
    ${past.length ? `<h2 class="section">Past orders</h2><div class="card list">${past.map(orderItem).join('')}</div>` : ''}`;
}

function standingNotice(rep) {
  return rep.standing === 'restricted'
    ? `<div class="notice red" style="margin-top:14px">${icon('alert')}<span><strong>Account restricted.</strong> ${rep.strikes} strikes in the last 30 days: you can't accept jobs and can have only 1 active request. Strikes expire 30 days after they happen. <a href="#/rewards">Details</a></span></div>`
    : `<div class="notice amber" style="margin-top:14px">${icon('alert')}<span><strong>${rep.strikes} strikes in the last 30 days.</strong> One more and your account is restricted. <a href="#/rewards">See why</a></span></div>`;
}

function orderItem(o) {
  const who = o.role === 'courier' ? `For ${esc(o.requester?.name || '')}` : o.courier ? `Courier: ${esc(o.courier.name)}` : 'Waiting for a courier';
  return `<a class="item" href="#/order/${o.id}">
    ${venueBadge(o.venueId, o.venueName)}
    <div class="main">
      <div class="route" style="justify-content:space-between"><span>${esc(o.venueName)} <span class="arrow">→</span> ${esc(o.zoneName)}</span><span class="fee">${money(o.feeCents)}</span></div>
      <div class="small">${who} · ${ago(o.createdAt)}</div>
      <div class="badges">${statusBadge(o)}${o.source === 'mobile_order' ? `<span class="badge plain">${icon('qr')} #${esc(o.moOrderNumber)}</span>` : `<span class="badge plain">${icon('cart')} Courier buys</span>`}${o.moReady && LIVE.includes(o.status) ? '<span class="badge green">Food ready</span>' : ''}${lockerChip(o)}</div>
      ${LIVE.includes(o.status) ? miniTrack(o) : ''}
    </div>
  </a>`;
}

// ---------------------------------------------------------------- new request
async function renderNew() {
  const { venues, zones } = state.campus;
  const me = state.me;
  const moVenues = venues.filter((v) => v.mobileOrder);
  const start = venueOf(state.startVenue) || venueOf('den');
  state.startVenue = null;
  const d = state.draft || (state.draft = {
    source: start.mobileOrder ? 'mobile_order' : 'courier_buys', venueId: start.id, moPickup: start.pickup, dropoffZone: me.defaultZone || zones[0].id,
    dropoffBuilding: me.defaultBuilding || '', feeCents: null, receiptImage: null, qr: null,
  });

  const options = (list) => {
    const groups = {};
    for (const v of list) (groups[v.area] ||= []).push(v);
    return Object.entries(groups).map(([area, vs]) => `<optgroup label="${esc(area)}">${vs.map((v) =>
      `<option value="${v.id}" ${v.id === d.venueId ? 'selected' : ''}>${esc(v.name)}${v.pickup === 'locker' ? ' · locker' : ''}${v.note ? ` (${esc(v.note.replace('Mobile ordering ', ''))})` : ''}</option>`).join('')}</optgroup>`).join('');
  };
  const qrNote = d.qr === true ? `<div class="notice green" style="margin-top:10px">${icon('check')}<span>QR code found in the screenshot.</span></div>`
    : d.qr === false ? `<div class="notice amber" style="margin-top:10px">${icon('alert')}<span>We couldn't find a QR code in that image. Make sure the whole code is visible and not cropped.</span></div>` : '';

  view.innerHTML = `
    <div class="page-head"><div><h1>New delivery request</h1>
      <p class="sub">Couriers see the pickup spot, drop-off area and fee. Your order code, receipt QR and room only show to the courier who accepts.</p></div></div>
    <form id="newForm" novalidate class="cols">
      <div>
        <div class="card pad">
          <div class="form-step"><span class="num">1</span><h3>The food</h3></div>
          <div class="seg">
            <button type="button" data-src="mobile_order" class="${d.source === 'mobile_order' ? 'on' : ''}">${icon('qr')}<span><strong>I ordered on Transact</strong><span>Paid with your meal plan. The courier just collects it.</span></span></button>
            <button type="button" data-src="courier_buys" class="${d.source === 'courier_buys' ? 'on' : ''}">${icon('cart')}<span><strong>Courier buys it</strong><span>You pay them back for the food plus the fee.</span></span></button>
          </div>
          <label for="venueId">Pickup from</label>
          <select id="venueId">${options(d.source === 'mobile_order' ? moVenues : venues)}<option value="other" ${d.venueId === 'other' ? 'selected' : ''}>Somewhere else…</option></select>
          <input id="venueOther" placeholder="Where?" value="${esc(d.venueOther || '')}" ${d.venueId === 'other' ? '' : 'hidden'} style="margin-top:8px">
          ${d.source === 'mobile_order' ? `
            <label for="moOrderNumber">Transact order number</label>
            <input id="moOrderNumber" inputmode="numeric" placeholder="e.g. 137685163" value="${esc(d.moOrderNumber || '')}">
            <div class="hint">Shown as "Order ######### Receipt". You can paste the whole line.</div>
            <div class="grid2">
              <div><label for="moPickup">Pickup method</label>
                <select id="moPickup"><option value="locker" ${d.moPickup === 'locker' ? 'selected' : ''}>Locker (QR code)</option><option value="counter" ${d.moPickup === 'counter' ? 'selected' : ''}>Counter (name on order)</option></select></div>
              <div><label for="pickupCode">Locker # / name <span class="opt">(optional)</span></label>
                <input id="pickupCode" value="${esc(d.pickupCode || '')}" placeholder="Locker 12"></div>
            </div>
            <label for="receipt">Receipt QR screenshot <span class="opt">(needed for lockers)</span></label>
            <input id="receipt" type="file" accept="image/png,image/jpeg,image/webp">
            <div class="hint">In Transact, open the order, tap the receipt and screenshot the QR. Only your courier can see it.</div>
            ${d.receiptImage ? `<img class="receipt-preview" src="${d.receiptImage}" alt="Receipt preview">` : ''}${qrNote}
            <label class="check"><input type="checkbox" id="moReady" ${d.moReady ? 'checked' : ''}> Transact already says <strong>Ready</strong></label>
            <label for="items">What's in the order <span class="opt">(optional)</span></label>
            <textarea id="items" placeholder="Helps the courier check the bag">${esc(d.items || '')}</textarea>
          ` : `
            <label for="items">What should they buy?</label>
            <textarea id="items" placeholder="1 large iced coffee, oat milk&#10;1 everything bagel">${esc(d.items || '')}</textarea>
            <label for="estCost">Estimated cost of the food ($)</label>
            <input id="estCost" type="number" min="0" step="0.25" inputmode="decimal" value="${d.estCostCents != null ? (d.estCostCents / 100).toFixed(2) : ''}">
            <div class="hint">You pay this back to the courier at handoff, on top of the fee.</div>
          `}
        </div>
        <div class="card pad">
          <div class="form-step"><span class="num">2</span><h3>Drop-off</h3></div>
          <label for="dropoffZone">Area</label>
          <select id="dropoffZone">${zones.map((z) => `<option value="${z.id}" ${z.id === d.dropoffZone ? 'selected' : ''}>${esc(z.name)}</option>`).join('')}</select>
          <label for="dropoffBuilding">Building and room</label>
          <input id="dropoffBuilding" value="${esc(d.dropoffBuilding || '')}" placeholder="Clarke Tower, room 512">
          <div class="grid2">
            <div><label for="dropoffNotes">Handoff notes <span class="opt">(optional)</span></label>
              <input id="dropoffNotes" value="${esc(d.dropoffNotes || '')}" placeholder="Meet in the lobby"></div>
            <div><label for="deliverBy">Deliver by <span class="opt">(optional)</span></label>
              <input id="deliverBy" type="time" value="${esc(d.deliverBy || '')}"></div>
          </div>
        </div>
        <div class="card pad">
          <div class="form-step"><span class="num">3</span><h3>Courier fee</h3></div>
          <label for="fee">Fee ($)</label>
          <input id="fee" type="number" min="0" max="25" step="0.25" inputmode="decimal">
          <div class="chips" id="feeChips">${[200, 300, 400, 500].map((c) => `<button type="button" class="chip" data-c="${c}">${money(c)}</button>`).join('')}</div>
          <div class="hint" id="quote">Working out a fair fee…</div>
        </div>
      </div>
      <div class="sticky">
        <div class="card">
          <div id="summaryMap"></div>
          <div class="pad">
            <h3>Summary</h3>
            <div class="rows" id="summaryRows" style="margin:6px -18px 0"></div>
            <button class="btn btn-block btn-accent" type="submit" id="submitNew">Post request</button>
            <div class="error" id="newErr"></div>
            <p class="small" style="margin-bottom:0">Cancelling after a courier accepts costs 10 reputation points and a strike.</p>
          </div>
        </div>
      </div>
    </form>
    <div class="checkout-bar"><div><span class="small">You pay the courier</span><strong id="barTotal">$0.00</strong></div>
      <button class="btn btn-accent" type="submit" form="newForm">Post request</button></div>`;

  const val = (id) => $('#' + id)?.value;
  const save = () => {
    Object.assign(d, {
      venueId: val('venueId'), venueOther: val('venueOther'), moOrderNumber: val('moOrderNumber') ?? d.moOrderNumber,
      moPickup: val('moPickup') ?? d.moPickup, pickupCode: val('pickupCode') ?? d.pickupCode, moReady: $('#moReady')?.checked ?? d.moReady,
      items: val('items'), dropoffZone: val('dropoffZone'), dropoffBuilding: val('dropoffBuilding'), dropoffNotes: val('dropoffNotes'),
      deliverBy: val('deliverBy'),
    });
    if ($('#estCost')) d.estCostCents = $('#estCost').value === '' ? null : Math.round(Number($('#estCost').value) * 100);
    if ($('#fee').value !== '') d.feeCents = Math.round(Number($('#fee').value) * 100);
  };

  let walkMin = null;
  const summary = () => {
    const v = venueOf(val('venueId'));
    const z = zones.find((x) => x.id === val('dropoffZone'));
    const fee = Math.round(Number($('#fee').value || 0) * 100);
    const food = d.source === 'courier_buys' ? Math.round(Number($('#estCost')?.value || 0) * 100) : 0;
    $('#summaryRows').innerHTML = `
      <div><span class="label">Pickup</span><span class="value">${esc(v?.name || val('venueOther') || '—')}</span></div>
      <div><span class="label">Drop-off</span><span class="value">${esc(z?.name || '')}</span></div>
      ${walkMin ? `<div><span class="label">Walk</span><span class="value">~${walkMin} min</span></div>` : ''}
      <div><span class="label">Courier fee</span><span class="value fee">${money(fee)}</span></div>
      ${food ? `<div><span class="label">Food (pay back)</span><span class="value">~${money(food)}</span></div>` : ''}
      <div><span class="label"><strong>You pay the courier</strong></span><span class="value"><strong>${money(fee + food)}</strong></span></div>`;
    $('#barTotal').textContent = money(fee + food);
  };
  const drawMap = () => {
    $('#summaryMap').innerHTML = `<div class="map">${mapSlot('new', { venue: venueOf(val('venueId')), zone: zoneOf(val('dropoffZone')), width: 560, height: 320 })}</div>`;
    hydrateMaps();
  };

  $$('.seg button').forEach((b) => b.addEventListener('click', () => {
    save();
    d.source = b.dataset.src;
    if (d.source === 'mobile_order' && !moVenues.some((v) => v.id === d.venueId) && d.venueId !== 'other') d.venueId = 'den';
    renderNew();
  }));

  const venueSel = $('#venueId');
  venueSel.addEventListener('change', () => {
    $('#venueOther').hidden = venueSel.value !== 'other';
    const v = venueOf(venueSel.value);
    if (v && $('#moPickup')) $('#moPickup').value = v.pickup;
    updateQuote();
  });
  $('#dropoffZone').addEventListener('change', updateQuote);
  $('#estCost')?.addEventListener('input', summary);

  const orderNo = $('#moOrderNumber');
  orderNo?.addEventListener('input', () => {
    const m = /(\d{6,})/.exec(orderNo.value);
    if (m && m[1] !== orderNo.value) orderNo.value = m[1];
  });

  $('#receipt')?.addEventListener('change', async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    try {
      save();
      const bitmap = await createImageBitmap(file);
      d.receiptImage = shrinkImage(bitmap);
      d.qr = await findQr(bitmap);
      if (d.qr && d.qrText && !d.moOrderNumber) {
        const m = /(\d{6,})/.exec(d.qrText);
        if (m) d.moOrderNumber = m[1];
      }
      renderNew();
    } catch { toast('Could not read that image', 'err'); }
  });

  const fee = $('#fee');
  if (d.feeCents != null) fee.value = (d.feeCents / 100).toFixed(2);
  const syncChips = () => { $$('#feeChips .chip').forEach((c) => c.classList.toggle('on', Math.round(Number(fee.value) * 100) === Number(c.dataset.c))); summary(); };
  $$('#feeChips .chip').forEach((c) => c.addEventListener('click', () => { fee.value = (c.dataset.c / 100).toFixed(2); d.feeCents = Number(c.dataset.c); syncChips(); }));
  fee.addEventListener('input', () => { d.feeCents = Math.round(Number(fee.value) * 100); syncChips(); });

  async function updateQuote() {
    try {
      const q = await api('GET', `/api/quote?venue=${encodeURIComponent(venueSel.value)}&zone=${encodeURIComponent($('#dropoffZone').value)}`);
      walkMin = q.walkMin;
      $('#quote').textContent = q.walkMin ? `About a ${q.walkMin}-minute walk from pickup to drop-off. Suggested: ${money(q.suggestedFeeCents)}.` : `Suggested: ${money(q.suggestedFeeCents)}.`;
      if (d.feeCents == null) fee.value = (q.suggestedFeeCents / 100).toFixed(2);
    } catch { $('#quote').textContent = ''; }
    syncChips();
    drawMap();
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
      if (d.source === 'mobile_order' && d.moPickup === 'locker' && !d.receiptImage) toast('Tip: add the receipt QR so your courier can open the locker.');
      state.draft = null;
      location.hash = `#/order/${o.id}`;
    } catch (err) { $('#newErr').textContent = err.message; btn.disabled = false; }
  });
}

function shrinkImage(bitmap) {
  const scale = Math.min(1, 1100 / Math.max(bitmap.width, bitmap.height));
  const c = document.createElement('canvas');
  c.width = Math.round(bitmap.width * scale); c.height = Math.round(bitmap.height * scale);
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
  ctx.drawImage(bitmap, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', 0.9);
}
/** true / false when the browser can look for a QR code; null when it can't (BarcodeDetector: Chrome on Android, macOS, ChromeOS). */
async function findQr(bitmap) {
  if (!('BarcodeDetector' in window)) return null;
  try {
    const codes = await new window.BarcodeDetector({ formats: ['qr_code'] }).detect(bitmap);
    state.draft.qrText = codes[0]?.rawValue || '';
    return codes.length > 0;
  } catch { return null; }
}

// ---------------------------------------------------------------- order detail
async function renderOrder(id) {
  const my = navSeq;
  const o = await api('GET', `/api/orders/${id}`);
  if (isStale(my)) return;
  state.order = o;
  const isReq = o.role === 'requester';
  const isCour = o.role === 'courier';
  if (isCour) setTracking(ACTIVE.includes(o.status));
  const [kicker, title] = headline(o);
  const other = isReq ? o.courier : o.requester;
  const live = LIVE.includes(o.status);

  const infoRows = [
    o.source === 'mobile_order' ? ['qr', 'Transact order', `#${esc(o.moOrderNumber)} · ${o.moPickup === 'locker' ? 'locker' : 'counter'}`] : ['cart', 'Courier buys', `about ${money(o.estCostCents)} of food`],
    o.items ? ['bag', 'Items', esc(o.items).replace(/\n/g, '<br>')] : null,
    ['pin', 'Pickup', esc(o.venueName)],
    ['nav', 'Drop-off', esc(o.zoneName) + (o.dropoffBuilding ? `<br>${esc(o.dropoffBuilding)}` : '')],
    o.dropoffNotes ? ['chat', 'Notes', esc(o.dropoffNotes)] : null,
    o.deliverBy ? ['clock', 'Deliver by', esc(o.deliverBy)] : null,
    o.walkMin ? ['bike', 'Walk', `~${o.walkMin} min`] : null,
    ['star', 'Courier fee', `<span class="fee">${money(o.feeCents)}</span>`],
    o.pickupDistM != null ? ['shield', 'Pickup check', `GPS ${o.pickupDistM} m from venue`] : null,
    o.arriveDistM != null ? ['shield', 'Arrival check', `GPS ${o.arriveDistM} m from drop-off`] : null,
  ].filter(Boolean);

  const readyNotice = o.source === 'mobile_order' && ['open', 'accepted'].includes(o.status)
    ? (o.moReady
      ? (o.lockerHoldMin && o.moReadyAt ? `<div class="notice orange" data-deadline="${o.moReadyAt + o.lockerHoldMin * 60000}" data-kind="locker"></div>` : `<div class="notice green">${icon('check')}<span>Transact says the food is <strong>ready</strong>.</span></div>`)
      : `<div class="notice amber">${icon('clock')}<span>Still being prepared in Transact.${isReq ? ' Tap "Transact says Ready" when it flips.' : ''}</span></div>`)
    : '';

  view.innerHTML = `
    <div class="track">
      <div class="track-map" id="mapBox">${orderMapHtml(o)}</div>
      <div class="sheet">
        <div class="track-head">
          <div class="k">${esc(kicker)}</div>
          <div class="t">${esc(title)}</div>
          ${etaLine(o)}
          ${segbar(o)}
          ${['cancelled', 'no_show'].includes(o.status) ? '' : `<div class="seg-labels">${STEPS.map((st) => `<span>${st.label}</span>`).join('')}</div>`}
        </div>
        <div class="stack" id="actionsBox">${readyNotice}</div>
        ${other ? personCard(other, isReq, o) : ''}
        ${isCour && live ? pickupBox(o) : ''}
        <h2 class="section">Order details</h2>
        <div class="card rows">${infoRows.map(([ic, k, v]) => `<div><span class="ico">${icon(ic)}</span><span class="label">${k}</span><span class="value">${v}</span></div>`).join('')}</div>
        ${o.messages && o.courier ? `<h2 class="section" id="chatHead">Chat</h2>
          <div class="card"><div class="chat" id="chat">${o.messages.length ? o.messages.map((m) => `<div class="msg ${m.system ? 'sys' : m.userId === state.me.id ? 'mine' : ''}">${esc(m.body)}<div class="t">${timeOf(m.createdAt)}</div></div>`).join('') : '<div class="small center">Say hi.</div>'}</div>
          ${LIVE.includes(o.status) || o.status === 'delivered' ? '<form class="chat-form" id="chatForm"><input id="chatInput" placeholder="Message" autocomplete="off" maxlength="500"><button class="btn btn-small">Send</button></form>' : ''}</div>` : ''}
        ${o.status === 'delivered' && (isReq || isCour) ? rateBox(o) : ''}
        ${isReq || isCour ? `<p class="center"><button class="btn btn-ghost btn-small" id="reportBtn">${icon('alert')} Report a problem</button></p>` : ''}
      </div>
    </div>`;

  $('[data-goto-chat]')?.addEventListener('click', () => { $('#chatHead')?.scrollIntoView({ behavior: 'smooth' }); setTimeout(() => $('#chatInput')?.focus(), 350); });
  const chat = $('#chat');
  if (chat) chat.scrollTop = chat.scrollHeight;
  $('#chatForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const input = $('#chatInput');
    if (!input.value.trim()) return;
    try { await api('POST', `/api/orders/${o.id}/messages`, { body: input.value }); input.value = ''; await refresh(); } catch (err) { toast(err.message, 'err'); }
  });

  // ----- actions for this role and status
  const box = $('#actionsBox');
  const post = (path, body) => api('POST', `/api/orders/${o.id}/${path}`, body).then(() => refresh());
  const buttons = [];
  const add = (html) => box.insertAdjacentHTML('beforeend', html);
  if (isReq) {
    if (live) add(`<div class="pin-box"><div class="small">Handoff PIN: read it to your courier at the door</div><div class="pin">${esc(o.handoffPin)}</div></div>`);
    if (o.source === 'mobile_order' && ['open', 'accepted'].includes(o.status) && !o.moReady) buttons.push(['btn-light', 'Transact says Ready', () => post('ready', { ready: true })]);
    if (['picked_up', 'arrived'].includes(o.status)) buttons.push(['btn-green', 'I got it', () => post('deliver', {})]);
    if (o.status === 'open') buttons.push(['btn-danger', 'Cancel request', async () => {
      const reason = prompt('Cancel this request? (free while nobody has accepted it)');
      if (reason !== null) await post('cancel', { reason });
    }]);
    if (o.status === 'accepted') buttons.push(['btn-danger', 'Cancel request', async () => {
      const reason = prompt('A courier already accepted. Cancelling now costs 10 points and a strike. Tell them why:');
      if (reason !== null) await post('cancel', { reason });
    }]);
  } else if (isCour) {
    if (live && geo.status !== 'on') add(`<div class="notice navy">${icon('nav')}<span>Your location is shared with ${esc(o.requester?.name || 'the requester')} while you deliver, and pickup and arrival are checked against it. Sharing stops when the job ends.</span></div>`);
    if (o.status === 'accepted') {
      buttons.push(['btn-green', "I've picked it up", async () => { await sendFreshFix(); await post('pickup'); }]);
      buttons.push(['btn-ghost', 'Hand job back', async () => {
        const late = Date.now() - tsDate(o.acceptedAt) > 3 * 60000;
        if (confirm(late ? 'Hand this job back? It is past the 3-minute grace period, so it costs 5 points and a strike.' : 'Hand this job back? Free within 3 minutes of accepting.')) { await post('release'); location.hash = '#/deliver'; }
      }]);
    }
    if (o.status === 'picked_up') buttons.push(['btn-light', "I'm at the drop-off", async () => { await sendFreshFix(); await post('arrive'); }]);
    if (['picked_up', 'arrived'].includes(o.status)) {
      add('<div><label for="pinInput" style="margin-top:0">Requester\'s 4-digit PIN</label><input id="pinInput" inputmode="numeric" maxlength="4" placeholder="••••" autocomplete="off"></div>');
      buttons.push(['btn-green', 'Confirm delivery', () => post('deliver', { pin: $('#pinInput').value })]);
    }
    if (o.status === 'arrived' && o.noShowAllowedAt) {
      add(`<div class="small center" data-deadline="${o.noShowAllowedAt}" data-kind="noshow"></div>`);
      buttons.push(['btn-danger', 'Requester not here', async () => {
        if (confirm('Report a no-show? The requester loses 20 points and gets a strike; you get 5 points for waiting.')) { await sendFreshFix(); await post('no-show'); }
      }, 'data-noshow-btn']);
    }
  } else if (o.status === 'open') {
    add(`<div class="notice navy">${icon('lock')}<span>Accept to see the order number, receipt QR and exact room.</span></div>`);
    buttons.push(['btn-accent', `Accept for ${money(o.feeCents)}`, async () => { await api('POST', `/api/orders/${o.id}/accept`); setTracking(true); await refresh(); }]);
  }
  if (buttons.length) {
    const wrap = document.createElement('div');
    wrap.className = 'actions';
    for (const [cls, label, fn, attr] of buttons) {
      const b = document.createElement('button');
      b.className = `btn ${cls}`; b.textContent = label;
      if (attr) b.setAttribute(attr, '');
      act(b, fn); wrap.append(b);
    }
    box.append(wrap);
  }
  if (!box.children.length) box.remove();

  act($('#reportBtn'), async () => {
    const text = prompt('What went wrong? This goes to the CaseDelivered team, not the other person.');
    if (!text) return;
    await api('POST', `/api/orders/${o.id}/report`, { body: text });
    toast('Report sent. Thanks for flagging it.');
  });

  if ($('#stars')) {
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

function etaLine(o) {
  const mins = eta(o);
  if (!mins) return '<div class="eta" id="etaLine" hidden></div>';
  const text = o.role === 'courier'
    ? `About <strong>${mins} min</strong> ${o.status === 'accepted' ? 'to pick up and deliver' : 'to the drop-off'}`
    : `Arriving in about <strong>${mins} min</strong> · around ${clockIn(mins)}`;
  return `<div class="eta" id="etaLine">${text}</div>`;
}

function personCard(p, isReq, o) {
  const reliability = isReq ? p.courierReliability : p.requesterReliability;
  const canChat = o.messages && o.courier && (LIVE.includes(o.status) || o.status === 'delivered');
  return `<div class="card person-card">
    <div class="person">
      <span class="avatar lg">${esc(initials(p.name))}</span>
      <div class="who"><div class="small">${isReq ? 'Your courier' : 'Delivering to'}</div>
        <strong>${esc(p.name)}</strong> ${levelPill(p.level)}
        <div class="small">${ratingText(p.rating)} · ${p.deliveries} deliveries${reliability != null ? ` · ${reliability}% reliable` : ''}${isReq && p.vehicle ? ` · ${esc(p.vehicle)}` : ''}</div></div>
      <div class="person-actions">
        ${canChat ? `<button class="round" data-goto-chat aria-label="Message">${icon('chat')}</button>` : ''}
        ${p.phone ? `<a class="round" href="tel:${esc(p.phone)}" aria-label="Call">${icon('phone')}</a>` : ''}
      </div>
    </div>
    ${p.standing && p.standing !== 'good' ? `<div class="person-note"><span class="badge red">${icon('alert')} Recent strikes</span><span class="small">Cancelled or didn't show up recently.</span></div>` : ''}
    ${isReq && p.payHandle ? `<div class="person-note"><span class="small">Send the fee to</span><strong>${esc(p.payHandle)}</strong></div>` : ''}
  </div>`;
}

function pickupBox(o) {
  if (o.source === 'mobile_order') {
    return `<h2 class="section">Pickup details</h2><div class="card pad"><div class="pickup-box">
      <strong>${esc(o.venueName)}</strong> · Order <strong>#${esc(o.moOrderNumber)}</strong><br>
      ${o.moPickup === 'locker' ? 'Locker pickup: scan this QR at the locker screen.' : 'Counter pickup: give the order number and the name on the order.'}
      ${o.pickupCode ? `<br>Locker / name: <strong>${esc(o.pickupCode)}</strong>` : ''}
      ${o.hasReceipt ? `<img src="/api/orders/${o.id}/receipt" alt="Transact receipt QR">` : `<div class="notice amber" style="margin-top:12px">${icon('alert')}<span>No receipt QR attached. Ask the requester for it in the chat.</span></div>`}
    </div><div class="hint">Turn your screen brightness up before scanning.</div></div>`;
  }
  return `<h2 class="section">Shopping list</h2><div class="card pad"><div class="pickup-box">
    <strong>${esc(o.venueName)}</strong><br>${esc(o.items).replace(/\n/g, '<br>')}<br><span class="small">Expected about ${money(o.estCostCents)}. Keep the receipt: the requester pays you back at handoff.</span>
  </div></div>`;
}

function rateBox(o) {
  const stars = (n, dis) => [1, 2, 3, 4, 5].map((s) => `<button type="button" data-s="${s}" class="${s <= n ? 'on' : ''}" ${dis ? 'disabled' : ''} aria-label="${s} stars">★</button>`).join('');
  if (o.myRating) return `<h2 class="section">Your rating</h2><div class="card pad center"><div class="stars">${stars(o.myRating.stars, true)}</div>${o.myRating.comment ? `<p class="small">"${esc(o.myRating.comment)}"</p>` : ''}</div>`;
  return `<h2 class="section">Rate ${o.role === 'requester' ? 'your courier' : 'the requester'}</h2>
    <div class="card pad">
      <div class="stars" id="stars">${stars(0)}</div>
      <input id="rateComment" placeholder="Anything to add? (optional)" maxlength="300" style="margin-top:12px">
      <button class="btn btn-block" id="rateBtn">Submit rating</button>
      <p class="small center" style="margin-bottom:0">5 stars gives them +3 points; 1 or 2 stars costs them 5.</p>
    </div>`;
}

// ---------------------------------------------------------------- deliver: courier board
async function renderDeliver() {
  const my = navSeq;
  const [board, all, me] = await Promise.all([api('GET', '/api/board'), api('GET', '/api/orders'), api('GET', '/api/me')]);
  if (isStale(my)) return;
  state.me = me;
  syncTracking(all);
  const myJobs = all.filter((o) => o.role === 'courier' && LIVE.includes(o.status));
  const { zones } = state.campus;
  const myVenues = new Set(myJobs.map((j) => j.venueId));
  const byVenue = {};
  for (const j of board.jobs) (byVenue[j.venueId] ||= []).push(j);
  const restricted = me.reputation.standing === 'restricted';
  const full = board.active >= board.maxActive || restricted;
  const hereZone = zones.find((z) => z.id === (board.dutyZone || me.defaultZone));
  const byPlace = {};
  for (const j of board.jobs) {
    const v = venueOf(j.venueId);
    if (!v) continue;
    const c = (byPlace[`${v.lat},${v.lng}`] ||= { venue: { lat: v.lat, lng: v.lng, name: v.building || v.name }, count: 0 });
    c.count += 1;
  }
  const clusters = Object.values(byPlace);

  const rel = me.reputation.courierReliability;
  view.innerHTML = `
    <div class="page-head"><div><h1>Deliver</h1><p class="sub" style="margin:0">Earn fees and points between classes.</p></div></div>
    ${me.reputation.standing !== 'good' ? standingNotice(me.reputation) : ''}
    <div class="cols" style="margin-top:16px">
      <div>
        <div class="card duty ${board.onDuty ? 'on' : ''}">
          <div class="duty-top">
            <div><div class="k">${board.onDuty ? '● On duty' : 'Off duty'}</div>
              <div class="t">${board.onDuty ? 'Watching for requests' : 'Ready to earn?'}</div></div>
            <button class="btn ${board.onDuty ? 'btn-light' : 'btn-green'}" id="dutyBtn">${board.onDuty ? 'Go off duty' : 'Go on duty'}</button>
          </div>
          <label class="near"><span>Near</span><select id="dutyZone">${zones.map((z) => `<option value="${z.id}" ${z.id === hereZone?.id ? 'selected' : ''}>${esc(z.name)}</option>`).join('')}</select></label>
          <div class="earn">
            <div><strong>${money(me.stats.earnedCents)}</strong><span>Earned</span></div>
            <div><strong>${me.stats.delivered}</strong><span>Deliveries</span></div>
            <div><strong>${me.rating.avg ?? '–'}</strong><span>Rating</span></div>
            <div><strong>${rel != null ? rel + '%' : '–'}</strong><span>Reliable</span></div>
          </div>
        </div>
        ${myJobs.length ? `<h2 class="section">Your deliveries <span class="count">${board.active}/${board.maxActive}</span></h2>${myJobs.map(liveBanner).join('')}` : ''}
        <h2 class="section">Open requests <span class="count">${board.jobs.length}</span></h2>
        ${board.jobs.length ? `<div class="offers">${board.jobs.map((j) => jobItem(j, myVenues, byVenue, full)).join('')}</div>` : `<div class="card"><div class="empty">${icon('bike')}<br>No open requests right now.<br>${board.onDuty ? "You're on duty: we'll ping you." : 'Go on duty to get pinged.'}</div></div>`}
        <p class="small center">Best pay per minute of walking first, from where you are.</p>
      </div>
      <div class="sticky">
        <div class="card"><div class="map board-map">${mapSlot('board', { jobs: clusters, me: geo.status === 'on' ? geo.last : null, height: 420 })}
          <div class="legend"><span><i style="background:var(--accent)"></i>Open requests by pickup</span>${geo.status === 'on' ? '<span><i style="background:#2b7bc0"></i>You</span>' : ''}</div></div>
          <div class="pad"><h3>Courier rules</h3>
            <div class="small" style="line-height:1.6">+10 per delivery, +3 if within 30 min of accepting, +3 per 5-star rating.<br>
            Handing a job back after 3 minutes: −5 and a strike. Not picked up within ${state.campus.staleAcceptMinutes} minutes: the job is released, −15 and a strike.<br>
            ${state.campus.reputation.restrictStrikes} strikes in 30 days pauses accepting.</div>
          </div>
        </div>
      </div>
    </div>`;

  const zoneSel = $('#dutyZone');
  const setDuty = async (on) => {
    state.me = await api('POST', '/api/duty', { on, zone: zoneSel.value });
    if (on && 'Notification' in window && Notification.permission === 'default') Notification.requestPermission();
    await refresh();
  };
  act($('#dutyBtn'), () => setDuty(!board.onDuty));
  zoneSel.addEventListener('change', () => setDuty(board.onDuty).catch((e) => toast(e.message, 'err')));

  $$('[data-accept]').forEach((b) => act(b, async () => {
    const o = await api('POST', `/api/orders/${b.dataset.accept}/accept`);
    toast('Accepted. Pickup details unlocked, and your location is now shared with the requester.');
    setTracking(true);
    location.hash = `#/order/${o.id}`;
  }));
}

function jobItem(j, myVenues, byVenue, full) {
  const sameRun = myVenues.has(j.venueId);
  const cluster = byVenue[j.venueId].length;
  const r = j.requester || {};
  return `<div class="offer">
    <div class="offer-top">
      <div><div class="offer-fee">${money(j.feeCents)}</div>
        <div class="small">${j.totalMin ? `~${j.totalMin} min · ${money(Math.round(j.feeCents / j.totalMin))}/min` : ago(j.createdAt)}</div></div>
      ${venueBadge(j.venueId, j.venueName)}
    </div>
    <div class="route-v">
      <div><i class="dot"></i><span><strong>${esc(j.venueName)}</strong><span class="small">${j.toPickupMin != null ? `${j.toPickupMin} min from you · ` : ''}${j.source === 'mobile_order' ? (j.moPickup === 'locker' ? 'locker' : 'counter') : 'buy it there'}</span></span></div>
      <div><i class="dot drop"></i><span><strong>${esc(j.zoneName)}</strong><span class="small">${j.walkMin ? `${j.walkMin} min walk after pickup` : ''}${j.deliverBy ? ` · by ${esc(j.deliverBy)}` : ''}</span></span></div>
    </div>
    <div class="badges">
      ${j.source === 'mobile_order' ? (j.moReady ? '<span class="badge green">Ready now</span>' : '<span class="badge plain">Preparing</span>') : `<span class="badge orange">${icon('cart')} Buy ~${money(j.estCostCents)}</span>`}
      ${lockerChip(j)}
      ${sameRun ? '<span class="badge green">Same pickup as your job</span>' : cluster > 1 ? `<span class="badge">${cluster} from here</span>` : ''}
      ${r.standing && r.standing !== 'good' ? `<span class="badge red">${icon('alert')} Recent strikes</span>` : ''}
    </div>
    <div class="small" style="margin-top:10px">${esc(r.name || '')} ${levelPill(r.level)} · ${r.requesterReliability != null ? `${r.requesterReliability}% reliable` : 'new customer'} · posted ${ago(j.createdAt)}</div>
    ${j.items ? `<div class="small items">${esc(j.items)}</div>` : ''}
    <div class="job-actions">
      <button class="btn btn-accent" data-accept="${j.id}" ${full ? 'disabled' : ''}>Accept ${money(j.feeCents)}</button>
      <a class="btn btn-light" href="#/order/${j.id}">Details</a>
    </div>
  </div>`;
}

// ---------------------------------------------------------------- rewards
async function renderRewards() {
  const my = navSeq;
  const me = await api('GET', '/api/me');
  if (isStale(my)) return;
  state.me = me; renderChrome();
  const rep = me.reputation;
  const { rules, levels, restrictStrikes } = state.campus.reputation;
  const cur = levels.find((l) => l.name === rep.level);
  const pct = rep.nextLevel ? Math.max(0, Math.min(100, ((rep.points - cur.min) / (rep.nextLevel.at - cur.min)) * 100)) : 100;
  const ruleRow = ([, r]) => `<div><span class="label">${esc(r.label)}${r.strike ? ' <span class="badge red">strike</span>' : ''}</span><span class="points ${r.points >= 0 ? 'pos' : 'neg'}">${r.points > 0 ? '+' : ''}${r.points}</span></div>`;

  view.innerHTML = `
    <div class="page-head"><div><h1>Rewards</h1><p class="sub" style="margin:0">Reliable couriers and customers level up. Flaky ones get paused.</p></div></div>
    ${rep.standing !== 'good' ? standingNotice(rep) : ''}
    <div class="cols even" style="margin-top:16px">
      <div>
        <div class="card pad">
          <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:12px">
            <div><div class="small">Your level</div><div class="big-number">${esc(rep.level)}</div></div>
            <div style="text-align:right"><div class="small">Points</div><div class="big-number points ${rep.points >= 0 ? '' : 'neg'}">${rep.points}</div></div>
          </div>
          <div class="progress" style="margin-top:18px"><div style="width:${pct}%"></div></div>
          <div class="small" style="margin-top:8px">${rep.nextLevel ? `${rep.nextLevel.at - rep.points} points to ${rep.nextLevel.name}` : 'Top level reached'}</div>
          <div class="badges" style="margin-top:12px">${levels.map((l) => `<span class="level ${l.name}" style="opacity:${rep.points >= l.min ? 1 : 0.4}">${l.name} ${l.min}+</span>`).join('')}</div>
        </div>
        <div class="card pad">
          <h3>Strikes in the last 30 days: ${rep.strikes}</h3>
          <div class="strikes" style="margin:12px 0 10px">${Array.from({ length: restrictStrikes }, (_, i) => `<span class="${i < rep.strikes ? 'on' : ''}"></span>`).join('')}</div>
          <div class="small">At ${restrictStrikes} strikes your account is restricted: no accepting jobs, and only 1 active request. Each strike expires 30 days after it happened.</div>
        </div>
        <div class="card stats" style="grid-template-columns:repeat(2,1fr)">
          <div><strong>${rep.courierReliability != null ? rep.courierReliability + '%' : '–'}</strong><span>Courier reliability</span></div>
          <div><strong>${rep.requesterReliability != null ? rep.requesterReliability + '%' : '–'}</strong><span>Customer reliability</span></div>
        </div>
        <p class="small">Others see your level and reliability before they accept your request or hand you their food.</p>
      </div>
      <div>
        <h2 class="section" style="margin-top:0">How points work</h2>
        <div class="card rows">${Object.entries(rules).map(ruleRow).join('')}</div>
        <h2 class="section">Recent activity</h2>
        <div class="card rows">${rep.history.length ? rep.history.map((e) => `<a href="#/order/${e.orderId}"><span class="label">${esc(e.label)}<br><span class="small">Order #${e.orderId} · ${ago(e.createdAt)}</span></span><span class="points ${e.points >= 0 ? 'pos' : 'neg'}">${e.points > 0 ? '+' : ''}${e.points}</span></a>`).join('') : '<div class="empty">No points yet. Finish a delivery to get started.</div>'}</div>
      </div>
    </div>`;
}

// ---------------------------------------------------------------- profile
async function renderProfile() {
  const my = navSeq;
  const m = await api('GET', '/api/me');
  if (isStale(my)) return;
  state.me = m; renderChrome();
  const { zones } = state.campus;
  view.innerHTML = `
    <div class="page-head"><div style="display:flex;gap:16px;align-items:center">
      <span class="avatar lg">${esc(initials(m.name))}</span>
      <div><h1>${esc(m.name)}</h1><div class="small">${esc(m.email)}</div><div style="margin-top:6px">${levelPill(m.reputation.level)}</div></div>
    </div></div>
    <div class="card stats" style="margin-top:16px">
      <div><strong>${m.stats.delivered}</strong><span>Delivered</span></div>
      <div><strong>${m.stats.received}</strong><span>Received</span></div>
      <div><strong>${money(m.stats.earnedCents)}</strong><span>Fees earned</span></div>
      <div><strong>${m.rating.avg ?? '–'}</strong><span>Rating (${m.rating.count})</span></div>
    </div>
    <div class="cols" style="margin-top:6px">
      <form id="profileForm">
        <h2 class="section">You</h2>
        <div class="card pad">
          <label for="pName" style="margin-top:0">Name</label><input id="pName" value="${esc(m.name)}" maxlength="80">
          <div class="grid2">
            <div><label for="pPhone">Phone <span class="opt">(only your match sees it)</span></label><input id="pPhone" type="tel" value="${esc(m.phone)}" maxlength="30"></div>
            <div><label for="pPay">Payment handle</label><input id="pPay" value="${esc(m.payHandle)}" placeholder="@venmo-handle" maxlength="60"></div>
          </div>
        </div>
        <h2 class="section">Where you live</h2>
        <div class="card pad">
          <label for="pZone" style="margin-top:0">Area</label>
          <select id="pZone"><option value="">Choose…</option>${zones.map((z) => `<option value="${z.id}" ${z.id === m.defaultZone ? 'selected' : ''}>${esc(z.name)}</option>`).join('')}</select>
          <label for="pBuilding">Building and room</label><input id="pBuilding" value="${esc(m.defaultBuilding)}" maxlength="80">
        </div>
        <h2 class="section">As a courier</h2>
        <div class="card pad">
          <div class="grid2">
            <div><label for="pVehicle" style="margin-top:0">Getting around</label>
              <select id="pVehicle">${['walk', 'bike', 'scooter', 'car'].map((v) => `<option ${v === m.courierVehicle ? 'selected' : ''}>${v}</option>`).join('')}</select></div>
            <div><label for="pBio" style="margin-top:0">Short bio</label><input id="pBio" value="${esc(m.courierBio)}" maxlength="200" placeholder="Around Tink between classes"></div>
          </div>
        </div>
        <button class="btn btn-block" id="saveProfile">Save profile</button>
      </form>
      <div>
        <h2 class="section">App</h2>
        <div class="card rows">
          <div><span class="ico">${icon('download')}</span><span class="label">Install on this device<br><span class="small">${installHint()}</span></span>
            <button class="btn btn-small btn-light" id="installBtn" ${state.installPrompt ? '' : 'hidden'}>Install</button></div>
          <div><span class="ico">${icon('nav')}</span><span class="label">Location<br><span class="small">Shared only while you have an active delivery, only with that requester. Pickup and drop-off are checked against it. The trail is deleted after 7 days.</span></span></div>
          <a href="#/rewards"><span class="ico">${icon('trophy')}</span><span class="label">Rewards and strikes</span></a>
        </div>
        <h2 class="section">Safety</h2>
        <div class="card rows">
          <div><span class="ico">${icon('shield')}</span><span class="label">Meet in lobbies and public spaces, not inside rooms.</span></div>
          <div><span class="ico">${icon('lock')}</span><span class="label">Never share your Transact login or CaseOneCard. The receipt QR is enough.</span></div>
        </div>
        <button class="btn btn-block btn-light" id="logoutBtn">${icon('logout')} Log out</button>
      </div>
    </div>`;

  act($('#saveProfile'), async () => {
    state.me = await api('PATCH', '/api/me', {
      name: $('#pName').value, phone: $('#pPhone').value, payHandle: $('#pPay').value,
      defaultZone: $('#pZone').value, defaultBuilding: $('#pBuilding').value,
      courierVehicle: $('#pVehicle').value, courierBio: $('#pBio').value,
    });
    renderChrome();
    toast('Profile saved');
  });
  act($('#installBtn'), async () => {
    state.installPrompt.prompt();
    await state.installPrompt.userChoice;
    state.installPrompt = null;
    $('#installBtn').hidden = true;
  });
  act($('#logoutBtn'), async () => {
    await api('POST', '/api/auth/logout');
    setTracking(false);
    state.me = null; state.events?.close(); state.events = null;
    location.hash = '#/login';
  });
}
function installHint() {
  if (window.matchMedia('(display-mode: standalone)').matches) return 'Installed: you are using the app version.';
  if (state.installPrompt) return 'Adds CaseDelivered to your home screen or desktop.';
  if (/iphone|ipad/i.test(navigator.userAgent)) return 'In Safari: Share → Add to Home Screen.';
  return 'Use your browser menu: "Install app" or "Add to Home screen".';
}

// ---------------------------------------------------------------- PWA
if ('serviceWorker' in navigator && window.isSecureContext) navigator.serviceWorker.register('/sw.js').catch(() => {});
window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); state.installPrompt = e; });

// ---------------------------------------------------------------- boot
async function boot() {
  state.campus ||= await api('GET', '/api/campus');
  try { state.me = await api('GET', '/api/me'); } catch { state.me = null; }
  view.classList.remove('bare');
  if (state.me) {
    connectEvents();
    api('GET', '/api/orders').then(syncTracking).catch(() => {});
    if (location.hash === '#/login') { location.hash = '#/'; return; }
  }
  await router();
}
boot();
