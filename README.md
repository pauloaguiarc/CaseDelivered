# CaseDelivered

Student-to-student delivery on campus. Students post what they need brought to them. Other students on duty pick it up and walk it over for a small fee. It is built to sit on top of CWRU's mobile ordering app, **Transact Mobile Ordering**, instead of replacing it.

A student project. It is not affiliated with or endorsed by the university, CWRU Dining or Transact.

## Run it

Requires Node.js 22.13 or newer (it uses Node's built-in SQLite, so there is nothing to `npm install`).

```powershell
npm start
```

Open http://localhost:3000. Set `PORT` to use another port.

### Test both sides on one computer

1. Start it as a courier who doesn't need GPS. From home you are kilometres from The Den, so the pickup check would refuse you:
   ```powershell
   $env:REQUIRE_COURIER_LOCATION="0"; npm start
   ```
2. Open http://localhost:3000 in a normal window and log in as `alex.demo@case.edu` (the customer).
3. Open a **private/incognito window** (or another browser) and log in as `sam.demo@case.edu` (the courier). Each window keeps its own login.
4. As Alex: tap a place on Home, fill in an order number (any digits work), post the request.
5. As Sam: Deliver → Go on duty → Accept. Alex's screen updates live.
6. As Sam: "I've picked it up", then enter the 4-digit PIN shown on Alex's screen. Both of you can rate and see the points on Rewards.

`npm run dev` does the same but restarts the server when you edit a file. To start over, stop the server and delete the `data` folder.

On a phone on the same Wi-Fi you can open `http://<your computer's IP>:3000` to see the phone layout, but location needs HTTPS (see "Phone and computer" below).

```powershell
npm test
```

The 11 tests drive the whole API: sign-up (including in production mode), a Transact locker request, the courier board, GPS checks at pickup and drop-off, live location privacy, the PIN handoff, ratings, points, strikes and restrictions, no-shows, auto-release of abandoned jobs, and the locker timer.

### Demo accounts (local dev only)

On first run, with an empty database, the server creates two verified accounts and one open request:

| Account | Role in the demo | Password |
|---|---|---|
| `alex.demo@case.edu` | requester with an open Transact locker request | `demo-pass-1` |
| `sam.demo@case.edu` | courier | `demo-pass-1` |

Delete `data/casedelivered.db` to start over. Set `SEED_DEMO=0` to skip the demo data. In production (`NODE_ENV=production`, which Render sets automatically) no demo data is created.

### Settings

| Variable | Default | What it does |
|---|---|---|
| `PORT` | `3000` | HTTP port |
| `ALLOWED_EMAIL_DOMAINS` | `case.edu` | Who can sign up (comma-separated) |
| `GOOGLE_MAPS_API_KEY` | none | Shows Google Maps of campus. Without it the app draws its own simple campus map |
| `GOOGLE_MAPS_MAP_ID` | `DEMO_MAP_ID` | Google map style ID. Google's demo ID is fine for testing; create your own for a launch |
| `HIDE_SIGNUP_CODES` | off | Set to `1` once an email provider sends the codes. Until then the code is shown on the sign-up screen, or nobody could sign up |
| `REQUIRE_COURIER_LOCATION` | on | Set to `0` to let couriers pick up and arrive without sharing GPS (for testing on a computer without location) |
| `NO_SHOW_MINUTES` | `10` | How long a courier waits at the drop-off before they can report a no-show |
| `STALE_ACCEPT_MINUTES` | `45` | An accepted job not picked up by then goes back on the board, and the courier is penalised |

## Deploy on Render

1. On Render: **New → Web Service**, then pick this GitHub repository.
2. Settings:
   - **Build command:** `npm install` (there are no dependencies; it just completes the step)
   - **Start command:** `npm start`
   - Node version comes from `.node-version` (`24.x`, the newest Node 24). Node 22.13 or newer is required for the built-in SQLite.
3. Environment variables: none are needed. Render sets `NODE_ENV=production` itself, which turns on `Secure` cookies and skips the demo accounts. Sign-up codes are still shown on screen, because no email is sent yet.
4. Render gives you an `https://….onrender.com` address, so GPS and installing the app work on phones.

**Free instance caveat:** Render's free web services spin down after 15 minutes without traffic and have no persistent disk, so the SQLite file is **wiped on every spin-down, restart and deploy**. Accounts and orders disappear. That's fine for a single test session, but for anything longer either:
- use a paid instance with a **persistent disk** mounted at, say, `/var/data`, and set `DB_FILE=/var/data/casedelivered.db`, or
- move the data to Postgres (Render has a free Postgres tier). That needs a database rewrite in `server/db.js`.

## Google Maps

The maps (order tracking, the courier board and the new-request summary) use Google Maps when `GOOGLE_MAPS_API_KEY` is set, limited to the campus area, with pins for pickup, drop-off, open requests and the courier's live position. Without a key, or if Google refuses the key, the app falls back to its own schematic map, so nothing breaks.

Getting a key (Google requires a billing account, but there is a free monthly allowance of map loads; a student test stays well inside it, but check Google's current pricing and set a budget alert):

1. Go to the Google Cloud console and create a project.
2. **APIs & Services → Library**: enable **Maps JavaScript API**.
3. **APIs & Services → Credentials → Create credentials → API key**.
4. Restrict the key, because it is visible in the page:
   - Application restrictions: **Websites**, add `http://localhost:3000/*` and `https://YOUR-APP.onrender.com/*`.
   - API restrictions: **Maps JavaScript API** only.
5. Use it:
   - On your computer: `$env:GOOGLE_MAPS_API_KEY="your-key"; npm start`
   - On Render: **Environment → Add environment variable** `GOOGLE_MAPS_API_KEY`, then redeploy.

The app keeps each map open while you stay on a screen, so live courier updates move the pin without loading a new map.

## Phone and computer

It is one web app with two layouts, styled after the big delivery apps: a Home screen to browse campus spots (search, filters, walking time and suggested fee from your dorm), a live order banner, a map-first tracking screen with an ETA, and an earnings-style courier screen.

- **Phone:** bottom tab bar with a big **+** button. It is installable: "Add to Home Screen" on iPhone, "Install app" on Android, which then opens full screen like a native app.
- **Computer (900 px and wider):** sidebar navigation and two-column screens. The order page shows the map and actions next to the details and chat; the courier board shows the job map next to the list. It can be installed from Chrome or Edge too.

It follows the system's light or dark mode.

**For phones you need HTTPS.** Browsers only allow location (and installing the app) on `https://` pages or on `localhost`. Opening `http://192.168.x.x:3000` from a phone on the same Wi-Fi will load the app, but couriers can't share their location, so they can't pick up. To test on real phones, either:

- deploy it somewhere with HTTPS (Render, Railway, Fly.io and similar all work with a Node app), or
- run a tunnel such as Cloudflare Tunnel or ngrok, which gives your laptop a temporary `https://` address.

## What it does

**Accounts.** Only `@case.edu` emails can sign up. Sign-up asks for a 6-digit code. No email provider is wired up yet, so the code appears on the sign-up screen and in the server log. That means the code doesn't yet prove the person owns the address: anyone can sign up with any `@case.edu` address. Fine for testing with friends, not for a launch (see campus single sign-on below).

**Requesting.** Two kinds of request:

1. **"I ordered on Transact."** You order and pay in Transact Mobile Ordering as usual, with your meal plan, CaseCash or a card. You post the order number (pasting the whole "Order ######### Receipt" line works), the pickup method, and a screenshot of the receipt QR. In Chrome on Android and Mac, the app checks that the screenshot actually contains a QR code. The courier never handles money for the food.
2. **"Courier buys it."** A shopping list plus an estimated cost. You pay the courier back at handoff.

The venue list follows CWRU Dining's campus-locations page (checked 2026-12-05), grouped by area. Leutner and Fribley only take mobile orders late at night. The app suggests a fee from the walking distance: $1.50 plus $0.25 per minute, at least $2.

**Delivering.** The Deliver tab has an on-duty switch, an "I'm near" area, and a map of open requests grouped by pickup. Jobs are ranked by fee per minute of walking. Requests from the same pickup as a job you already have are flagged, so you can carry up to 3 at once. Each card shows the requester's level and reliability. Accepting unlocks the full order number, the receipt QR, the locker code and the exact room.

**Tracking.** It uses a tracker like Transact's (Requested → Accepted → Picked up → Delivered) on a campus map, with live updates and a chat on each order.

**Locker countdown.** The Den's lockers clear uncollected orders after 15 minutes at peak times. When the requester taps "Transact says Ready", couriers and the requester see a countdown.

**Handoff.** The requester's screen shows a 4-digit PIN. The courier can only mark the order delivered by entering it. After 5 wrong PINs the requester can tap "I got it" instead.

## Location tracking

While a courier has an active delivery:

- their browser shares GPS every few seconds;
- the requester sees them move on the order's map;
- **pickup is checked** against the venue and **arrival** against the drop-off area. If the courier is more than about 1 km away, the step is refused. The measured distance is saved on the order ("GPS 33 m from venue"), which settles "they never even went there" disputes;
- reporting a **no-show** needs a current location near the drop-off.

Privacy limits:

- The server refuses location from anyone who has no active delivery.
- Only the requester of that delivery sees the courier's position, and only until the job ends.
- The trail is deleted after 7 days.
- Requesters are never tracked.

The building positions in `server/campus.js` come from OpenStreetMap. Two venues are marked `unverified` (Knight Bytes, Spartie Mart): check where they are before relying on their pickup check. Drop-off areas are one central point per residence area, which is why the distance limit stays generous.

## Reputation: points and strikes

Every user has a points ledger (`server/reputation.js`). Points set a **level** (Bronze 0, Silver 100, Gold 300, Platinum 750). **Strikes**, the bad events in the last 30 days, are what trigger penalties. That way someone with lots of points can't cancel freely.

| Event | Points | Strike |
|---|---|---|
| Delivered an order | +10 | |
| Delivered within 30 minutes of accepting | +3 | |
| Received an order | +5 | |
| Got a 5-star rating | +3 | |
| Got a 1 or 2-star rating | −5 | |
| Courier hands a job back after the 3-minute grace period | −5 | yes |
| Courier accepts but doesn't pick up within 45 minutes (job released automatically) | −15 | yes |
| Requester cancels after a courier accepted | −10 | yes |
| Requester doesn't meet the courier (no-show after 10 minutes waiting) | −20 | yes |
| Courier waited for a no-show | +5 | |

- **2 strikes:** a warning banner.
- **3 strikes:** restricted. The user can't accept jobs and can have only 1 active request. Each strike expires 30 days after it happened.
- Everyone sees the other person's level, reliability % and a "recent strikes" flag before accepting a job or handing over food.

Cancelling while nobody has accepted is free, and so is handing a job back within 3 minutes. Honest mistakes don't cost anything.

## How it connects to Transact Mobile Ordering

Facts gathered on 2026-12-05:

- CWRU's mobile ordering is **Transact Mobile Ordering**. Students sign in with CWRU SSO and link their CaseOneCard. It takes meal plan, CaseCash and cards. ([CWRU Dining](https://case.edu/dining/how-pay/transact-mobile-orderingcampus-dining-app))
- **The Den** (North Campus) installed **Apex lockers** in March 2026. They open with the QR code on the receipt. According to the article, the system "ensures that the correct individual retrieves each order", and at peak times orders left more than **15 minutes** are removed. ([The Observer](https://observer.case.edu/cwru-installs-new-apex-lockers-in-the-den/))
- At UCLA, Transact QR codes are non-transferable, and their scanner "will not recognize screenshots". That is a different campus and a pickup window rather than a locker, but it is a real warning. ([UCLA Dining](https://housing.ucla.edu/dining/transact-mobile-ordering))
- There is no public Transact API for students.

### Level 1: locker relay (built, needs one real test)

The requester shares the receipt QR only with the courier who accepts, and the courier scans it at the locker. No meal plan money moves and no login is shared.

**Before anyone relies on this, test it with one real order:**

1. Does a screenshot of the QR open the locker?
2. Is the QR the same every time you open the receipt (static), or does it change?
3. Does Dining allow someone else to collect your order?

If screenshots don't work, the fallback is counter pickup. Lockers then become the thing to ask Dining for (Level 3).

### Level 2: pulling information automatically (no official access needed)

- **QR and order number from the screenshot** (built in part): the app reads the QR in Chrome on Android and Mac, and fills in the order number if the QR contains it.
- **"Ready" notifications:** Transact notifies you when an order is ready. A small Android companion app with notification access could read that notification and tap "Ready" automatically, which would start the locker countdown at the true time. On iPhone, apps can't read other apps' notifications, so it stays manual there.
- **Don't** scrape Transact with a student's login or ask for their password. It probably breaks the terms of use and makes this app hold credentials it shouldn't.

### Level 3: official integration (needs CWRU Dining and Transact)

Transact already connects to the Apex lockers and its own point-of-sale system, so integrations exist. Pitch Dining Services:

- a **"Deliver to me" option** at Transact checkout, fulfilled by student couriers, with the fee paid by meal plan or CaseCash;
- an **order-status webhook**, so "Ready" is automatic;
- **courier access to lockers** (a courier code per order), or a courier shelf.

The early data in this app is the pitch: requests per week, average walking time saved, and reliability numbers.

## Ideas for what's next

1. **Campus single sign-on** in place of email codes: no passwords to store, and it proves students are students.
2. **"Heading there anyway" runs.** A courier posts "Leaving The Den for Village at 115 in 10 min, can carry 3" and requesters join.
3. **Group and floor orders**, with one courier and the fee split.
4. **Scheduled deliveries** around class times.
5. **Free or priority delivery for sick or injured students**, possibly with student health or Disability Resources.
6. **In-app payments** (for example Stripe Connect), with the fee held until the PIN handoff. Needs a business entity and tax handling.
7. **Push notifications** (Web Push) so on-duty couriers get alerts with the app closed. Currently alerts only reach an open tab.
8. **An admin screen** for reports, strikes and appeals.
9. **Walking directions** on the tracking map (Google's Routes API) in place of the straight dashed line.
10. **Photos of each place** on Home in place of the emoji covers.

## Before a real launch

- **Rules:** ask Student Activities or Dining whether a paid student delivery service is allowed, and whether couriers may enter other residence halls. The app defaults to lobby meetups.
- **Money:** fees are paid off-platform to each person's Venmo or Zelle handle. Never move meal plan or CaseCash funds between students.
- **Campus data:** confirm the venue list and the two unverified venue locations in `server/campus.js`.
- **Hosting:** HTTPS is required (location, installing, `Secure` cookies). Back up the SQLite file, or move to Postgres when it outgrows one server.

## Project layout

```
server/
  index.js        starts the server, seeds demo data in dev
  app.js          HTTP API, auth, order rules, GPS checks, live updates, background sweeper
  reputation.js   points, levels, strikes, restrictions
  db.js           SQLite schema and migrations (node:sqlite)
  campus.js       venues, drop-off areas, distance, walking time, fee suggestion
public/
  index.html      app shell
  app.js          single-page app (no build step): screens, campus map, GPS, countdowns
  styles.css      responsive layout, light and dark themes
  sw.js           service worker (installable, offline shell; API never cached)
  icon-*.png      app icons, drawn by scripts/make-icons.js
scripts/
  make-icons.js   regenerates the PNG icons
test/
  flow.test.js    end-to-end API tests
```
