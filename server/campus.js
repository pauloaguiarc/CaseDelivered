// Campus geography: where food comes from (venues) and where it goes (zones).
//
// Coordinates are APPROXIMATE, zone-level points, good enough to rank jobs and
// estimate walking time. They are not a map. Check and correct them (and the
// venue list) against the real campus before anyone relies on the numbers.

export const VENUES = [
  {
    id: 'den',
    name: 'The Den',
    area: 'Location to confirm',
    lat: 41.5083, lng: -81.6085,
    mobileOrder: true,
    pickup: 'locker',
    verify: true, // seen in a Mobile/Web Order screenshot; its building is not confirmed
  },
  { id: 'leutner', name: 'Leutner Commons', area: 'North Residential Village', lat: 41.5134, lng: -81.6052, mobileOrder: true, pickup: 'counter' },
  { id: 'fribley', name: 'Fribley Commons', area: 'South Residential Village', lat: 41.5009, lng: -81.6026, mobileOrder: true, pickup: 'counter' },
  { id: 'tink', name: 'Tinkham Veale University Center', area: 'Tink food court', lat: 41.5083, lng: -81.6085, mobileOrder: true, pickup: 'counter' },
  { id: 'ksl', name: 'Kelvin Smith Library café', area: 'KSL', lat: 41.5072, lng: -81.6096, mobileOrder: false, pickup: 'counter' },
  { id: 'uptown', name: 'Uptown restaurants', area: 'Euclid Ave', lat: 41.5099, lng: -81.6045, mobileOrder: false, pickup: 'counter' },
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

export const venueById = (id) => VENUES.find((v) => v.id === id) || null;
export const zoneById = (id) => ZONES.find((z) => z.id === id) || null;

const WALK_M_PER_MIN = 80;   // ~4.8 km/h
const PATH_FACTOR = 1.3;     // paths are not straight lines

function metres(a, b) {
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
