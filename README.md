# Yonsei Course Planner

A local web app for browsing Yonsei University's course catalog and putting a semester timetable together —
built for exchange students, who mostly need "English-taught, open to exchange students, no clashes".
It shows the same data as Yonsei's own [course catalog page](https://underwood1.yonsei.ac.kr/com/lgin/SsoCtr/initExtPageWork.do?link=handbList&locale=en),
with filters, a weekly calendar and an export on top.

![The course list with a plan and a time conflict](web/e2e/screenshots/wide-light-plan.png)

It is unofficial, runs entirely on your own computer and cannot register you for anything.

## Quick start

Needs Node.js 22 or newer.

```sh
npm install
npm start
```

Then open <http://localhost:8787>.

The app opens on Yonsei's current default term. Yonsei publishes a term's courses shortly before registration,
so the upcoming term can be almost empty — pick an earlier term in the header to see a complete one.
The first load of a term takes 10 to 30 seconds (Yonsei sends it in one large answer); after that it comes
from the local cache.

## Features

- **Four ways to load courses**, like Yonsei's page: all English lectures of a term, browse by category /
  college / department / grade / credits / campus (with "Total search" text), keyword search, online lectures.
  Browsing works around Yonsei's limit of 200 rows per request by splitting large selections automatically.
- **Filters on the loaded list**: exchange-eligible only, category, excluded weekdays, campus, department,
  credits, course type, delivery, language, English only, hide cancelled / unscheduled / clashing courses, and a
  text filter over name, code, professor, department and notes. The default view is exchange-eligible graduate
  courses.
- **Table** with sortable columns, 17 columns to choose from, and markers for courses whose time, room or
  professor changed and for courses that clash with your calendar.
- **Course details**: schedule, all department listings, notes and restrictions, description, equivalent
  courses, the mileage bidding history (per term, with every bidder's rank), a link that opens the syllabus
  in Yonsei's report viewer and, where the professor uploaded one, a link to the syllabus file.
- **Plan**: save courses, place them on a weekly calendar, see conflicts and credit totals. Plans are kept
  per term in the browser (localStorage).
- **Export** the plan as Excel (`.xlsx`) or CSV, and as a JSON backup that can be imported again.
- Light and dark theme; works down to phone width.

## Where the data comes from

Yonsei's catalog has no public API and cannot be called from a browser page. `server/` is a small local proxy
that speaks the catalog page's own (reverse-engineered) protocol and serves the result as JSON to the app.
The protocol is described in [docs/yonsei-api.md](docs/yonsei-api.md).

- The server listens on `127.0.0.1` only and refuses requests from other websites.
- Answers are cached on disk in `.cache/`: course searches for 30 minutes, code lists and course details for
  24 hours. "Refresh" in the app asks Yonsei again. If Yonsei is unreachable, the last cached answer is used.
  The folder is tidied automatically (30 days, 256 MB) and can be deleted at any time.
- At most four requests go to Yonsei at a time. Please keep it that way.

Settings (environment variables): `PORT` (default 8787), `YCS_SEARCH_TTL_MINUTES` (default 30),
`YCS_CACHE_DIR` (default `.cache`).

## Development

```sh
npm run dev        # API on :8787 (restarts on changes) + Vite on http://localhost:5173
npm test           # unit tests: server (vitest) and web (vitest)
npm run test:e2e   # browser tests (Playwright, Chromium) against a mocked API
```

The browser tests need Chromium once: `cd web && npx playwright install chromium`.

Tests that talk to the real Yonsei servers are opt-in and should be run sparingly:

```sh
npm --prefix server run test:live            # the proxy against Yonsei
LIVE=1 npm --prefix web run test:e2e:live    # the built app on the real server, in a browser
```

`npm --prefix web run screenshots` regenerates the pictures in `web/e2e/screenshots/`.

Layout: `server/` (Node + TypeScript, run with tsx, no framework), `web/` (Vite, React, Tailwind, zustand),
`shared/types.ts` (the JSON contract between the two), `docs/` (protocol notes and recorded samples).

## Known limitations

- It depends on the internals of Yonsei's page and can stop working when Yonsei changes them.
- Yonsei returns at most 200 rows per request. Browsing splits a selection until everything fits; where
  nothing is left to split by, the app says which part is incomplete (currently one department:
  Graduate School › Ewha Womans University).
- Yonsei's keyword search goes through every term at once and stops at 200 rows; only the rows of the selected
  term are shown, so a common keyword can miss courses. It can also take up to a minute. Browse with
  "Total search" looks in the selected term only.
- Yonsei's list of online lectures was empty for every term tried. Online courses are in the other lists; use
  the Delivery filter.
- Most courses have no description on Yonsei's side; the syllabus usually has one.
- Some professors upload the syllabus as a file (about 8 % of the English-taught courses). Those courses are
  marked with a paperclip, and the course details name the file and link to it. Yonsei only gives the file to
  people who are signed in to its portal, so the link works only in a browser where you are signed in there;
  otherwise Yonsei shows an error page. This could not be tried with a real login.
- Some notes exist in Korean only and are shown as they are.
- The plan lives in one browser's storage. Use Export → Backup (.json) to move it or keep a copy.
- In windows narrower than about 1300 px the course table scrolls sideways inside its frame (hide columns to
  avoid it). Below 1100 px the plan moves into a panel that opens from the header.
- If the local server is stopped, "Refresh" empties the list until the server is back and you retry.

## License

MIT — see [LICENSE](LICENSE).
