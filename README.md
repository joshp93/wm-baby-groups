# West Midlands Baby Groups

A map of baby and toddler sessions across the seven West Midlands boroughs,
live at <https://wm-baby-groups.web.app>.

Production runs on Firebase Hosting (static Next.js export), Firestore as the
system of record, callable Cloud Functions for the admin portal and public
submissions, and a nightly Cloud Run Jobs pipeline driven by a Playwright
browser agent. The public site fetches a published JSON snapshot from
`gs://wm-baby-groups-data` at runtime, so publishing listings does not require
a site rebuild.

Two datasets, deliberately separate:

- **Published snapshot** — `listings.json` and `listings.kml` in
  `gs://wm-baby-groups-data`, written by `pipeline/publish.ts --upload`.
  `data/listings.json` is the same snapshot written locally; it is gitignored
  because it can contain organiser phone numbers and email addresses.
- **`data/demo-listings.json`** — a committed fixture of 36 fictional records,
  used when no local snapshot exists. Venues are real places with approximate
  coordinates; sessions, prices and phone numbers are invented, and every
  booking link points at `example.org`.

If you are a coding agent, read `AGENTS.md` instead — it covers conventions and
the traps in this codebase.

The build plan is in `docs/PLAN.md`, and the source research behind it is in
`docs/RECON.md`.

## Run it

```bash
npm install
npm run dev     # http://localhost:3000
```

```bash
npm run build && npm start   # exports to out/ and serves it
```

Deployed at <https://wm-baby-groups.web.app>.

```bash
npm run deploy        # build + hosting + functions + rules
npm run publish:data  # publish the snapshot + KML to the data bucket
```

The site is a static shell that **fetches its data at runtime** from
`gs://wm-baby-groups-data` (public read, CORS for the site origin). Publishing
new listings is therefore an object upload, not a rebuild:

```bash
npx tsx pipeline/publish.ts --upload --store=firestore --project=wm-baby-groups
```

`npm run snapshot` writes the same files locally without uploading, which is what
`npm run dev` and previews read.

The project is `wm-baby-groups` (see `.firebaserc`). Firestore lives in
`europe-west2`, and `firestore.rules` denies all client access — the site reads a
static snapshot, and only the Admin SDK writes.

## Admin

The admin portal is at <https://wm-baby-groups.web.app/admin>. It is a static
client app (excluded in `robots.txt`) that talks to callable Cloud Functions in
`europe-west2`; nothing is server-rendered.

- **Sign-in**: Firebase Auth, email/password. Google sign-in still needs an
  OAuth client in the console.
- **Access**: `config/admins` holds `{ emails: [...] }`. Anyone else gets
  `permission-denied`, whatever their account.
- **Writes**: the admin never touches Firestore directly. Rules deny everything;
  the functions use the Admin SDK and validate every edit against the shared
  schema.
- **Functions**: `whoami`, `queue`, `save`, `review` (approve / reject / reopen),
  `remove`, `listSources`, `saveSource`, `removeSource`, `recentRuns`, `listRuns`,
  `triggerRun`, `createListing`, `submitListing`, `listSubmissions`,
  `dismissSubmission`, `geocodeAddress`.
- **Listings (`/admin`)**: every listing by default with a "Needs review"
  filter, stored review reasons, the shared map filters (free text, weekday or
  specific date, start-time range, age, free only, activity tags) and a source filter (also deep-linked via
  `?sourceId=…`). The detail pane exposes all editable fields, including a
  source selector (existing sources or Manual entry), address/postcode search
  that auto-fills venue/address/postcode, optional free-text booking links and
  sessions/tags. Tags can be added from the vocabulary or typed/removed.
- **Sources (`/admin/sources`)**: add/edit/enable/remove sources; source
  descriptions become the browser agent's instructions. Run all sources or one
  source manually; recent runs show duration, token/cost estimates, a link to
  the source's cloud logs, and Published counts linking to that source's
  filtered listings.
- **Runs (`/admin/runs`)**: all recorded source runs, paginated at 30 and
  grouped by date; all-time spend, average cost per source run and average
  cost per all-runs invocation; text filter across source, run id, execution
  and date; ordering by date (newest/oldest) and within each date by source,
  cost, duration or published count; the same Cloud Logging and published-list
  links as Recent runs.
- **New record (`/admin/new`)**: manual creation with the same address search,
  source dropdown and publication gate as ingest, plus the public-submission
  inbox for converting suggestions.
- **Edits become overrides**, so the next ingest cannot undo a reviewer's fix.
  Changing a listing's source updates its `sourceId`, `sourceName` and
  `sourceUrl` and writes a `source.change` audit entry.
- **Every mutation writes an `auditLog` entry** with the actor, the before and
  after values.

`config/admins` and the public `/submit` form use the same callable backend;
the public form collects title, description, dates/times, venue/address/
postcode (with address autocomplete), web link and tags, with a honeypot and
per-IP rate limit (five/hour). Submissions wait in `submissions` with
`status: "pending"` until reviewed.

`functions/src/schema.ts` is generated from `lib/schema.ts` at build time, so
there is still one definition of a record.

Useful scripts:

| Script | What it does |
| --- | --- |
| `npm run typecheck` | `tsc --noEmit` |
| `npm run lint` | ESLint |
| `npm test` | Pipeline unit tests (node:test via tsx) |
| `npm run ingest` | Runs a source through the pipeline (see below) |
| `npm run snapshot` | Writes the snapshot locally (no upload) |
| `npm run publish:data` | Writes and uploads the snapshot + KML to the data bucket |
| `npm run deploy` | Build and deploy hosting, functions and rules |
| `npm run emulators` | Firestore emulator on :8080 |
| `npm run visual` | Playwright screenshots of desktop/mobile into `TEMP/opencode/wm-shots` |

`predev` and `prebuild` copy two MapLibre worker files into `public/vendor/`.
That is not optional — see "MapLibre worker" below.

## Pipeline

The ingest pipeline runs one source through fetch → extract → geocode →
publication gate → store, and reports what changed.

```bash
npx tsx pipeline/run.ts --source=birmingham-forward-steps --store=firestore --project=wm-baby-groups
npx tsx pipeline/run.ts --source=birmingham-forward-steps --fresh   # ignore cache
npx tsx pipeline/sources-cli.ts --list                             # registered sources
npm run snapshot                                                    # write local snapshot
npm run publish:data                                                # write + upload snapshot
```

`--limit=N` caps how many records are written; `--pages=N` caps how many service
pages an image source visits before calling the model.

Reports are written to `data/generated/<sourceId>.report.json` with counts and
per-reason tallies. In production the Firestore store is canonical; `npm run
publish:data` writes the validated snapshot and KML to the data bucket.

Records are tagged during ingest, from the approved vocabulary in `lib/tags.ts`
plus the source's own category label. The list shows one row per listing with
its schedule; sessions are expanded only in the detail card and the map.

`npm run snapshot` also writes `public/listings.kml` as part of `prebuild`, so the
"Download for Google Maps" button always reflects the active snapshot — including
a fresh clone running on the fixture.

### Store and diffing

Runs are incremental. Each one reads the store first, then:

- **adds** records it has not seen,
- **updates** existing ones and reports which fields changed,
- **preserves human edits** (`overrides`) and review decisions (`approved` /
  `rejected`) — an extractor cannot overwrite them,
- marks a record **expired** only after two consecutive runs miss it, and
  restores it if it reappears.

Two backends behind one interface:

| `--store=` | Where | Use |
| --- | --- | --- |
| `file` (default) | `.cache/store.json` | local runs and tests, no dependencies |
| `firestore` | Firestore | the emulator, or a real project |

```bash
# local, nothing to install
npx tsx pipeline/run.ts --source=birmingham-forward-steps

# against the Firestore emulator
npm run emulators
FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 npx tsx pipeline/run.ts \
  --source=birmingham-forward-steps --store=firestore

npm run snapshot        # publish from whichever store
```

A second run over unchanged data reports `+0 ~0 -0 … unchanged`. That is the
property that makes scheduled runs safe.

`firebase-tools` is pinned to 13.x because 15 requires JDK 21; bump it once the
local JDK is upgraded.

Current production state (22 Dec 2026):

| | |
| --- | --- |
| Enabled sources | 53 (50 browser-agent, 3 specialised), plus 6 disabled because the site blocks automated access; new coverage sources await the next run |
| Published listings | 212 (from the last run) |
| Boroughs published so far | Birmingham 165, Sandwell 43, Walsall 3, Solihull 1 |
| Needs review | 26 |
| Boroughs with sources | All 7 — Birmingham 15, Coventry 4, Dudley 7, Sandwell 11, Solihull 5, Walsall 5, Wolverhampton 4 (+2 unassigned specialist sources) |

`docs/PLAN.md` explains the split: code owns fetching, identity, geocoding,
publication and the safety guards; the agent owns interpreting pages, posters
and booking links. The browser agent is the default extractor for new sources,
configured via `WM_AGENT_BASE_URL` / `WM_AGENT_MODEL` / `WM_AGENT_API_KEY`
(production currently uses DeepSeek `deepseek-flash` at
`https://api.deepseek.com/v1`), with per-run token cost estimates.

## Verification

`npm run verify` re-checks every published record:

- the source URL still responds (once per source, not per record)
- the postcode still resolves, and the stored coordinates are within 500 m of it

A pass refreshes `lastVerifiedAt` and clears any verification flags. A single
failure only flags the record; **three consecutive failures** move it to
`needs_review`, and a pass after that restores it. Every run writes a summary to
`verifyRuns` for monitoring.

```bash
npx tsx pipeline/verify.ts --store=firestore --project=wm-baby-groups
npx tsx pipeline/verify.ts --dry-run --store=firestore --project=wm-baby-groups
```

## Scheduled runs

The pipeline runs nightly on Cloud Run Jobs, triggered by Cloud Scheduler at
05:00 Europe/London (off-peak for the model provider year-round). Each run
ingests, verifies, then publishes to the data bucket — no site deploy involved.

| Piece | Name |
| --- | --- |
| Image | `europe-west2-docker.pkg.dev/wm-baby-groups/pipeline/pipeline` |
| Job | `wm-baby-groups-pipeline` (service account `pipeline-runner`) |
| Trigger | `wm-baby-groups-nightly` (Cloud Scheduler, 05:00) |

```bash
# rebuild after changing the pipeline
gcloud builds submit --tag=europe-west2-docker.pkg.dev/wm-baby-groups/pipeline/pipeline:latest .
gcloud run jobs update wm-baby-groups-pipeline --image=europe-west2-docker.pkg.dev/wm-baby-groups/pipeline/pipeline:latest --region=europe-west2

# run it now and watch
gcloud scheduler jobs run wm-baby-groups-nightly --location=europe-west2
gcloud run jobs executions list --job=wm-baby-groups-pipeline --region=europe-west2 --limit=3
```

Per-source published counts dropping by more than 20% against that source's
previous run are reported as anomalies. Deterministic failures (robots block,
invalid model output, anomalies, 4xx) are reported as `failed, not retried`;
transient failures (timeouts, 429/5xx, unhandled errors) fail the execution so
Cloud Run retries it up to `max-retries=1`. Cloud Monitoring email alerts (to
the project owner) are configured for failed executions plus source failures,
anomalies and sources that drop from records to nothing in a run. The
source/anomaly alert is a log-based alert: each run's `WM_ALERT` summary line
sends one notification containing the Cloud Run execution name, the affected
source ids and the per-source reason (failure message or published count
before/after), with no separate recovery email.

Sources live in the `sources` collection, not in code. Admins add, edit, disable
and remove them at `/admin/sources`; each one is a web link plus a description
the agent uses as its instructions. The nightly job asks Firestore which sources
are enabled:

```bash
npx tsx pipeline/sources-cli.ts --list        # id, enabled, extractor, url
npx tsx pipeline/sources-cli.ts --list-enabled
```

An empty collection is seeded from `pipeline/sources.ts` on the first run, so a
fresh project still starts with the built-in registry. `WM_SOURCES` remains as a
space-separated override when you want one ad-hoc run; otherwise the job runs
everything enabled in the database. The admin page also has "Run all sources"
and a per-source "Run", which start the Cloud Run job on demand.

New sources are read by the **browser agent** (`pipeline/agent-browser.ts`): the
model opens the link, lists clickable items (rows, cards including Ionic
listing cards, result-card links, tabs, buttons, radio labels, submit
controls), can click in batches (returning only the text each click revealed;
when a click navigates to a detail page it captures that page's text and
returns to the list before the next item), scrolls lazy content, hides
`opacity: 0` overlays, reads embedded timetable/booking-widget frames as
"Embedded content from ..." sections (whitespace-normalised, with frame URLs
not directly openable), views poster images via `view_image`, extracts text
from linked PDF timetables (via `pdfjs-dist`), and reads a list of page links
including external booking pages. It is confined to the source origin for
normal navigation, obeys `robots.txt`, reads up to 24,000 characters of page
text (64,000 char tool result cap) and stops after 24 steps. It may interact
safely with booking forms and timetables (tabs, category/age choices, date
selectors, "More info", "Show details", "Select", "Tickets") and open listed
booking links for missing details, while refusing controls that would book,
reserve, confirm, pay, check out, register, complete, continue or submit, and
never entering personal details. External pages still have per-origin robots
checks, checkout/payment/login path blocking and a max of four external opens.
Sources that predate it keep their specialised extractors
(`birmingham-forward-steps`, `agent` for flyers, `newbeginnings-community`).
Slots may carry only a start time when the source prints no end time or
duration (`end` and `durationMins` are omitted; the UI and KML show the start
only), and titles must include printed programme/stage context when a row
label alone would be meaningless away from the source page (for example "Sing
& Sign Babes" rather than "Babes").

The admin app (static, at `/admin`) has four screens: the listings screen, the
source registry (`/admin/sources`), the runs browser (`/admin/runs`) and a
create form (`/admin/new`). Listings
shows every record by default with a "Needs review" filter, status badges, shared
list filters and a source filter; "Add listing" opens the create form. That form
applies the same publication gate as the pipeline: complete records go live
immediately, incomplete ones fall into review. The same screen lists public
suggestions; "Use" prefills the form (including any submitted venue/address/
postcode).

The public suggestion form is at `/submit` and links from the map header. It
collects title, description, dates and times, venue/address/postcode (with
address/postcode autocomplete that can also be filled manually), web link and
tags (from the existing vocabulary). Submissions land in `submissions` with
`status: "pending"` through an unauthenticated callable with a honeypot and a
per-IP limit of five an hour. Nothing reaches the map without review.

"Run all sources" in `/admin/sources` (or "Run" on one source) starts the Cloud
Run job through a callable, so data can be refreshed on demand; the callable uses
the job's `:run` API with `roles/run.developer` granted to the functions service
account.

Ingest runs sources concurrently, five at a time (`WM_CONCURRENCY`), then verify
and publish run once against the settled store. Concurrency does not change model
spend — the same calls and tokens — and the container memory is 4 GiB because
each browser source launches its own Chromium; that, not the model, is the limit.
Runs log one prefixed line per source (`[source-id] …`).

Rebuild and re-pin the image after changing pipeline code; the job keeps running
whatever digest it points at, which is the usual reason a container run
disagrees with a local one:

```bash
gcloud builds submit --tag=europe-west2-docker.pkg.dev/wm-baby-groups/pipeline/pipeline:latest .
gcloud run jobs update wm-baby-groups-pipeline --region=europe-west2 \
  --image=$(gcloud artifacts docker images describe \
    europe-west2-docker.pkg.dev/wm-baby-groups/pipeline/pipeline:latest \
    --format='value(image_summary.fully_qualified_digest)')
```

A **£15 monthly budget with alerts at 50%, 90% and 100%** covers the project, so
nightly model spend cannot run away unnoticed.

## Stack and why

| Choice | Reason |
| --- | --- |
| Next.js 16 (App Router, static export) | Public map, admin portal and submission form all ship as static files; all writes go through callable functions |
| Firebase Hosting | `out/` is plain files on a free CDN; the KML ships as an asset |
| Firestore + callable Cloud Functions | System of record and the only write path; rules deny direct client access |
| Cloud Run Jobs + Scheduler | Nightly pipeline container; Chromium for the browser agent |
| MapLibre GL JS + OpenFreeMap tiles | Genuinely free: no key, no view cap, commercial use allowed. No ToS restriction on caching, unlike Google Maps Platform |
| Tailwind CSS v4 | Fast to iterate on the responsive layout |
| `rrule` | Expands `FREQ=WEEKLY;BYDAY=WE` into real session dates |

MapLibre is loaded dynamically inside an effect, so the server bundle never
touches `window`.

## Data contract

`data/listings.json` is the important artifact. It is the denormalised snapshot
shape the publish job will produce, and `lib/types.ts` documents it.

```jsonc
{
  "id": "bham-library-baby-rhymetime",
  "title": "Baby Rhymetime",
  "description": "Songs, rhymes and a short story ...",   // verbatim from the source
  "schedule": {
    "kind": "recurring",                 // or "oneoff"
    "rrule": "FREQ=WEEKLY;BYDAY=WE",     // RFC 5545, no DTSTART line
    "dtstart": "2026-01-07T10:00",       // Europe/London wall clock, no offset
    "durationMins": 45,
    "timezone": "Europe/London",
    "termTimeOnly": true
  },
  "venue": {
    "name": "Birmingham Central Library",
    "addressLines": ["Centenary Square, Broad Street"],
    "postcode": "B1 2ND",
    "borough": "Birmingham",
    "lat": 52.4796,
    "lng": -1.9086
  },
  "price": { "label": "Free", "isFree": true },
  "bookingUrl": "https://example.org/book/x",
  "sourceUrl": "https://www.birmingham.gov.uk/libraries",
  "sourceName": "Birmingham Libraries",
  "contact": { "phone": "0121 303 4511" },   // only if present on the source
  "tags": ["Rhyme time", "0-6 months", "Free", "Drop-in"],
  "ages": { "minMonths": 0, "maxMonths": 24 },
  "status": "published",                      // published | needs_review | expired
  "lastVerifiedAt": "2026-12-04"
}
```

Two details worth keeping:

- **Wall-clock times.** `dtstart` is stored without an offset and interpreted as
  UTC internally. 10:00 reads as 10:00 all year, with no DST arithmetic. The
  `timezone` field carries the real zone for the eventual ICS export.
- **`status` gates publication.** Records in `needs_review` and `expired` are
  excluded from the map, the Google Maps layer and the counts, but counted in the sidebar
  footer so withheld records are visible rather than silently dropped.

## What works

- Map with clustered pins, colour-coded by activity type, expanding on click.
- Filters: on desktop a full-width bar sits above the results list and map
  (mobile keeps the scrollable sheet), ordered address → day/date → free text
  → start-time range. The combined day/date box accepts day names/abbreviations
  to add weekdays, several date formats (e.g. `22/12/2026`, `2026-12-22`,
  `22 Dec`) or the calendar picker for one exact date (which replaces weekday
  filters). Address/postcode autocomplete uses Photon via a server-side proxy
  with Nominatim fallback plus postcodes.io, with a 1–20 mile radius and
  visible radius circle/centre on the map. Free only is the first chip,
  followed by age band and activity chips. Selected weekdays and activity
  chips are OR-ed; everything else is AND-ed. The result count sits in the
  footer after the results, before the withheld-for-review count.
- Sessions listed by day over a rolling 14-day window, with "Today"/"Tomorrow"
  headings; selecting a row opens a scrollable detail card. When several
  listings share the same map point, clicking it opens a chooser listing their
  titles before showing the full detail card.
- Detail card with next sessions, address, cost, contact (when printed), source
  attribution, optional booking URL or free-text booking note and "checked N
  days ago".
- Responsive: sidebar + map on desktop, map + in-flow list sheet on mobile.
  The map reflows when the sheet opens instead of hiding behind it.
- KML download for Google Maps, generated from the published snapshot.

## Outstanding

In build order:

1. **M6**: run the 53 enabled sources (including the new Coventry, Dudley,
   Solihull, Walsall and Wolverhampton coverage) and review coverage and
   review rates per borough. Blocked and documented in the registry: Tots Play
   x5 (BookThatIn `robots.txt` disallows `/BookingWidget`) and WIN Playgroups
   (Cloudflare security verification blocks service pages); babyballet works
   through the embedded Thinksmart timetable frames on the allowed school pages.
2. **M8 follow-up**: source cleanup and review-rate review; golden-set
   evaluation harness for agent extraction.
3. **M3/M7**: Google sign-in, admin diff view, organiser claims/self-service
   updates.
4. **M9**: per-listing SEO pages, ICS calendar export, accessibility/DPIA/
   privacy notice/ICO registration, retention/takedown jobs.
5. **M10**: baby-friendly places layer (two independent signals, no stored
   Google content).
6. Applied term-time/school-holiday exceptions (currently `termTimeOnly` is
   stored and displayed, not yet applied to expanded dates).

## Gotchas found during the spike

**MapLibre worker.** MapLibre v6 resolves its source-processing worker from
`import.meta.url`. Under Turbopack that points at a chunk directory with no worker
in it, so no tiles render and the console shows "Worker failed to load". The fix,
already wired up: copy `maplibre-gl-worker.mjs` and `maplibre-gl-shared.mjs` into
`public/vendor/maplibre-gl/` (both files, same directory — the worker imports the
shared module by relative path) and call `setWorkerUrl()` before creating the map.

**Next 16 cache components.** `export const dynamic = "force-dynamic"` is rejected
when cache components are enabled. The API routes call `await connection()` from
`next/server` instead.

**Portrait framing.** Fitting a wide region into a tall phone viewport zooms out
until half of Staffordshire is on screen. `fitToData()` widens the latitude span to
match the container's aspect ratio (corrected by `1/cos(lat)` for Mercator), so the
region fills the width and the extra space is vertical.

**MapLibre resize.** Resizing keeps the north-west corner steady in v6, which moved
the centre when the sheet opened. The resize observer restores the previous centre.

## Next step

Run the nightly pipeline with the 53 enabled sources and review **M6**
coverage and review rates across the seven boroughs (Coventry, Dudley,
Solihull, Walsall and Wolverhampton gained dedicated sources). See
`docs/PLAN.md` for the full milestones and progress log.
