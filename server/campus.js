// Campus geography: where food comes from (venues) and where it goes (zones).
//
// Venue list follows CWRU Dining's campus-locations page and the Transact Mobile Ordering page
// (checked 2026-12-05). Coordinates are building positions from OpenStreetMap (checked 2026-12-05),
// good enough for a street map and for checking a courier's GPS within a few dozen metres.
// "unverified" marks a venue whose building we could not confirm: check those on site.

const B = {
  den:      { building: 'The Den', lat: 41.51202, lng: -81.60605 },
  leutner:  { building: 'Leutner Commons', lat: 41.51362, lng: -81.60606 },
  wade:     { building: 'Wade Commons', lat: 41.51300, lng: -81.60534 },
  nrvSbux:  { building: 'Starbucks, North Campus', lat: 41.51242, lng: -81.60452 },
  tink:     { building: 'Tinkham Veale University Center', lat: 41.50819, lng: -81.60890 },
  thwing:   { building: 'Thwing Center', lat: 41.50752, lng: -81.60820 },
  jollys:   { building: "Jolly's Pizza & Pub", lat: 41.51146, lng: -81.60672 },
  tom:      { building: 'Tomlinson Hall', lat: 41.50403, lng: -81.60963 },
  carlton:  { building: 'Carlton Commons', lat: 41.50019, lng: -81.60181 },
  fribley:  { building: 'Fribley Commons', lat: 41.50108, lng: -81.60275 },
  brb:      { building: 'Celeste Biomedical Research Building', lat: 41.50497, lng: -81.60435 },
  samson:   { building: 'Samson Pavilion (HEC)', lat: 41.50457, lng: -81.62007 },
  ksl:      { building: 'Kelvin Smith Library', lat: 41.50744, lng: -81.60944 },
};

const v = (id, name, area, at, extra = {}) => ({ id, name, area, ...B[at], mobileOrder: true, pickup: 'counter', ...extra });

export const VENUES = [
  // North Campus
  v('den', "The Den by Denny's", 'North Campus', 'den', { pickup: 'locker', lockerHoldMin: 15, kind: 'diner' }),
  v('knightbytes', 'Knight Bytes', 'North Campus', 'wade', { kind: 'market', unverified: true }),
  v('spartie', 'Spartie Mart / Fujisan', 'North Campus', 'leutner', { kind: 'sushi', unverified: true }),
  v('leutner', 'Leutner Commons', 'North Campus', 'leutner', { note: 'Mobile ordering late night only', kind: 'dining' }),
  // Central Campus
  v('tvuc-dunkin', "Dunkin' (Tink)", 'Central Campus', 'tink', { kind: 'coffee' }),
  v('tvuc-choolaah', 'Choolaah (Tink)', 'Central Campus', 'tink', { kind: 'indian' }),
  v('tvuc-med23', 'Med23 (Tink)', 'Central Campus', 'tink', { kind: 'bowls' }),
  v('tvuc-pk', 'PK@CWRU (Tink)', 'Central Campus', 'tink', { kind: 'market' }),
  v('jolly', 'The Jolly Scholar', 'Central Campus', 'thwing', { kind: 'burger' }),
  v('jollys-pizza', "Jolly's Pizza", 'Central Campus', 'jollys', { kind: 'pizza' }),
  // Main Quad
  v('tom-subway', 'Subway (Tomlinson)', 'Main Quad', 'tom', { kind: 'sandwich' }),
  v('tom-taco', 'Local Taco (Tomlinson)', 'Main Quad', 'tom', { kind: 'taco' }),
  v('tom-ramen', 'The Ramen Bar (Tomlinson)', 'Main Quad', 'tom', { kind: 'ramen' }),
  // South Campus
  v('carlton-honey', 'Carlton Hot Honey', 'South Campus', 'carlton', { kind: 'chicken' }),
  v('elephant', 'Elephant Step Inn @ Fribley', 'South Campus', 'fribley', { kind: 'diner' }),
  v('southside', 'Southside Scholar @ Carlton', 'South Campus', 'carlton', { kind: 'burger' }),
  v('fribley', 'Fribley Commons', 'South Campus', 'fribley', { note: 'Mobile ordering late night only', kind: 'dining' }),
  // Health Sciences and West Campus
  v('brb-starbucks', 'Starbucks (BRB)', 'Health Sciences', 'brb', { kind: 'coffee' }),
  v('hec-kitchen', 'HEC Kitchen', 'West Campus', 'samson', { kind: 'dining' }),
  v('press', 'Press & Bakery', 'West Campus', 'samson', { kind: 'bakery' }),
  // No mobile ordering: courier buys it
  v('ksl', 'Cramelot Café (KSL)', 'Kelvin Smith Library', 'ksl', { mobileOrder: false, kind: 'coffee' }),
  v('nrv-starbucks', 'Starbucks at NRV', 'North Campus', 'nrvSbux', { mobileOrder: false, kind: 'coffee' }),
];

// Drop-off areas: a central point per area (residence halls are spread around it).
export const ZONES = [
  { id: 'nrv', name: 'North Residential Village', lat: 41.51430, lng: -81.60600 },
  { id: 'v115', name: 'The Village at 115', lat: 41.51250, lng: -81.60420 },
  { id: 'srv', name: 'South Residential Village', lat: 41.50080, lng: -81.60150 },
  { id: 'quad', name: 'Case Quad', lat: 41.50300, lng: -81.60800 },
  { id: 'mather', name: 'Mather Quad', lat: 41.50880, lng: -81.60730 },
  { id: 'tink', name: 'Tink / Thwing', lat: 41.50790, lng: -81.60860 },
  { id: 'ksl', name: 'Kelvin Smith Library', lat: 41.50736, lng: -81.60958 },
  { id: 'uptown', name: 'Uptown / Euclid Ave', lat: 41.50900, lng: -81.60550 },
  { id: 'hec', name: 'Health Education Campus', lat: 41.50490, lng: -81.62000 },
];

/** The part of the map the app shows: main campus plus the Health Education Campus. */
export const CAMPUS_BOUNDS = { north: 41.5175, south: 41.4975, east: -81.5965, west: -81.6250 };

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
