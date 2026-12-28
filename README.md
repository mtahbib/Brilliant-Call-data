# Brilliant Call Analyser (Neeramoy)

Upload a call report from the PBX (Excel or CSV) to get a dashboard, monthly trends, agent performance, a missed-call/callback list and downloadable reports.

Everything runs in the browser. How each number is calculated: see [REPORT.md](REPORT.md). Uploaded data is stored in the browser's IndexedDB and is never sent to a server.

## Run

```bash
npm install
npm run dev      # http://localhost:5173
npm run build    # static site in dist/, can be hosted anywhere (Netlify, Vercel, IIS, nginx…)
npm run check    # reconciles every number against the raw file (see REPORT.md §11)
npm run check:doctors  # pay maths + wallboard parsing checks (see REPORT.md §12)
npm run check:cdr      # Brilliant CDR API connector against a fake API (limit splitting, time zone, caching)
```

## How the data is read

- The header row is detected automatically. Columns are matched by name (From, To, Connect time, Charged time, Amount, Description, Country…), so column order and extra columns don't matter.
- A single customer call creates several PBX legs (hotline → IVR → ring group → extension). These are merged into one call, and the agent who answered is taken from the ring leg (`5006 (Sumaiya)` → "Sumaiya · 5006").
- Outbound calls are rows that have a destination country. Unanswered dials are logged under the line number, so they appear as "Unattributed attempts".
- "This month" and "Last month" are anchored to the latest date in the data. "This month" is compared with the same number of days of last month.
- Uploading overlapping exports is safe: duplicate records are skipped.

## Code map

| File | What it does |
|---|---|
| `src/lib/parse.ts` | Reads Excel/CSV, matches columns, parses dates and durations |
| `src/lib/analytics.ts` | Rebuilds calls from legs; KPIs, monthly/daily stats, agents, operators, callbacks |
| `src/lib/periods.ts` | Date presets and comparison periods |
| `src/theme.css` | Neeramoy colours and all styling (change brand colours here) |
| `src/pages/*` | Dashboard, Trends, Agents, Callbacks, Call log, Reports, Data |

## Doctors tab (live from the wallboard)

The Doctors tab reads the iHelpBD wallboard Daily Report directly. Nothing is uploaded.

1. Copy `.env.example` to `.env` and set `WALLBOARD_USER` and `WALLBOARD_PASS`. `.env` is gitignored and the password never reaches the browser.
2. Restart `npm run dev` (or `npm run preview`). The `/api/wallboard/*` routes are added by the Vite server, so a server started before this change won't have them.
3. Open **Doctors**. The first sync loads the current pay cycle and the two before it, one day at a time; past days are cached in `DOCTORS/.wallboard-cache/`. It refreshes every 5 minutes.

Until the login is set, **Explore with demo data** shows simulated doctors.

| File | What it does |
|---|---|
| `server/wallboard.ts` | Logs in to the wallboard, fetches one day of the Daily Report, caches past days |
| `server/plugin.ts` | Vite plugin: `GET /api/wallboard/status`, `GET /api/wallboard/days?from&to`, `GET/PUT /api/doctors/profiles` (doctor details in gitignored `DOCTORS/profiles.json`) |
| `src/doctors/analytics.ts` | Pay cycles (26th → 25th), hours, honorarium, overload / rest / pause alerts |
| `src/doctors/DoctorsRoot.tsx` | Overview: KPIs, hours per doctor, alerts, honorarium sheet, settings |
| `src/doctors/DoctorProfile.tsx` | Per-doctor page: trend, pay breakdown, shift timeline, day-by-day |

## Deploying to Vercel (with the Doctors tab)

`npm run build` also writes a Vercel build (`.vercel/output`, only when running on Vercel): the app as static files, plus one serverless function for `/api/*` that talks to the wallboard ([server/vercel.ts](server/vercel.ts), [server/api.ts](server/api.ts)).

1. In Vercel → Project → Settings → **Environment Variables**, add `WALLBOARD_URL`, `WALLBOARD_USER`, `WALLBOARD_PASS`, `APP_PASSWORD` and (optional) `AUTH_SECRET`. Never put them in git.
2. Optional: Settings → Functions → **Function Region** → Mumbai (`bom1`), the closest region to the wallboard.
3. Redeploy. The Doctors tab asks for `APP_PASSWORD`. Without it set, the function refuses to serve doctor data.

How the lock works: the password is checked on the server, which then sets a signed, HttpOnly cookie for 12 hours. Every `/api/wallboard` and `/api/doctors` request without that cookie gets `401`, so the data can't be read by skipping the sign-in screen. After 5 wrong attempts, sign-in pauses for a minute.

On Vercel, doctor details (BMDC, bank details) are **not** stored in the cloud. Each browser keeps its own copy. Use **Pay & alert rules → Doctor details → Export / Import** to move them from this computer (`DOCTORS/profiles.json`) to another browser.

## Live call records (Brilliant CDR API)

Instead of uploading exports, the app can load call records straight from the Brilliant IPTSP CDR API (`GET /api/v1/customer/cdr`, docs at `<BRILLIANT_API_URL>/docs`). The server makes the calls; the keys never reach the browser.

1. Set `BRILLIANT_API_URL`, `BRILLIANT_ACCESS_KEY`, `BRILLIANT_SECRET_KEY` (and optionally `BRILLIANT_API_TZ`, default `UTC`, which is what the API uses) in `.env`, or in Vercel's Environment Variables.
2. Restart the dev server or redeploy. The app loads this month and the 2 months before it, one week at a time, then refreshes every 5 minutes. **Data → History** loads up to 12 months.

How it works ([server/cdr.ts](server/cdr.ts), [src/lib/live.ts](src/lib/live.ts)):
- The API returns at most 500 records per request and has no paging, so the server fetches day by day and halves any time window that comes back full.
- Successful and unsuccessful calls are fetched separately and merged (one record per XDR id).
- Past days are cached on the server (`.cache/cdr/` locally, gitignored; `/tmp` on Vercel). Today is always fetched fresh.
- Each day the API has calls for replaces that whole day in the browser, so a day never mixes uploaded and API records. Days the API has nothing for keep uploaded exports (the API's history only starts on 23 Dec 2026, 20:20).
- API times are UTC; days are cut on Bangladesh time (00:00–23:59 UTC+6), the same days the dashboard shows.
- Ring legs only sometimes name the agent ("5002 (Name)"). Once an extension is named on one leg, its other legs are attributed to that agent; extensions that are never named show as "Ring group (unidentified)".
- **Recordings** page: answered/connected live calls with a Play button. The server fetches `/api/v1/xdr/{id}/recording` (answering leg first, then the call leg) and streams the audio, so the keys stay on the server. As of 27 Dec 2026 Brilliant answers "XDR not found" for every call and `/api/v1/account/cdr` fails with "Failed to establish Porta One session with master credentials", so every call shows "Not available" until Brilliant enables recordings for this key.
- With `APP_PASSWORD` set, the whole app asks for the password, because call records include customer phone numbers.

## Missed-call alerts (Telegram)

The bot posts every missed inbound call to a Telegram channel about 1.5–2 minutes after it ends. You add or remove people in the channel.

Setup:
1. In Telegram, open **@BotFather** → `/newbot` → copy the token.
2. Create a channel (private is fine). Channel settings → Administrators → add the bot with **Post messages** and **Invite users**.
3. Set `TELEGRAM_BOT_TOKEN` in `.env`, restart, post any message in the channel, then **Data files → Missed-call alerts → Find channel ID**. Put that id (or `@channelname`) in `TELEGRAM_CHAT_ID` and restart.
4. **Send test** checks the connection. **Invite link** makes a join link for staff (they ask to join; approve them in the channel).

Where it runs:
- **Local dev server:** checks every minute on its own while it runs.
- **Vercel:** functions can't run in the background. Set `ALERT_SECRET`, then have a free pinger such as cron-job.org call `https://<your-app>/api/alerts/run?key=<ALERT_SECRET>` every minute. Vercel's own cron runs only once a day on the free plan.

Two sources, same bot and chat:
- **Doctors' line (iHelpBD wallboard), near real time.** Every 30 s the server reads the wallboard's Drop Report (`reports/drop-real-result.php`), which VICIdial fills the moment a caller hangs up. Only campaigns in `WALLBOARD_ALERT_CAMPAIGNS` (default `Neeramoy_CS`; the wallboard also lists other services' campaigns) are alerted, with the queue wait and the reason (hung up while waiting / queue timeout / after hours).
- **Hotline (Brilliant API).** Checked every minute, but Brilliant publishes call records hours late (on 27 Dec 2026 the newest record at 4:30 PM was from 10:08 AM). Late alerts say how late they are.

How it works ([server/alerts.ts](server/alerts.ts)): each check loads today's calls from the Brilliant API, rebuilds them like the dashboard, and alerts inbound calls that no agent answered. Each call is alerted once (`.cache/alerts.json` locally, `/tmp` on Vercel). After a restart it only alerts calls from the last 5 minutes, so nothing floods. More than 5 at once are sent as one summary. Messages include the caller's number, so the channel should stay private.
