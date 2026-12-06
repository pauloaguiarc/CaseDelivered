# CaseDelivered

Student-to-student delivery on campus. Students post what they need brought to them. Other students on duty pick it up and walk it over for a small fee. It is built to sit on top of **Mobile/Web Order** instead of replacing it.

A student project. It is not affiliated with or endorsed by the university or its dining services.

## Run it

Requires Node.js 22.13 or newer (it uses Node's built-in SQLite, so there is nothing to `npm install`).

```powershell
npm start
```

Open http://localhost:3000. Set `PORT` to use another port.

```powershell
npm test
```

The tests drive the whole API: sign-up, a Mobile/Web Order request, the courier board, accepting, pickup, the PIN handoff, ratings, and the privacy rules.

### Demo accounts (local dev only)

On first run, with an empty database, the server creates two verified accounts and one open request:

| Account | Role in the demo | Password |
|---|---|---|
| `alex.demo@case.edu` | requester with an open Mobile/Web Order request | `demo-pass-1` |
| `sam.demo@case.edu` | courier | `demo-pass-1` |

Delete `data/casedelivered.db` to start over. Set `SEED_DEMO=0` to skip the demo data. In production (`NODE_ENV=production`) no demo data is created and sign-up codes are not shown on screen.

## What it does

**Accounts.** Only `@case.edu` emails can sign up (change with `ALLOWED_EMAIL_DOMAINS`). Sign-up sends a 6-digit code. No email provider is wired up yet: in dev the code appears on screen and in the server console. Everyone has one account and can both request and deliver, like switching to driver mode.

**Requesting.** Two kinds of request:

1. **"I ordered on Mobile/Web Order."** You order and pay in Mobile/Web Order as usual, with your meal plan or CaseCash. Then you post the order number, the pickup method (locker or counter) and a screenshot of the receipt QR. The courier never handles money for the food.
2. **"Courier buys it for me."** A shopping list plus an estimated cost. You pay the courier back at handoff.

Either way you choose the drop-off area, building and room, handoff notes, an optional deliver-by time, and the courier fee. The app suggests a fee from the walking distance: $1.50 plus $0.25 per minute, at least $2.

**Delivering.** The Deliver tab has an on-duty switch and an "I'm near" area. Open requests are ranked by fee per minute of walking from where you are. Requests from the same pickup as a job you already have are flagged, so you can batch them (up to 3 at once). Accepting unlocks the private details: full order number, receipt QR, locker code, exact room.

**Tracking.** It uses the same 4-step tracker idea as Mobile/Web Order: Requested → Accepted → Picked up → Delivered, plus an "at the drop-off" state. Updates are live (Server-Sent Events), and there is a chat on each order.

**Handoff.** The requester's screen shows a 4-digit PIN. The courier can only mark the order delivered by entering it, which stops "delivered" claims for food that never arrived. After 5 wrong PINs the courier is locked out, and the requester can tap "I got it" instead.

**Trust.** Both sides rate each other, and each order has a "report a problem" button. Phone and payment handle are only shared between the two people on an order. Couriers see only the requester's first name until they accept.

## How it connects to Mobile/Web Order

There is no public API for Mobile/Web Order, so the connection works in levels. Level 1 is built. Level 2 needs a check of what notifications the system actually sends. Level 3 needs Dining Services.

### Level 1: locker relay (built)

The receipt QR is the key to the locker. The requester orders normally and shares that QR (and the order number) only with the courier who accepts. The courier scans it from their own phone at the locker. This means:

- no meal swipes or CaseCash change hands, because the requester paid Mobile/Web Order directly;
- no one shares a login or ID card;
- the requester taps "Mobile Order says Ready" when the order screen flips to **Ready**, and couriers see a green "Ready now" badge.

**Check first:** confirm with Dining that a locker QR shown on someone else's phone opens the locker, and that a friend collecting your order is allowed. Test with a real order before telling anyone it works.

### Level 2: automatic "Ready" status

Right now the requester taps Ready by hand. To automate it, find out what Mobile/Web Order sends when an order is ready (push notification, text or email):

- **Email:** each user sets a forwarding rule to an inbound CaseDelivered address. The server reads the order number and status and updates the request.
- **Push notification on Android:** a small companion app with notification access can catch the "ready" notification and post it to the API.

Either way, users opt in. Do not scrape the Mobile/Web Order site with a student's login: that means holding their password and probably breaks the terms of use.

### Level 3: official integration (needs Dining Services)

The real prize is a **"Deliver to me"** option inside Mobile/Web Order itself, fulfilled by student couriers. To pitch it, find out who runs the ordering platform for campus dining and ask for:

- an order-status webhook or API (ends the manual Ready tap);
- a delivery fee added at checkout and paid through the meal plan, so couriers get paid without Venmo;
- one or two **courier lockers** in each residential village, so couriers can drop off without dorm card access.

## Ideas to make it better

Ranked roughly by value for effort:

1. **Campus single sign-on** in place of email codes. It proves someone is a student with no email provider and no passwords to store.
2. **"Heading there anyway" runs.** A courier posts "Leaving Leutner for the Village at 115 in 15 min, can carry 3." Requesters join the run. This matches how students actually move around campus, and it is the cheapest delivery possible.
3. **Floor and group orders.** Five people on one floor, one courier, one fee split five ways.
4. **Scheduled deliveries.** "Lunch to Nord Hall at 12:50 every Tuesday and Thursday," set around a class schedule.
5. **Sick or injured mode.** Free or priority delivery for students who can't walk to the dining hall, possibly run with Disability Resources or student health. Good for the pitch to the university, too.
6. **Late-night library runs.** Delivery to a KSL table number during finals.
7. **In-app payments** (for example Stripe Connect) in place of off-platform Venmo, with the fee held until the PIN handoff. Needs a business entity and tax handling (1099s), so it comes after proving demand.
8. **Web push notifications**, so couriers on duty get pinged with the app closed. Currently alerts only reach an open tab.
9. **Courier perks.** Streaks, a weekly leaderboard, and a "trusted courier" badge after 20 deliveries at 4.8★ or higher.
10. **Tamper-evident bags.** Ask the venues to seal delivery orders with a sticker.

## Before a real launch

- **Rules.** Ask Student Activities or Dining whether students may run a paid delivery service, whether it needs to be a registered student organization, and whether couriers may enter other residence halls. The app defaults to lobby meetups because couriers usually can't.
- **Money.** Fees are paid off-platform (each person adds a Venmo or Zelle handle). Never move meal plan or CaseCash funds between students.
- **Safety.** Meet in lobbies, PIN handoffs, ratings, reports. Someone has to read the reports: they are stored in the `reports` table and logged to the console, but there is no admin screen yet.
- **Campus data.** The venues and drop-off areas in `server/campus.js` have approximate coordinates. **The Den's building is not confirmed.** Correct the list and coordinates before relying on walking times or fee suggestions.
- **Hosting.** Run behind HTTPS (cookies are marked `Secure` when `NODE_ENV=production`). Back up the SQLite file, or move to Postgres when it outgrows one server.

## Project layout

```
server/
  index.js     starts the server, seeds demo data in dev
  app.js       HTTP API, auth, order rules, live updates
  db.js        SQLite schema (node:sqlite)
  campus.js    venues, drop-off areas, walking time, fee suggestion
public/
  index.html   app shell
  app.js       single-page app (no build step)
  styles.css
test/
  flow.test.js end-to-end API tests
```
