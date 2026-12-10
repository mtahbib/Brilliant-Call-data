# Brilliant Call Analyser (Neeramoy)

Upload a call report from the PBX (Excel or CSV) to get a dashboard, monthly trends, agent performance, a missed-call/callback list and downloadable reports.

Everything runs in the browser. How each number is calculated: see [REPORT.md](REPORT.md). Uploaded data is stored in the browser's IndexedDB and is never sent to a server.

## Run

```bash
npm install
npm run dev      # http://localhost:5173
npm run build    # static site in dist/, can be hosted anywhere (Netlify, Vercel, IIS, nginx…)
npm run check    # reconciles every number against the raw file (see REPORT.md §11)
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
