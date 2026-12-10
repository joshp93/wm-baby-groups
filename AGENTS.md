<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->

---

# Working in this repository

## What this is

A map of baby and toddler sessions across the seven West Midlands boroughs.

It is at **spike stage**: the UI is built and driven by a hardcoded snapshot in
`data/listings.json`. There is no Firestore, no scraping pipeline, no admin
portal and no authentication yet. Those are the next phases; do not assume they
exist.

Read `docs/PLAN.md` before changing pipeline behaviour — it defines the split
between deterministic code and agent judgement, which is deliberate. The source
research behind it is in `docs/RECON.md`.

The demo listings are **fictional**. Venues are real places with approximate
coordinates; sessions, prices and phone numbers are invented, and booking links
point at `example.org`. Never treat them as real data, and never add real
listings to that file — the pipeline will write the snapshot instead.

## Commands

```bash
npm run dev        # http://localhost:3000
npm run build      # prebuild copies MapLibre worker assets
npm start
npm run lint
npm run typecheck
npm test           # pipeline unit tests
npm run visual     # Playwright screenshots; needs the app on :3000 and Chrome
npx tsx pipeline/run.ts --source=birmingham-forward-steps
```

`npm run visual` writes PNGs to `%TEMP%/opencode/wm-shots` and prints session
counts plus KML assertions. It is the fastest way to check a layout change.

## Where things live

| Path | Responsibility |
| --- | --- |
| `app/page.tsx` | Page shell and header (server component) |
| `app/api/export.kml/route.ts` | "Download for Google Maps" KML export |
| `components/map-app.tsx` | Owns filter and selection state, desktop/mobile layout |
| `components/map-canvas.tsx` | MapLibre lifecycle, sources, layers, map events |
| `components/filter-bar.tsx` | Search, day, age, free and activity filters |
| `components/occurrence-list.tsx` | Sessions grouped by day |
| `components/listing-card.tsx` | One session row |
| `components/listing-detail.tsx` | Detail card for a selected listing |
| `lib/types.ts` | **The data contract.** Authoritative |
| `lib/schedule.ts` | RRULE expansion and human-readable schedule text |
| `lib/listings.ts` | Load, filter, sort and format sessions |
| `lib/geojson.ts` | Collapses occurrences to one pin per listing |
| `lib/kml.ts` | KML document builder |
| `lib/tags.ts` | Controlled tag vocabulary and pin colours |
| `lib/use-mounted.ts` | Keeps date-dependent UI out of prerendered HTML |
| `lib/schema.ts` | **The published record contract** (zod). Types derive from it |
| `lib/snapshot.ts` | Loads the snapshot from disk at build time (KML, previews) |
| `lib/snapshot-format.ts` | Validates the published payload; builds the data URLs |
| `data/demo-listings.json` | Committed fixture: 36 fictional records |
| `data/listings.json` | Published snapshot. Gitignored — may hold contact details |
| `pipeline/` | Ingest: fetch, extract, geocode, gate, report |
| `pipeline/verify.ts` | Re-checks published records against their source |
| `pipeline/entrypoint.sh` | What the scheduled Cloud Run Job runs |
| `Dockerfile` | Pipeline image (no website) |
| `pipeline/store/` | Persistence: merge, expiry, file and Firestore backends |
| `pipeline/run.ts` | CLI that runs one source end to end |
| `pipeline/extract/` | Per-source extractors (`birmingham.ts` is the reference) |
| `briefs/` | Agent briefs, one per source |
| `firebase.json` | Hosting + Firestore + Functions config for `wm-baby-groups` |
| `firestore.rules` | Deny-all: clients never read or write Firestore |
| `functions/` | Callable Cloud Functions: the only write path for admin |
| `functions/src/schema.ts` | Generated from `lib/schema.ts` at build — never edit |
| `app/admin/` | Static review queue page, talks to the callables |
| `config/admins` (Firestore) | `{ emails: [...] }` allowlist |
| `scripts/copy-maplibre-worker.mjs` | Required build step (see gotchas) |

## Rules that matter

**Times are wall-clock.** `schedule.dtstart` is stored as `2026-01-07T10:00`
with no offset, and parsed as if it were UTC so the clock face never shifts with
DST. Every formatter must pass `timeZone: "UTC"`. Do not "fix" this by
converting to a real zone; the ICS export is where the zone gets applied.

**Status gates publication.** Anything that is not `published` must stay off the
map, out of the KML and out of the result count. It should still appear in the
withheld count in the sidebar footer. If you add a new surface, apply the same
rule.

**Publication is derived, never asserted.** `pipeline/publication.ts` is the only
place that decides a status. The policy is publish by default and block only
what would mislead: unplaceable, unschedulable, or not certainly public.
Incomplete records publish and are flagged instead.

**Generated output is not source.** `data/generated/`, `data/listings.json` and
`.cache/` are pipeline outputs and are gitignored. Never hand-edit them; change
the extractor or the brief. The snapshot is gitignored because it can contain
organiser phone numbers and email addresses — do not "fix" that by committing it.

**The public app is a static export.** `next.config.ts` sets
`output: "export"` and builds to `out/`. There are no API routes and no server
actions there; the KML is a static asset written by `npm run snapshot`. Anything
needing a server belongs in the admin app, and means moving to App Hosting.

**Human decisions outrank the extractor.** `pipeline/store/merge.ts` is the only
place that resolves `overrides` and `review.status`. A rejected record stays
rejected, an approved one stays published, and neither is expired by a missed
run. Do not re-derive status anywhere else.

**Admin writes go through Cloud Functions.** `firestore.rules` denies all client
access by design. Adding an admin feature means adding a callable in
`functions/src/index.ts`, not a client write. The functions' schema is generated
from `lib/schema.ts` at build time, so change the app's copy and rebuild.

**Schedules can hold several sessions a day, and different times per day.**
`schedule.slots` covers days that share times (10:00–12:00 and 13:00–14:30);
`schedule.slotsByDay` covers days that differ (Wed 13:00–14:00 but Thu
12:30–14:30) and wins when present. Expansion, the schedule text, the admin
editor and the KML output all have to read both; `dtstart` and `durationMins`
only describe the first slot. Anything still overlapping after parsing is a
parsing failure and goes to review, not to the map.

**An undated listing is only publishable with a contact.** No schedule is a
warning on the site, not a review item, unless there is also no phone or email —
that combination blocks.

**Tags come from `lib/tags.ts`.** Do not invent tag strings in data or
components; add them to the vocabulary so the tagger and the UI stay in step.

**Verbatim copy.** Descriptions are taken from the source listing, not written by
the app. Do not paraphrase them in the UI.

**API routes and cache components.** Next 16 has cache components enabled, so
`export const dynamic = "force-dynamic"` fails the build. Call
`await connection()` from `next/server` inside the handler instead.

**MapLibre is client-only.** The library is imported inside an effect, never at
module scope. `setWorkerUrl()` must be called before the first `Map` is
constructed.

**Styling.** Tailwind v4 with the stone/teal palette in `app/globals.css`. The app
is light-mode only; the generated dark-mode media query was removed on purpose.

## Gotchas

1. **MapLibre worker.** v6 resolves its worker from `import.meta.url`, which under
   Turbopack points at a chunk directory with no worker in it — tiles silently
   fail to render. `scripts/copy-maplibre-worker.mjs` copies
   `maplibre-gl-worker.mjs` and `maplibre-gl-shared.mjs` to
   `public/vendor/maplibre-gl/` (both, same directory), and `map-canvas.tsx`
   points `setWorkerUrl()` at it. This runs in `predev`/`prebuild`.
2. **Portrait framing.** Fitting a wide region into a tall viewport zooms out to
   half of Staffordshire. `fitToData()` widens the latitude span to match the
   container aspect, corrected by `1/cos(lat)` for Mercator.
3. **Resize loses the centre.** MapLibre keeps the north-west corner steady on
   resize, so the resize observer saves and restores the centre.
4. **ESLint** ignores `public/vendor/**` because those are minified vendor files.
5. **`cacheComponents` cannot be combined with `output: "export"`.** Static
   export wins for the public app, so that flag is off. Re-enable it only with a
   server-rendered build.

## Change checklist

1. `npm run lint && npm run typecheck && npm run build`
2. `npm run visual`, then look at the screenshots — layout regressions here are
   invisible to type checking.
3. Leave the working tree unstaged unless asked to commit.
