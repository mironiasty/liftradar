# Plan: "What's new" page and lift history

Two features that share one idea, *what changed since the day before*:

1. **Two new pages**: `/today`, today's news across every resort (opened, closed, more lifts, fresh snow, the
   first lifts of the season), and `/changes/<date>`, the same for any earlier day of the season; both filtered by
   country and region.
2. **Lift history**: when each lift of a resort opened and closed, back to the first details file on the `data`
   branch, shown on the resort page next to its "Change history".

## Status (2 Dec 2026)

Done:

- Steps 2–4: `/today` and `/changes/<day>` (#155). The day files are at `experimental/changes/<day>.json` and
  `days.json` (not `changes/`, where the day pages are), and `/changes/<day>` is a copy of `today.html` per day and
  language, written by the build. Design: https://claude.ai/artifact/DNeD6inba4ZSUFgQiEaztV
- Step 1: the fetcher's lift history (liftradar-fetcher#101), filled in from the `data` branch's history by the
  first fetch run after it (2 Dec, 08:00 UTC).
- Step 5: "Lift by lift" on `/today` (#156), lift rows in the resort page's change history and a "Lifts this season"
  card (#157).
- Step 6: the MCP tool `get_changes` and `lift_changes` in `get_resort_history`, an Atom feed per
  country (`changes/<country>.xml`), "Latest changes" on the country and area pages (from
  `experimental/changes/recent/<country>.json`), and every day's page drawn at build time and in the sitemap (branch
  `changes-feeds`).

Left: making the day files a public API (a schema, `api.html`), once the format has settled; a map of the day's
changes.

## What the data has today

| What | Where | From | Per lift? |
| --- | --- | --- | --- |
| Key numbers of every run (status, lifts/slopes open and total, km, snow, fresh) | `history/<c>/<id>.json` | 24 Oct 2026 | no |
| Every run's full report | `archive/<c>/<id>/2026-27.jsonl` (not served) | 24 Oct 2026 | no (counts only) |
| Per-region daily sums (tracked, open, lifts, slopes, km) | `json/stats.json` | 24 Oct 2026 | no, and not per resort |
| Every lift and slope with its status, now | `json/<c>/<id>.details.json` (902 of 946 resorts) | 21 Nov 2026 | yes, but only the latest run |
| Every earlier details file | the `data` branch's git history: a normal commit per run, never squashed (`fetch.yml`: "the branch history backs up the archive") | 21 Nov 2026 | yes |

So:

- The **daily digest** can be worked out entirely from `history/` (counts, status, snow), with the same rules as the
  resort page's timeline (`assets/resort-timeline.js`): a day is its run with the most open, a one-day closure
  between open days is minor, fresh snow counts from 10 cm and only once.
- **Per-lift history** exists only from 21 Nov 2026, and only in git: about 20 commits so far, two a day. Before
  that date there is nothing per lift; the counts in `history/` stay the only record.
- Lift `id`s are "the source's id, stable between runs; where the source has none, made from the name"
  (`core/models/details.py`). A renamed lift without a source id shows up as one lift gone and a new one.
- Lift `status` is `open`, `closed`, `preparation` or `unknown`. `unknown` and missing are not a change.

## Who produces what

The `data` branch is the fetcher's: the site never writes to it. Two new files are needed; I'd split them by who
knows the facts:

- **Lift history: the fetcher.** Only the fetcher sees every run, with the previous details file still at hand.
  Each run it appends the lifts whose status changed to `history/<c>/<id>.lifts.json`. A one-off backfill script
  in the fetcher (`scripts/backfill_lift_history.py`) walks the `data` branch's commits that touched
  `json/*/*.details.json` (`git log --reverse --format=%H -- 'json/*/*.details.json'`, then
  `git show <commit>:json/<c>/<id>.details.json`) and writes the same file from 21 Nov 2026.
  *Alternative:* the site's build reads the data branch's git history at every deploy. Rejected: `pages.yml` would
  need the whole branch history, growing every day, and the result would be a build artefact nobody else can use
  (the apps, the MCP server, people polling the JSON).
- **The daily digest: the site's build.** `pages.yml` already deploys after every data update, and the rules for
  what counts as an event live in JS (`resort-timeline.js`). `scripts/changes.mjs` runs the same rules in Node over
  every `history/` file (and `.lifts.json` when it exists) and writes one small file per day. One definition of an
  "opening", used by the resort page and the news page alike. *Alternative:* the fetcher writes the digest in
  Python, which duplicates the timeline's rules and lets the two drift apart.

### `history/<c>/<id>.lifts.json` (fetcher, new, with a JSON Schema)

Transitions only, columnar like `history/`, so a season stays small:

```json
{
  "$schema": "https://liftradar.eu/schema/lift-history.schema.json",
  "id": "soelden", "country": "at",
  "lifts": {
    "L_69378": {"name": "10EUB Giggijoch", "ref": "C30", "type": "gondola", "first_seen": "2026-11-21T08:40:00+01:00", "last_seen": "2026-12-01T13:40:00+01:00"}
  },
  "changes": {
    "time":   ["2026-11-21T08:40:00+01:00", "2026-11-28T08:40:00+01:00"],
    "lift":   ["L_69378", "L_69378"],
    "status": ["open", "closed"]
  }
}
```

- The first row of a lift is its status when first seen; after that only changes.
- `unknown` is not written; the last known status stands.
- A lift no longer in the details file keeps its entry with `last_seen`: the reader sees it disappear.
- Ski-area merges (26 Oct, Ski Arlberg on 7 Nov) are before 21 Nov, so nothing to map; later merges follow what
  `history/` does.

Fetcher checklist: model in `core/models/history.py` (or a new `lift_history.py`), schema, README ("Output",
"Data details": what an opening of a lift means and that it starts on 21 Nov 2026), tests, then here
`npm run types`.

### `changes/<YYYY-MM-DD>.json` (site build, new)

One file per day of the season (Vienna's calendar day, as the timeline), plus `changes/latest.json` pointing at the
newest. A day's entry compares the day's best run with the day before's: the 08:40 run writes it, and the 13:40 run
(the next deploy) writes it again, so an event can appear, change or go away in the afternoon. Each event keeps the
time of the run it was first seen in (`since`), so the page can mark what's new since the morning:

```json
{
  "day": "2026-12-01", "generated_at": "…", "runs": ["…08:40…", "…13:40…"],
  "events": [
    {"c": "at", "id": "soelden", "region": "Tyrol", "kind": "season_open", "lifts": [9, 31], "slopes": [6, 58], "since": "2026-12-01T13:40:00+01:00"},
    {"c": "at", "id": "ischgl", "kind": "more", "lifts": [12, 45], "from": 8},
    {"c": "ch", "id": "zermatt", "kind": "snow", "cm": 25},
    {"c": "at", "id": "soelden", "kind": "lift_first_open", "lift": "L_69378", "name": "10EUB Giggijoch", "type": "gondola"}
  ]
}
```

`kind`: `season_open` (first open day of the season), `reopen`, `closed` (open yesterday, not today; minor when it
reopens the next day, which the digest can only know a day later, so it's marked and revisited), `more` / `fewer`
(open lifts), `high` (most lifts or slopes this season), `snow` (fresh ≥ 10 cm), `list` (the resort lists more or
fewer lifts), `new_resort` (first day tracked), and from the lift history `lift_first_open` (a lift running for the
first time this season) and `lift_open` / `lift_closed` for the list on the resort page.

Days before 21 Nov get every event but the lift ones. **Experimental, not public**: not in `api.html` or
`openapi.json`, no JSON Schema in `schema/`, `"experimental": true` in each file, and free to change; the pages are
its only readers. Made public later, once the format has settled.

## The pages: `/today` and `/changes/<date>`

One page, `web/changes.html` with `assets/changes.js` and `assets/changes.css`, at two addresses, drawn in the
browser from `changes/<day>.json` and `json/index.json` (names, regions, today's numbers):

- **`/today`** ("Today" / "Dziś"): always the newest day (`changes/latest.json`). "Updated at 13:40", and before the
  second run "morning report; more at about 13:40". What the afternoon run added is marked (`since`). A link to
  yesterday (`/changes/<yesterday>`).
- **`/changes/<date>`** (`/changes/2026-11-28`, `/pl/changes/2026-11-28`): any earlier day of the season, ← and →
  to the day before and after, a date input for the season; today's date sends to `/today`. A day outside the
  season, or in the future, shows "no data for this day" with a link to `/today`. The path needs a rule like the
  resort pages': Cloudflare serves `changes.html` for `/changes/*` (`_headers`/`wrangler.jsonc`, or a page per day
  written by the build, as `scripts/resorts.mjs` does; to decide in step 4), and `scripts/serve.mjs` the same for
  `npm run dev`.

Both:
- **Filters**: country and region (`?c=at&region=Tyrol`), with the same controls and names as the table's filters
  (`common.js`), and favourites only (the table's star list in `localStorage`).
- **At a glance** (tiles, counts for the filtered set): opened for the season, reopened, closed, lifts opened since
  yesterday (+N, sum of `more` and `fewer`), most fresh snow. Compared with `json/stats.json` for the region's
  totals.
- **Sections**, each a list linking to the resort page (`resortPage()`), hidden when empty:
  1. Opened for the season (biggest first, by lifts open).
  2. Fresh snow (by cm).
  3. First lifts of the season: lift name, type icon (as on the resort page), resort.
  4. More lifts open / season highs.
  5. Reopened; closed (with "closed for the season?" when it's late spring and the resort was open for weeks).
  6. New in LiftRadar (`new_resort`).
- **Map** (later): the day's events as dots on the mini map or MapLibre, by kind.
- Header nav link on every page, `sitemap.xml`, the page's description and Open Graph tags, `npm run check` clean.

## Lift history on the resort page

Loaded with the resort's `history/` file, by `resort.js` and the prerender alike.

- **Change history** gets lift rows under each day that has them: "Giggijoch (gondola) opened", folded into
  "+3 lifts: Giggijoch, Gaislachkogl I, …" when there are many, expandable.
- **Lifts table** (the details list in `resort-lists.js`): "open since 21 Nov" / "closed since 28 Nov" and "days
  open this season" for each lift.
- **Season strip** (optional, nice to have): a row per lift, a cell per day (open / closed / no report), the
  season at a glance, like a GitHub contributions chart. Days before the lift history are blank with a note.
- The note "lift by lift from 21 Nov 2026" wherever it shows, and on `about.html` ("History").

## Steps

1. **Fetcher**: `history/<c>/<id>.lifts.json` each run, its schema, README, tests; the backfill script run once
   (its output goes out with the next run, never pushed to `data` by hand). One PR in liftradar-fetcher.
2. **Site, shared rules**: split `resort-timeline.js` into the rules (pure functions over a history, usable in
   Node) and the drawing; the resort page unchanged; types for the new file (`npm run types`).
3. **Site, digest**: `scripts/changes.mjs` in `scripts/build.mjs` (and `npm run dev`, on request), with a test on
   made-up histories like `worker/mcp.test.js`; `_headers` for `changes/`.
4. **Site, pages**: `changes.html` at `/today` and `/changes/<date>` with its scripts and styles, the routing for
   both (Cloudflare, `serve.mjs`), nav link to `/today`, sitemap (`/today`; the day pages only if prerendered), `biome.json` globals, `i18n/*.json`
   for de/fr/it/pl (`npm run check` lists what's missing), DEVELOPMENT.md ("What's where", a "What's new page"
   section), README's list of pages.
5. **Site, resort page**: lift rows in the timeline, open-since in the lift list, prerender included;
   `about.html` (translated) on the lift history.
6. **Later**: an MCP tool `get_changes` (day, country, region) and `get_resort_history` with lifts, both in
   `api.html`; an Atom feed per country (`changes/<c>.xml`); "Latest changes" on the country and area pages;
   per-day pages prerendered for search engines.

Steps 1 and 2 don't depend on each other; 3 needs 2 (and uses 1 when it's there); 4 needs 3; 5 needs 1 and 2.

## Decided (1 Dec 2026)

- Two pages: `/today` for today's news, `/changes/<date>` for the history of any day.
- The day is Vienna's calendar day; the afternoon run updates that day's entry.
- `changes/` is an experimental API, not public yet.

## Open questions

- Should a lift that goes `open` → `closed` → `open` within a day (morning not yet updated) count? Proposal: no,
  per day as for resorts: a lift is open on a day when any run had it open.
- `/changes/<date>`: one `changes.html` served for every date (drawn in the browser), or a page per day written by
  the build (in the HTML for search engines, about 150 days × 5 languages a season)? Proposal: one page first.
