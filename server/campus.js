// Campus geography: where food comes from (venues) and where it goes (zones).
//
// Venue list follows CWRU Dining's campus-locations page and the Transact Mobile Ordering page
// (checked 2026-12-05). Coordinates are APPROXIMATE, area-level points: good enough to rank jobs,
// estimate walking time and sanity-check a courier's GPS, not a map. Correct them on site.

const AREA = {
  north:   { lat: 41.5136, lng: -81.6056 },   // North Residential Village
  central: { lat: 41.5083, lng: -81.6085 },   // Tinkham Veale / Thwing
  quad:    { lat: 41.5027, lng: -81.6077 },   // Main Quad / Tomlinson
  south:   { lat: 41.5007, lng: -81.6028 },   // South Residential Village
  health:  { lat: 41.5043, lng: -81.6060 },   // Health Sciences (BRB)
  west:    { lat: 41.5022, lng: -81.6215 },   // Health Education Campus
  ksl:     { lat: 41.5072, lng: -81.6096 },
};

const v = (id, name, area, areaKey, extra = {}) => ({ id, name, area, ...AREA[areaKey], mobileOrder: true, pickup: 'counter', ...extra });

export const VENUES = [
  // North Campus
  v('den', 'The Den by Denny\'s', 'North Campus', 'north', { pickup: 'locker', lockerHoldMin: 15 }),
  v('knightbytes', 'Knight Bytes', 'North Campus', 'north'),
  v('spartie', 'Spartie Mart / Fujisan', 'North Campus', 'north'),
  v('leutner', 'Leutner Commons', 'North Campus', 'north', { note: 'Mobile ordering late night only' }),
  // Central Campus
  v('tvuc-dunkin', 'Dunkin\' (Tink)', 'Central Campus', 'central'),
  v('tvuc-choolaah', 'Choolaah (Tink)', 'Central Campus', 'central'),
  v('tvuc-med23', 'Med23 (Tink)', 'Central Campus', 'central'),
  v('tvuc-pk', 'PK@CWRU (Tink)', 'Central Campus', 'central'),
  v('jolly', 'The Jolly Scholar', 'Central Campus', 'central'),
  v('jollys-pizza', 'Jolly\'s Pizza', 'Central Campus', 'central'),
  // Main Quad
  v('tom-subway', 'Subway (Tomlinson)', 'Main Quad', 'quad'),
  v('tom-taco', 'Local Taco (Tomlinson)', 'Main Quad', 'quad'),
  v('tom-ramen', 'The Ramen Bar (Tomlinson)', 'Main Quad', 'quad'),
  // South Campus
  v('carlton-honey', 'Carlton Hot Honey', 'South Campus', 'south'),
  v('elephant', 'Elephant Step Inn @ Fribley', 'South Campus', 'south'),
  v('southside', 'Southside Scholar @ Carlton', 'South Campus', 'south'),
  v('fribley', 'Fribley Commons', 'South Campus', 'south', { note: 'Mobile ordering late night only' }),
  // Health Sciences and West Campus
  v('brb-starbucks', 'Starbucks (BRB)', 'Health Sciences', 'health'),
  v('hec-kitchen', 'HEC Kitchen', 'West Campus', 'west'),
  v('press', 'Press & Bakery', 'West Campus', 'west'),
  // No mobile ordering: courier buys it
  v('ksl', 'Cramelot Café (KSL)', 'Kelvin Smith Library', 'ksl', { mobileOrder: false }),
  v('nrv-starbucks', 'Starbucks at NRV', 'North Campus', 'north', { mobileOrder: false }),
];

export const ZONES = [
  { id: 'nrv', name: 'North Residential Village', lat: 41.5138, lng: -81.6060 },
  { id: 'v115', name: 'The Village at 115', lat: 41.5126, lng: -81.6033 },
  { id: 'srv', name: 'South Residential Village', lat: 41.5005, lng: -81.6035 },
  { id: 'quad', name: 'Case Quad', lat: 41.5030, lng: -81.6080 },
  { id: 'mather', name: 'Mather Quad', lat: 41.5078, lng: -81.6070 },
  { id: 'tink', name: 'Tink / Thwing', lat: 41.5080, lng: -81.6084 },
  { id: 'ksl', name: 'Kelvin Smith Library', lat: 41.5071, lng: -81.6096 },
  { id: 'uptown', name: 'Uptown / Euclid Ave', lat: 41.5097, lng: -81.6045 },
  { id: 'hec', name: 'Health Education Campus', lat: 41.5022, lng: -81.6215 },
];

export const venueById = (id) => VENUES.find((x) => x.id === id) || null;
export const zoneById = (id) => ZONES.find((z) => z.id === id) || null;

const WALK_M_PER_MIN = 80;   // ~4.8 km/h
const PATH_FACTOR = 1.3;     // paths are not straight lines

/** Straight-line distance in metres between two {lat, lng}. */
export function metres(a, b) {
  const R = 6371000;
  const rad = (d) => (d * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

/** Walking minutes between two places (anything with lat/lng). Minimum 2. */
export function walkMinutes(a, b) {
  if (!a || !b) return null;
  return Math.max(2, Math.round((metres(a, b) * PATH_FACTOR) / WALK_M_PER_MIN));
}

/** Suggested courier fee in cents: $1.50 base + $0.25 per walking minute, at least $2, rounded to 25c. */
export function suggestFeeCents(minutes) {
  const raw = 150 + 25 * (minutes || 0);
  return Math.max(200, Math.round(raw / 25) * 25);
}
