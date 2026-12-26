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
