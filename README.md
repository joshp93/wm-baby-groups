# West Midlands Baby Groups — spike

A map of baby and toddler sessions across the seven West Midlands boroughs.

**This is a spike, not the finished product.** It proves the map, the layout, the
filtering and the export formats against real listings from one Birmingham
source. There is no Firestore and no admin portal yet — see "Not in this spike".

Two datasets, deliberately separate:

- **`data/listings.json`** — the published snapshot, written by `npm run
  snapshot`. Gitignored, because it can contain organiser phone numbers and
  email addresses.
- **`data/demo-listings.json`** — a committed fixture of 36 fictional records,
  used when no snapshot exists. Venues are real places with approximate
  coordinates; sessions, prices and phone numbers are invented, and every
  booking link points at `example.org`.

The site renders the snapshot when present, otherwise the fixture, so a fresh
clone builds without running the pipeline.

If you are a coding agent, read `AGENTS.md` instead — it covers conventions and
the traps in this codebase.

The build plan for everything after this spike is in `docs/PLAN.md`, and the
source research behind it is in `docs/RECON.md`.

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

The review queue is at <https://wm-baby-groups.web.app/admin>. It is a static
page (excluded in `robots.txt`) that talks to callable Cloud Functions in
`europe-west2`; nothing is server-rendered.

- **Sign-in**: Firebase Auth, email/password. Google sign-in needs an OAuth
  client, which is a console toggle; email/password was enabled through the
  Identity Platform API instead.
- **Access**: `config/admins` holds `{ emails: [...] }`. Anyone else gets
  `permission-denied`, whatever their account.
- **Writes**: the admin never touches Firestore directly. Rules deny everything;
  the functions use the Admin SDK and validate every edit against the shared
  schema.
- **Functions**: `whoami`, `queue`, `save`, `review` (approve / reject / reopen),
  `remove`.
- **Every field is visible and editable.** The detail pane shows the record's
  bookkeeping (status, source, id, first/last seen, miss count, review state,
  location precision) alongside editable title, description, venue, address,
  sessions, tags, price, ages, contact and booking link. Tags can be added from
  the vocabulary or typed in by hand, and removed the same way.
- **Edits become overrides**, so the next ingest cannot undo a reviewer's fix.
- **Every mutation writes an `auditLog` entry** with the actor, the before and
  after values.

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

The ingest pipeline is real code now, not a plan. It runs one source through
fetch → extract → geocode → publication gate → store, and reports what changed.

```bash
npx tsx pipeline/run.ts --source=birmingham-forward-steps
npx tsx pipeline/run.ts --source=birmingham-forward-steps --fresh   # ignore cache
npx tsx pipeline/run.ts --list                                      # registered sources
npx tsx pipeline/run.ts --source=sandwell-family-hubs --pages=3     # image sources
npm run snapshot                                                    # publish to the site
```

`--limit=N` caps how many records are written; `--pages=N` caps how many service
pages an image source visits before calling the model.

Output lands in `data/generated/<sourceId>.json` (gitignored) plus a
`.report.json` with counts and per-reason tallies. `npm run snapshot` merges
every generated source, dedupes by id and writes `data/listings.json`, which the
site reads **at build time** — so a rebuild is needed after publishing, unless
you are running `npm run dev`.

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

A second run over unchanged data reports `+0 ~0 -0 135 unchanged`. That is the
property that makes scheduled runs safe.

`firebase-tools` is pinned to 13.x because 15 requires JDK 21; bump it once the
local JDK is upgraded.

Current state against the Birmingham source:

| | |
| --- | --- |
| Extracted | 139 rows |
| Published automatically | 114 (3 flagged: postcode only, no age range) |
| Needs review | 21 (mostly rows listing several time ranges) |
| Skipped | 1 (postcode `B32 2EJ` does not exist any more) |

`docs/PLAN.md` explains the split: code owns fetching, identity, geocoding and
publication; the agent owns interpreting a cell or a flyer. Birmingham runs on
the deterministic reference extractor, which doubles as the agent's baseline.
Sandwell needs a vision model, so its brief exists but its extractor does not.

Agent extraction is wired but unconfigured:

```bash
WM_AGENT_API_KEY=... WM_AGENT_MODEL=... npx tsx pipeline/run.ts \
  --source=birmingham-forward-steps --extractor=agent
```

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

`pipeline/run.ts` exits non-zero when the published count falls by more than 20%
against the previous run, so a broken extractor fails the job instead of quietly
emptying the map. A section that lists no sessions at all is exempt, because
that is a normal gap between programmes. **Alerting is not wired yet**: attach a
Cloud Monitoring alert policy to failed executions of
`wm-baby-groups-pipeline` to be notified.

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
model opens the link, lists clickable items, clicks into details (one call or a
batch, returning only the text each click revealed) and returns the usual record
contract. It is confined to the source's origin, obeys robots.txt, reads up to
24,000 characters of page text and stops after 24 steps. Sources that predate it
keep their specialised extractors (`birmingham-forward-steps`, `agent` for
flyers, `newbeginnings-community`).

The admin app (static, at `/admin`) has three screens: the listings screen, the
source registry (`/admin/sources`) and a create form (`/admin/new`). The queue
shows every listing by default, with a "Needs review" filter and a status badge;
"Add listing" opens the create form. That form applies the same publication gate
as the pipeline: complete records go live immediately, incomplete ones fall into
review. The same screen lists public suggestions; "Use" prefills the form, after
which the reviewer adds the venue and postcode.

The public suggestion form is at `/submit` and links from the map header. It
asks only for title, description, dates and times, web link and tags (from the
existing vocabulary). Submissions land in `submissions` with `status: "pending"`
through an unauthenticated callable with a honeypot and a per-IP limit of five an
hour. Nothing reaches the map without review.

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
| Next.js 16 (App Router) | One app for the public map and, later, the admin portal and its server actions |
| Firebase Hosting (static export) | The public site needs no server: `out/` is plain files on a free CDN, and the KML ships as an asset. App Hosting returns when the admin needs server-side writes |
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
- Filters: free text, day, age band, free only, activity chips. Activity chips
  are OR-ed; everything else is AND-ed.
- Sessions listed by day over a rolling 14-day window, with "Today"/"Tomorrow"
  headings.
- Selecting a pin or a row opens a detail card with the next sessions, address,
  cost, contact (when the source had one), source attribution and a
  "checked N days ago" note.
- Responsive: sidebar + map on desktop, map + in-flow list sheet on mobile.
  The map reflows when the sheet opens instead of hiding behind it.
- Exports: `/api/export.kml` — the "Download for Google Maps" button. 33
  placemarks, importable into Google My Maps.

## Not in this spike

Deliberately absent, in build order:

1. Firestore and the publish job that swaps the snapshot the site reads. The
   schema exists (`lib/schema.ts`) and the pipeline writes a validated file;
   nothing writes to Firestore yet.
2. Sandwell's extractor. The brief is written, the image flyers need a vision
   model, and there is no API key configured.
3. Admin portal, review queue, GDPR delete/export, audit log.
4. Organiser submissions and the "claim this listing" flow.
5. Per-listing pages (`/listing/[id]`) and ICS calendar export.
6. Term-time and school-holiday exceptions — `termTimeOnly` is stored but not
   yet applied to the expanded dates.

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

Milestone M2 in `docs/PLAN.md`: put the generated records behind Firestore,
diff each run against the last, and publish the snapshot the site reads. The
Sandwell vision extractor and the MCP tool surface follow.
