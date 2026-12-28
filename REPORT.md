# Brilliant Call Analyser: how every number is calculated

This document explains, for every figure the app shows, **where it comes from in the raw file and which code computes it**. Use it to audit the numbers or to check that a change keeps everything in sync.

- Sample file used for all example figures: `sample-data/CDR_Report_20261210105418.csv` (1 Sep – 10 Dec 2026, 5,005 rows)
- To re-verify at any time, run `npm run check` (or `npm run check path/to/new-export.xlsx`). It prints every headline number and runs 20 reconciliation checks against the raw file. All 20 pass as of 10 Dec 2026.

---

## 1. Pipeline at a glance

```
Excel / CSV file
   │  parse.ts      read sheet, find header row, map columns, parse dates & durations
   ▼
CdrRow[]  (one per file row; each row is a "leg")
   │  parse.ts      classify(): inbound | ivr | network | internal | outbound
   ▼
   │  analytics.ts  buildCalls(): merge legs into real calls, find the answering agent
   │  analytics.ts  linkCallbacks(): link missed calls with callbacks
   ▼
Call[]  (one per real phone call)
   │  App.tsx       applyFilters() + period → filtered / previous / scoped
   ▼
kpis(), monthly(), daily(), agentTable(), operatorTable(), heatmap(), pendingCallbacks() …
   ▼
Pages, Excel exports, print/PDF
```

All processing happens in the browser. Data is stored in IndexedDB ([store.ts](src/lib/store.ts)) and is never sent to a server.

---

## 2. Reading the file: [parse.ts](src/lib/parse.ts)

| Step | Rule |
|---|---|
| File types | `.xlsx`, `.xls`, `.csv`, `.txt`. CSV is read as plain text, so phone numbers keep their leading zeros and dates are not re-interpreted. |
| Header row | The first row (within the first 30) that has a *start time* column plus a *From* or *To* column. Title rows such as `"Voice Calls"` are skipped. |
| Column matching | By name, not by position. Aliases are in `COLUMNS`: e.g. *Charged time* = `charged time / duration / billsec / talk time`; *Amount* = `amount / cost / charge / price`. Text after a comma is ignored (`"Charged time, hour:min:sec"` → `charged time`). |
| Dates | `YYYY-MM-DD HH:MM:SS`, `DD/MM/YYYY HH:MM[:SS] [am/pm]` (Bangladesh order), Excel date cells and serial numbers. Read as **local time**. |
| Duration | `H:MM:SS`, plain seconds, or an Excel time fraction. |
| Amount | Text with currency symbols removed; parsed as a number (BDT). |
| Unreadable rows | Rows without a valid start time are skipped and counted ("unreadable rows ignored" on upload). Sample: 0. |
| Duplicates | Key = `account | from | to | description | start | duration`. Uploading the same or overlapping exports again adds only new rows ([store.ts](src/lib/store.ts) `mergeRows`). |

---

## 3. Classifying each row (leg): `classify()` in [parse.ts](src/lib/parse.ts)

The PBX writes several rows for one phone call. Each row is classified by its **Description**:

| Kind | Rule (checked in this order) | Meaning | Sample rows |
|---|---|---|---|
| `inbound` | Description contains "Incoming from Anywhere" | **The customer's call to the hotline. Exactly one per call.** | 631 |
| `ivr` | contains "IVR" | Caller in the voice menu | 628 |
| `network` | contains "Incoming from Network" | Call forwarded to an agent's phone | 831 |
| `internal` | contains "Centrex" / "within the same" | Ring-group leg to each agent phone | 2,218 |
| `network` | any other description containing "incoming" | Fallback | 0 |
| `outbound` | anything else with a Country **or** a Description | A number we dialled (operator name, "ported in robi", "short code", …) | 697 |
| `other` | no Country and no Description | Not used in any figure | 0 |

> **Fixed on 10 Dec 2026:** outbound used to require a Country. 17 outbound rows to ported numbers and short codes have an empty Country, so they were dropped, which lost 17 calls and ৳0.84 of cost. Outbound no longer requires a Country, and the check *"Every row is classified"* guards against this.

---

## 4. Rebuilding real calls: `buildCalls()` in [analytics.ts](src/lib/analytics.ts)

### 4.1 Inbound calls
- **One inbound call per `inbound` row** ("Incoming from Anywhere"). The IVR, network and Centrex rows are never counted as calls.
- `customer` = From; `line` = Account (the hotline, e.g. 09638070000); `durationSec` = that row's charged time (time in the system: IVR plus talk).
- **Who answered:** the app looks for a ring leg (`network` or `internal`) that:
  1. comes from the same caller (numbers compared on the **last 10 digits**, `phoneKey()`, so `+8801…` = `01…`), and
  2. starts between the call's connect time − 2 s and disconnect time + 2 s, and
  3. has charged time **> 0**, and
  4. went to an extension (`5002 (Farid)`), the ring group (`X11111`), or carries a hunt group.
- If several legs match, one that names an agent is preferred. The agent label is `Name · ext` (`agentLabel()`). A matching leg that doesn't name an extension gives **"Ring group (unidentified)"**.
- If the inbound row itself went straight to an extension (To = `5005 (Neeramoy Shakil)`), that extension is the agent.
- `talkSec` = the answering leg's charged time.
- **Answered** (`connected = true`) = an agent was found **and** talk > 0. Otherwise the call is **missed**.
- **One call = one count**, however many phones rang. Sample: of 490 missed calls, 139 rang 5 phones, 246 rang 4, 2 rang 1–3, and **103 rang no phone at all**. Each counts once.
- Fallback for exports without "Incoming from Anywhere" rows: `network` rows, de-duplicated per caller per minute, are used as the inbound calls.

### 4.2 Outbound calls
- **One outbound call per `outbound` row.**
- `customer` = To; `line` = Account; `talkSec` = `durationSec` = charged time; `amount` = Amount, BDT.
- **Connected** = charged time > 0.
- **Agent** = the extension in From (`5006 (Sumaiya)` → `Sumaiya · 5006`). If From is a plain number (the PBX logs unanswered dials under the line CLI `+8809638070000`), the agent is **"Unattributed attempts"**. Sample: 356 such rows, **none** connected. This is why named agents show a 100% outbound connect rate, so a per-agent connect rate is not shown.

### 4.3 Operator: `operatorFromDescription()` / `operatorFromNumber()`
- **Outbound:** from the Description: `GP…` / `grameen` → Grameenphone, `banglalink` → Banglalink, `robi` → Robi, `airtel` → Airtel, `teletalk` → Teletalk, `btcl` → BTCL, `iptsp` → IPTSP, `short code` → Short code. A non-Bangladesh Country → International. Anything else falls back to the number prefix.
- **Inbound:** from the caller's number prefix (last 10 digits): 13/17 → Grameenphone, 14/19 → Banglalink, 18 → Robi, 16 → Airtel, 15 → Teletalk, starting 9 → IPTSP, otherwise Other.

---

## 5. Missed calls & callbacks: `linkCallbacks()` in [analytics.ts](src/lib/analytics.ts)

One pass per customer number, in time order. Both the missed-call status and the outbound "callback / new" label come from **this one function**, so they always agree.

| Event | What happens |
|---|---|
| Missed inbound | Marked `pending` and added to that customer's *waiting* list. |
| Outbound call, and the **latest** waiting miss is ≤ **7 days** old (`CALLBACK_WINDOW_DAYS`) | Outbound = **callback**. Every waiting miss still `pending` becomes `called-back` (delay = minutes from the miss to this call). An attempt counts even if nobody picks up; the miss keeps waiting until a callback **connects**. |
| Outbound call, nothing waiting (or the latest miss is > 7 days old) | Outbound = **new outbound**. The waiting list is cleared; those misses stay `pending`. |
| Answered inbound | Waiting misses still `pending` become `returned` (the customer got through). The waiting list is cleared. |

- **Unique callers to call back** (KPI, sidebar badge, to-do list) = number of **distinct customers** with at least one `pending` missed call (`pendingCallbacks()` gives one row per customer, with the number of missed attempts).
- The status is calculated over **all data**, not just the selected period. A missed call on 30 Nov that was returned on 2 Dec shows as *followed up* even when looking at November alone.
- **Followed up %** (Callbacks page) = (`called-back` + `returned`) ÷ missed calls in the period.
- **Median callback time** = median `delayMin` of `called-back` misses.

Sample: 197 callbacks (93 connected), 500 new outbound (248 connected), 108 callers awaiting callback.

---

## 6. Metrics: `kpis()` in [analytics.ts](src/lib/analytics.ts)

All metrics are computed on the **calls left after filtering**. Call-centre convention: every call total is shown next to its **unique callers** count (a person who calls 3 times = 3 calls, 1 unique caller). Unique counts are per period: one person who calls in October and in November counts once in each month, but only once for *All data*, so monthly unique counts don't add up to the all-time figure.

| Metric | Formula | Sample (all data) |
|---|---|---|
| Total calls | inbound calls + outbound calls | 1,328 |
| Inbound calls (total) | count of inbound calls | 631 |
| Unique callers | distinct caller numbers (last 10 digits) among inbound calls | 273 |
| Answered by agent | inbound with `connected` | 141 |
| Unique callers answered | distinct numbers with at least one answered call | 111 |
| Missed calls (total) | inbound − answered | 490 |
| Unique missed callers | distinct numbers with at least one missed call | 227 |
| Unique callers to call back | distinct numbers with at least one `pending` missed call (§5). Always ≤ unique missed callers. | 108 |
| Answer rate | answered ÷ inbound | 22.3% |
| Outbound calls (total) | count of outbound calls | 697 |
| Unique numbers dialled | distinct numbers among outbound calls | 321 |
| Outbound connected | outbound with charged time > 0 | 341 |
| Connect rate | outbound connected ÷ outbound | 48.9% |
| Missed-call callbacks | outbound with `outType = callback` | 197 (93 connected) |
| New outbound | outbound − callbacks | 500 (248 connected) |
| Total talk time | sum of `talkSec` over **connected** calls (inbound agent talk + outbound charged time). IVR time is **not** included. | 35,954 s ≈ 9 h 59 m |
| Avg talk per call | total talk ÷ number of connected calls (inbound answered + outbound connected) | 74.6 s |
| **Call cost** | **sum of the file's "Amount, BDT" column over the filtered calls.** The app does not calculate or estimate any charges. | ৳144.34764 |
| Unique people (in + out) | distinct customer numbers across all calls | 444 |

### How cost works
- Cost is **taken as-is from the PBX** ("Amount, BDT"). The app only adds it up.
- In the sample, **only outbound rows carry a charge**. Inbound, IVR and ring legs are all ৳0 (checked by `npm run check`). If a future export charges IVR or ring legs, that check fails, because those legs are not attached to a call and their cost would be missed.
- The rate in the file is **৳0.4025 per minute, billed per second**, for all mobile operators and BTCL (e.g. 39 s → ৳0.26163). ৳0.4025 = ৳0.35 + 15% VAT; this is a likely explanation, not confirmed. Short codes ≈ ৳0.10/min. IPTSP (09xxx) calls are free (24 connected, ৳0).
- An outbound call's cost belongs to the agent and operator of that call. Unanswered (unattributed) attempts cost ৳0.

### Change arrows (`Delta` in [Kpi.tsx](src/components/Kpi.tsx))
- Counts, time and cost: % change = (current − previous) ÷ previous. If previous = 0 and current > 0, it shows "new".
- Rates (answer rate, connect rate): difference in **percentage points**.
- Colour shows whether the change is good: green = better, red = worse. A **fall** is good for *Missed inbound*, *Call cost* and *Callers awaiting callback*. Each arrow also carries ▲/▼ and a tooltip, so colour is never the only signal.

---

## 7. Periods & filters: [periods.ts](src/lib/periods.ts), `applyFilters()`, [App.tsx](src/App.tsx)

### Period presets
All presets are anchored to the **latest call in the data** (not today's date), so an older export still compares correctly. In the sample the latest call is 10 Dec 2026.

| Preset | Range | Compared with |
|---|---|---|
| Latest day | latest date | previous day |
| Last 7 / 30 days | 7 / 30 days ending on the latest date | the 7 / 30 days before |
| This month | 1st of the latest month → latest date | **same number of days** of last month (1–10 Dec vs 1–10 Nov) |
| Last month | the whole previous calendar month | the month before that |
| This quarter | quarter start → latest date | same number of days of the previous quarter |
| All data | everything | no comparison |
| Custom | chosen From/To (inclusive) | the equal-length window just before |

There is no comparison if the comparison window starts before the first call in the data.

### Filters (combined with AND)
| Filter | Keeps |
|---|---|
| Direction: Inbound / Outbound | that direction |
| Direction: Callbacks / New outbound | outbound calls with that `outType` |
| Agent | calls whose agent is exactly that label |
| Operator | calls with that operator |
| Line / account | calls on that Account |
| Outcome | `connected` (answered/connected) or not |

Three data sets are built in [App.tsx](src/App.tsx):
- `filtered`: all filters **plus** the period. Used by most cards.
- `previous`: same filters, comparison period. Used for the arrows.
- `scoped`: all filters **except** the period. Used by Monthly trends and the dashboard's monthly chart, so every month is visible.

---

## 8. Groupings

| Function | Rule |
|---|---|
| `monthly()` | Calls grouped by calendar month of connect time; `kpis()` per month. **Partial month** = the month of the latest data, or data starting after the 3rd, or data on fewer than 60% of its days. Partial months show a "partial" tag or a `*` on charts. Month-to-month arrows on volumes compare **per day** when either month is partial. Sample: Sep and Dec are partial (10 days each). |
| `daily()` | Every day in the period, including days with 0 calls. |
| `heatmap()` | Inbound calls by weekday (week starts **Saturday**) × hour of connect time. |
| `agentTable()` | Per agent label: inbound answered, outbound, callbacks, new, outbound connected, talk (connected calls only), avg talk, cost, distinct customers. Sorted by inbound answered + outbound connected. "Unattributed attempts" is shown as a note, not a table row. |
| `operatorTable()` | Per operator: calls, inbound, outbound, connected, talk, cost. |
| `topCustomers()` | Per customer number: calls, inbound, outbound, missed, talk, last call. Top 20 by calls. |
| `insights()` | Dashboard "What stands out": inbound % change, answer-rate change (shown if ≥ 1 pt), callers awaiting callback, busiest weekday × hour, top named agent. |

### Sample monthly figures (all filters off)

| Month | Days | Inbound | Answered | Missed | Answer rate | Outbound | Callbacks | New | Connected | Talk (min) | Cost ৳ |
|---|---|---|---|---|---|---|---|---|---|---|---|
| Sep 2026* | 10 | 80 | 19 | 61 | 23.8% | 126 | 23 | 103 | 58 | 95 | 26.89 |
| Oct 2026 | 31 | 296 | 59 | 237 | 19.9% | 284 | 84 | 200 | 143 | 263 | 60.57 |
| Nov 2026 | 30 | 199 | 39 | 160 | 19.6% | 189 | 73 | 116 | 97 | 179 | 42.77 |
| Dec 2026* | 10 | 56 | 24 | 32 | 42.9% | 98 | 17 | 81 | 43 | 62 | 14.12 |

\* partial month

### Sample agent figures

| Agent | Inbound answered | Outbound | Callbacks | New | Out connected | Talk (min) | Cost ৳ |
|---|---|---|---|---|---|---|---|
| Sumaiya · 5006 | 49 | 124 | 35 | 89 | 124 | 246 | 52.69 |
| Farid · 5002 | 9 | 81 | 31 | 50 | 81 | 118 | 38.16 |
| Adnan · 5003 | 0 | 86 | 18 | 68 | 86 | 84 | 33.41 |
| Ring group (unidentified) | 81 | 0 | 0 | 0 | 0 | 99 | 0 |
| Neeramoy Swagoto · 5001 | 0 | 50 | 9 | 41 | 50 | 51 | 20.08 |
| Neeramoy Shakil · 5005 | 2 | 0 | 0 | 0 | 0 | 1 | 0 |
| Unattributed attempts | 0 | 356 | 104 | 252 | 0 | 0 | 0 |

### Sample operator figures

| Operator | Calls | Inbound | Outbound | Connected | Cost ৳ |
|---|---|---|---|---|---|
| Grameenphone | 559 | 260 | 299 | 216 | 67.83 |
| Robi | 212 | 106 | 106 | 85 | 26.16 |
| Airtel | 191 | 84 | 107 | 67 | 20.02 |
| Banglalink | 140 | 57 | 83 | 50 | 17.25 |
| IPTSP | 131 | 85 | 46 | 29 | 0.00 |
| Teletalk | 70 | 34 | 36 | 28 | 11.15 |
| BTCL | 9 | 0 | 9 | 6 | 1.82 |
| International | 6 | 0 | 6 | 0 | 0.00 |
| Other | 5 | 5 | 0 | 0 | 0.00 |
| Short code | 5 | 0 | 5 | 1 | 0.12 |

---

## 9. Pages: what each one uses

| Page | File | Data set | Shows |
|---|---|---|---|
| Dashboard | [Dashboard.tsx](src/pages/Dashboard.tsx) | filtered, previous, scoped (monthly chart) | Insights, 8 KPIs with arrows (inbound, answered, missed and outbound show **total + unique**; a 'Unique callers to call back' tile), daily volume, inbound outcome (answered / missed-followed-up / missed-no-follow-up, counted in **calls**), outbound breakdown, last 6 months, heatmap, agent leaderboard, operators |
| Monthly trends | [Trends.tsx](src/pages/Trends.tsx) | scoped (period ignored) | Latest month vs previous month KPIs, **Inbound by month** table (total calls, unique callers, answered, answer rate, missed calls, unique missed, to call back, calls/day), **Outbound by month** table (outbound, unique numbers, callbacks, new, connected, connect rate, talk, cost), inbound / outbound / cost / talk per month |
| Agents | [Agents.tsx](src/pages/Agents.tsx) | filtered, previous | Connected calls and talk per agent, sortable table, note on unattributed attempts |
| Missed & callbacks | [Callbacks.tsx](src/pages/Callbacks.tsx) | filtered | **Total missed calls, unique missed callers, unique callers to call back**, followed-up %, median callback time, to-do list (one row per **caller**), Excel export |
| Call log | [CallLog.tsx](src/pages/CallLog.tsx) | filtered + search | Every call; search by number (≥ 3 digits), agent or operator; Excel export |
| Reports | [Reports.tsx](src/pages/Reports.tsx) | filtered, previous | Templates, section picker, on-screen preview (also the print/PDF layout), multi-sheet Excel |
| Data files | [DataPage.tsx](src/pages/DataPage.tsx) | raw rows | Upload, upload history, clear all |

### Report sections → Excel sheets
Summary · Monthly · Daily · Agents · Operators · Busy hours · Pending callbacks · Top callers · Call log. Each sheet uses the same functions as the screen, so the Excel file and the dashboard always match for the same filters. Note: the report's *Monthly* section only includes months **inside the selected period**, while the Monthly trends page shows all months.

---

## 10. Known limitations & assumptions

1. **Missed calls can't be given to one agent.** A missed call rings the whole group, so with an Agent filter selected only that agent's answered calls remain: *Missed* shows 0 and *Answer rate* shows 100%. Both are misleading. Proposed fix (not built yet): show "n/a" under an agent filter, and add "rang but not answered" per agent by learning which phone (Account) belongs to which agent. Known so far: the phone account ending …6428 = Sumaiya, …1113 = Farid. Four more phone accounts (ending …3400, …5339, …9079, …2810) are not named in the export.
2. **"Missed" includes calls that never rang anyone** (103 in the sample): nobody online, after hours, or the caller hung up in the menu. Proposed split: *rang, nobody answered* vs *never reached an agent*, plus office hours and a minimum menu time.
3. **Unanswered outbound dials have no agent** (logged under the line number). So a per-agent connect rate is meaningless and isn't shown.
4. **"Ring group (unidentified)"**: 81 answered calls where the export doesn't say which extension picked up.
5. **The 7-day callback window** is an assumption. Change `CALLBACK_WINDOW_DAYS` in [analytics.ts](src/lib/analytics.ts).
6. **A "new outbound" call more than 7 days after a miss doesn't resolve that miss.** The customer stays on the to-do list even if we later spoke to them about something else.
7. **Phone matching uses the last 10 digits.** Two different numbers with the same last 10 digits (very unlikely for BD mobiles) would be treated as one person.
8. **Times are read as local time** of the browser. Exports from a PBX in another time zone would shift the hour/day charts.
9. **Cost relies on the PBX's Amount column.** If a future export puts charges on IVR or ring legs, `npm run check` flags it (those legs are not attached to a call).
10. **Data lives in one browser.** Another computer or browser starts empty. Clearing browser data deletes it.
11. **Light mode only.** Chart colours were validated for colour-blind safety in light mode.

---

## 11. Keeping things in sync

`npm run check` (file: [scripts/check-sample.ts](scripts/check-sample.ts)) runs these 20 rules. Any FAIL means a number on screen no longer matches the file:

1. Every row is classified (no "other")
2. Cost = sum of "Amount, BDT" in the file
3. Only call rows carry a charge (IVR/ring legs are ৳0)
4. Inbound calls = "Incoming from Anywhere" rows
5. Outbound calls = outbound rows
6. Answered + missed = inbound
7. Callbacks + new outbound = outbound
8. Outbound connected = outbound rows with charged time > 0
9. Monthly totals add up to the overall total (calls and cost)
10. Daily totals add up
11. Agent table: inbound answered adds up
12. Agent table: outbound adds up
13. Agent table: cost adds up
14. Operator table: calls add up
15. Heatmap total = inbound calls
16. Pending-callback list = "Callers awaiting callback" KPI
17. Missed-call status and outbound callback labels agree
18. Unique callers ≤ inbound calls; unique missed callers ≤ missed calls
19. Unique callers to call back ≤ unique missed callers
20. Unique callers = distinct numbers on inbound calls

Run it on every new type of export (`npm run check path/to/file.xlsx`) and after any change to `parse.ts` or `analytics.ts`.

### Change log
| Date | Change |
|---|---|
| 27 Dec 2026 | Live call records from the Brilliant CDR API (server-side, keys in env): day-by-day fetch with 500-record window splitting, successful + unsuccessful merged by XDR, server cache for past days, week-sized browser sync (newest first), API days replace uploaded days. Password lock now covers the whole app. Mapping: CLI→From, CLD→To, connect_time→start, disconnect_time→end, charged_quantity→duration, charged_amount→cost, description→Description, account_id→Account; destination used as Country only when it is a name. `npm run check:cdr`. |
| 26 Dec 2026 | Week reports can span 1, 2 or 3 whole Sat–Fri weeks ("Weeks" + "Ending with week"), compared with the same number of weeks right before (`weekBlock`, `previousRange('week')`). The All-Hands slide headers follow ("This 2 Weeks" / "Previous 2 Weeks"). |
| 26 Dec 2026 | Vercel deployment with the Doctors API as a serverless function (Build Output API, `scripts/vercel-output.mjs`), and a server-side password lock for the Doctors tab (`APP_PASSWORD`, signed HttpOnly cookie, 12 h). Doctor details export/import. The wallboard address moved out of the code into `WALLBOARD_URL`. |
| 26 Dec 2026 | All-Hands slide (Reports, weekly mode only): "Incoming Total Patient Call" = total inbound calls, "Outgoing Total Call" = total outbound calls, with This Week / Previous Week / Δ / Δ % / Trend in PowerPoint's blue table style. "Copy for PowerPoint" pastes an editable table; "Download slide (.pptx)" builds one 16:9 slide ([AllHands.tsx](src/pages/AllHands.tsx), pptxgenjs). The default week is now the newest week whose Friday has already ended. |
| 26 Dec 2026 | Weekly report: period "Week (Sat–Fri)" picked from a list of weeks (Saturday 12:00 AM → Friday 11:59:59 PM, 7 days), always compared with the Sat–Fri week before (`weekStart`, `previousRange('week')` in periods.ts). Summary shows This week / Previous week / Δ / Δ % / Trend on screen and in Excel; a warning appears when either week is not fully covered by the data. Quick report "Weekly report (Sat–Fri)" replaces "Last 7 days". |
| 26 Dec 2026 | Simple CDR exports (From, To, DateAndTime, CallDuration) supported: one row per call, direction from who called whom (extension → number = outbound, number → extension = answered inbound, number → number = inbound to the line, missed without talk time); mm/dd/yyyy dates detected per file; "129 sec" / "Missed Call" durations; cost shown as "–" when the file has no Amount column. |
| 26 Dec 2026 | Honorarium sheet in payroll-sheet layout; whole-hour rounding; ± corrections; payment details stored in `DOCTORS/profiles.json`. |
| 26 Dec 2026 | Doctors tab: live wallboard sync, honorarium sheet, alerts, per-doctor page, `npm run check:doctors`. |
| 10 Dec 2026 | Total + unique breakdown everywhere: unique callers, unique answered, unique missed callers, unique callers to call back, unique numbers dialled (KPIs, monthly/daily tables, report summary, Excel). Report summary now built from one list (`summarySpec`) so screen and Excel can't drift. |
| 10 Dec 2026 | Outbound no longer requires a Country (+17 calls, cost now matches the file: ৳144.34764). |
| 10 Dec 2026 | Missed-call status and the outbound callback/new label merged into one function (`linkCallbacks`) with one 7-day rule. Before this, 3 customers were counted inconsistently. |
| 10 Dec 2026 | Outbound split into missed-call callbacks and new outbound. |
| 10 Dec 2026 | Added `npm run check` reconciliation. |

## 12. Doctors module

**Source:** the wallboard Daily Report (`reports/daily-report-result_new.php`), fetched by the local server one day at a time. Asked for a date range, the wallboard returns one combined row per doctor, which loses the daily detail.

**Per doctor per day** we keep: login, work, pause, talk, incoming answered and talk time, outgoing dialled/answered and talk time, first login and last logout. Login = work + pause.

**Pay cycle:** 26th of one month to the 25th of the next (setting `cycleEndDay`, default 25). The cycle is named by its end month.

**Honorarium** ([analytics.ts](src/doctors/analytics.ts) `summarise()`):
- Countable hours = work hours + paid break (break is paid by default, optionally capped as a % of work).
- If the overload policy is `cap`, each day counts at most the shift length. The default policy, `pay`, counts every hour.
- Countable hours are rounded to whole hours, like the payroll sheet (setting: or to the minute). A manual ± correction per doctor per cycle is then added.
- Base pay = paid hours × the doctor's rate (default ৳150/h). Campaign pay = campaign hours × campaign rate. Payable = base + campaign − deduction.
- Checked against the reference sheet: 132 + 35 = 167 h × 150 = ৳25,050, and 100 × 125 + 8 × 150 = ৳13,700.

**Alerts (per day):** over shift by more than 15 min (or a long day above 10 h, reported once), less than 8 h rest between shifts, pause above 30% of login time, and more than 2 h logged in with no calls. All thresholds can be changed under "Pay & alert rules".

**Still to confirm:** shift schedules per doctor, whether break is paid and capped, how overload hours are paid, why some rates are ৳125, where campaign hours come from, and the exact wallboard request format (checked on the first real login).

**Honorarium sheet:** the on-screen table and Excel export use the payroll sheet's columns (Doctor Name, BMDC, Qualifications, Specialization, working/break/total hours as H.MM.SS, countable hours, campaign hours and pay, per hour honorarium, total, deduction, payable, payment method, e-mail, account details). E-mail and account details appear only in the Excel file and on the doctor's page. The Excel file also has an "Hours check" sheet with exact hours and corrections.

**Doctor details** (BMDC, qualifications, rate, payment method, account details, campaign hours, corrections) are stored in `DOCTORS/profiles.json` through `GET/PUT /api/doctors/profiles`.

**Privacy:** wallboard credentials live only in `.env`. Payroll data and bank details stay on this machine (`DOCTORS/` is gitignored).
