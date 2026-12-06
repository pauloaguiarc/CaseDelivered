// Reputation: a points ledger that rewards finished deliveries and penalises the behaviour
// that hurts the other person (late cancels, abandoned jobs, no-shows).
//
// Two numbers come out of it:
//  - points: lifetime total, which sets a level (Bronze → Platinum). Pure motivation.
//  - strikes: bad events in the last 30 days. Strikes, not points, trigger restrictions,
//    so someone with 500 points can't coast on them while cancelling every order.

export const RULES = {
  delivered:     { points: 10, label: 'Delivered an order' },
  fast_delivery: { points: 3, label: 'Delivered within 30 minutes of accepting' },
  received:      { points: 5, label: 'Received an order' },
  five_star:     { points: 3, label: 'Got a 5-star rating' },
  low_rating:    { points: -5, label: 'Got a 1 or 2-star rating' },
  late_release:  { points: -5, label: 'Handed a job back after the 3-minute grace period', strike: true },
  abandoned:     { points: -15, label: "Accepted a job but didn't pick it up in time", strike: true },
  late_cancel:   { points: -10, label: 'Cancelled after a courier accepted', strike: true },
  no_show:       { points: -20, label: "Didn't meet the courier at drop-off", strike: true },
  no_show_comp:  { points: 5, label: 'Waited at drop-off for a no-show' },
};

export const LEVELS = [
  { name: 'Bronze', min: 0 },
  { name: 'Silver', min: 100 },
  { name: 'Gold', min: 300 },
  { name: 'Platinum', min: 750 },
];

export const STRIKE_WINDOW_DAYS = 30;
export const WARN_STRIKES = 2;
export const RESTRICT_STRIKES = 3;

export function award(db, userId, orderId, kind) {
  const rule = RULES[kind];
  if (!rule || !userId) return;
  db.prepare('INSERT OR IGNORE INTO rep_events (user_id, order_id, kind, points) VALUES (?, ?, ?, ?)')
    .run(userId, orderId, kind, rule.points);
}

export function revoke(db, userId, orderId, kinds) {
  for (const kind of kinds) db.prepare('DELETE FROM rep_events WHERE user_id = ? AND order_id = ? AND kind = ?').run(userId, orderId, kind);
}

export function summary(db, userId, { history = false } = {}) {
  const points = db.prepare('SELECT COALESCE(SUM(points), 0) p FROM rep_events WHERE user_id = ?').get(userId).p;
  const strikeKinds = Object.keys(RULES).filter((k) => RULES[k].strike);
  const strikes = db.prepare(`SELECT COUNT(*) n FROM rep_events WHERE user_id = ? AND kind IN (${strikeKinds.map(() => '?').join(',')})
    AND created_at > datetime('now', ?)`).get(userId, ...strikeKinds, `-${STRIKE_WINDOW_DAYS} days`).n;

  const count = (kinds) => db.prepare(`SELECT COUNT(*) n FROM rep_events WHERE user_id = ? AND kind IN (${kinds.map(() => '?').join(',')})`).get(userId, ...kinds).n;
  const delivered = count(['delivered']);
  const courierBad = count(['late_release', 'abandoned']);
  const received = count(['received']);
  const requesterBad = count(['late_cancel', 'no_show']);
  const pct = (good, bad) => (good + bad ? Math.round((100 * good) / (good + bad)) : null);

  let level = LEVELS[0];
  for (const l of LEVELS) if (points >= l.min) level = l;
  const next = LEVELS[LEVELS.indexOf(level) + 1] || null;

  const out = {
    points,
    level: level.name,
    nextLevel: next ? { name: next.name, at: next.min } : null,
    strikes,
    standing: strikes >= RESTRICT_STRIKES ? 'restricted' : strikes >= WARN_STRIKES ? 'warning' : 'good',
    courierReliability: pct(delivered, courierBad),
    requesterReliability: pct(received, requesterBad),
  };
  if (history) {
    out.history = db.prepare('SELECT kind, points, order_id orderId, created_at createdAt FROM rep_events WHERE user_id = ? ORDER BY id DESC LIMIT 30')
      .all(userId).map((e) => ({ ...e, label: RULES[e.kind]?.label || e.kind }));
  }
  return out;
}
