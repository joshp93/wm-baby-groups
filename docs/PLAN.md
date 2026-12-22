# Implementation plan

Status: **living document.** M0–M5 are shipped (see Progress below); the app is
live at <https://wm-baby-groups.web.app>. Current focus is **M6 coverage review**
(53 enabled sources across all seven boroughs, awaiting the next run) and
**M8 source cleanup / evals**. This plan supersedes the earlier per-source
deterministic-scraper design; the recon in `docs/RECON.md` is why.

- [1. What this is](#1-what-this-is)
- [2. Decisions](#2-decisions)
- [3. What the data actually looks like](#3-what-the-data-actually-looks-like)
- [4. Architecture](#4-architecture)
- [5. The boundary: code vs agent](#5-the-boundary-code-vs-agent)
- [6. Tool layer (MCP)](#6-tool-layer-mcp)
- [7. Agent briefs](#7-agent-briefs)
- [8. Identity, dedupe and diffing](#8-identity-dedupe-and-diffing)
- [9. Publication gate](#9-publication-gate)
- [10. Data model](#10-data-model)
- [11. Scheduling](#11-scheduling)
- [12. Review queue and admin](#12-review-queue-and-admin)
- [13. Public site and exports](#13-public-site-and-exports)
- [14. Places: baby-friendly cafés and restaurants](#14-places-baby-friendly-cafés-and-restaurants)
- [15. Source registry](#15-source-registry)
- [16. Legal and ethical posture](#16-legal-and-ethical-posture)
- [17. Milestones](#17-milestones)
- [18. Cost](#18-cost)
- [19. Risks](#19-risks)
- [20. Open questions](#20-open-questions)

## 1. What this is

A map and directory of baby and toddler sessions across the seven West Midlands
boroughs: Birmingham, Coventry, Dudley, Sandwell, Solihull, Walsall and
Wolverhampton.

Public, factual listings only. No scraping of login-walled content, no
Facebook/Instagram groups, no personal data beyond what a source publishes in
the open.

The product's promise is **freshness with provenance**: every record says where
it came from and when it was last checked, and anything that cannot be verified
stays off the map.

## 2. Decisions

| Decision | Choice | Why |
| --- | --- | --- |
| Hosting | Static export on Firebase Hosting; App Hosting for the admin later | The public site has no server requirement, so static is free and simple. The admin needs server-side writes, which is when App Hosting earns its keep |
| Scheduling | GCP only: Cloud Scheduler → Cloud Run Jobs | Same project as Firestore and Hosting; no cross-cloud auth |
| System of record | Firestore | Cheap, no-ops, good enough for ~10k records |
| Public read path | Pre-built snapshot on Hosting CDN, not Firestore reads | Free at any traffic level, cacheable, and the snapshot doubles as the KML source |
| Map | MapLibre + OpenFreeMap | Free, no key, no caching restrictions |
| Extraction | **Agent-first, deterministic plumbing** | Sources are heterogeneous and semi-structured; see §3 |
| Source discovery | Human-curated registry, agent may propose | ToS and public/private judgement should not be delegated |
| Unreadable rows | Emitted as `needs_review`, not dropped | "Found but couldn't read it" is information the queue needs |
| Tagging | Controlled vocabulary, agent may propose additions for human approval | Prevents tag drift across runs |
| Facebook-only groups | Organiser submission flow | Scraping is not viable or permitted |
| Publication | Publish by default; block only what would mislead | Most records need no human; the gate protects the handful that matter |
| Places layer | Google Places for discovery, aggregate signals only, two-signal rule | One review mention is not evidence |

## 3. What the data actually looks like

Two boroughs were examined in detail (`docs/RECON.md`). They are the two
extremes and they justify the architecture.

**Birmingham** — one NHS page (`bhamcommunity.nhs.uk/bfs-hubs`) holding ten
district tables, ~137 stay-and-play rows, columns
`Centre | Age range | Days and times | Contact`. Every row has a postcode.
Deterministic to locate; the ambiguity is inside cells (name and address share
one cell; `Days and times` is free text with inconsistent punctuation).

**Sandwell** — a directory of ~10 service pages, plus a *JPEG flyer* per service
containing the actual schedule. Rotated headings, decorative fonts, light text on
light cards. No deterministic path exists.

Consequences:

1. Per-borough scrapers would mean seven bespoke parsers and seven maintenance
   bills for the same conceptual problem.
2. The hard part is not traversal — both sources are one or two fetches — it is
   interpreting semi-structured content.
3. Where the input is genuinely structured, an agent is a wash. Where it is a
   photograph of a flyer, an agent is the only option.
4. Accuracy will not improve much on easy sources. **Coverage will**, and
   coverage is the product.

## 4. Architecture

```
Cloud Scheduler
      │
      ▼
Cloud Run Job: ingest ─────────────────────────────────────────────┐
      │                                                            │
      ├─ source registry (Firestore)                               │
      ├─ fetch_document()      deterministic: robots, cache, hash  │
      │        └─ raw snapshot → GCS (sha256)                      │
      ├─ agent + source brief  judgement: fields, evidence         │
      ├─ validate()            deterministic: zod schema           │
      ├─ geocode_postcode()    deterministic: postcodes.io         │
      ├─ fingerprint + diff    deterministic: identity, changes    │
      └─ write                 Firestore: draft | needs_review | published
                                                                   │
Cloud Run Job: publish ◄───────────────────────────────────────────┘
      └─ snapshot.json · listings.kml · feed.ics → Firebase Hosting CDN
                                                        │
                                            public site (map, pages)

Cloud Run Job: verify   (nightly)  → link, geocode, bbox, address cross-check
Cloud Run Job: retag    (on vocabulary change) → tags never edited by hand
```

Everything the public reads is a snapshot. Firestore is the workshop; the
snapshot is the shop window.

## 5. The boundary: code vs agent

The single most important design decision. Judgement goes to the agent;
everything with a correct answer stays in code.

| Concern | Owner | Why |
| --- | --- | --- |
| Which sources exist | Human | ToS and public/private calls |
| Fetching, robots, rate limits, caching, hashing | Code | Correctness and politeness are not judgement |
| Pagination and traversal | Code | Must be reproducible |
| Table → rows, HTML → text, images → URLs | Code | Structural parsing is exact and cheap |
| Interpreting a cell or reading a flyer | **Agent** | Genuinely ambiguous |
| Schema validation | Code | Must reject, not negotiate |
| Geocoding | Code | postcodes.io is deterministic |
| Venue matching | Code matches, agent may propose a merge | Avoid silent venue drift |
| Dedupe and stable IDs | Code | Re-runs must diff cleanly |
| Verification against the source | **Agent** | Needs judgement over the original artefact |
| Tag assignment | **Agent**, from a closed vocabulary | Ambiguity is real; vocabulary is not |
| Publication status | Code | Derived from checks, never asserted by a model |
| Building and deploying the snapshot | Code | Nothing to interpret |

Two rules that follow from this table:

- **The agent never loops over the web.** It receives one document, returns
  records, and stops. Traversal is code's job.
- **The agent never asserts publication.** It returns facts, confidence,
  evidence and any doubts. Code converts that into a status, and **publishes by
  default** — see §9. This is not a staging step: a clean record is live on the
  first run with no human involved. The reason it is code's job is that the
  default then cannot drift between runs, models or prompts.

## 6. Tool layer (MCP)

One MCP server, scoped per run. Every tool is deterministic and either succeeds
or refuses loudly.

### `fetch_document`

```ts
fetch_document({ url, sourceId })
  → { docId, sha256, httpStatus, contentType, fetchedAt,
      text, tables: Table[], images: ImageRef[], links: Link[],
      robotsAllowed, fromCache }
```

- Checks `robots.txt` per host before fetching; refuses disallowed paths.
- Honours `crawl-delay` and a per-host rate limit.
- Returns the cached document when `sha256` is unchanged since the last run.
- **Refuses**: URLs requiring authentication, hosts on the login-walled
  blocklist (`facebook.com/groups`, `instagram.com`, `nextdoor.*`), paywalled
  content, and any host not in the source registry. Refusals are logged with a
  reason, not retried.
- Persists the raw body to GCS; the record keeps only `docId`.

### `validate_records`

```ts
validate_records({ sourceId, docId, records })
  → { accepted: Record[], rejected: { record, errors }[] }
```

Validates against the shared zod schema. Rejects unknown fields, impossible
times, missing evidence, and anything asserting `published`.

### `geocode_postcode`

```ts
geocode_postcode({ postcode })
  → { lat, lng, adminDistrict, ward, cached }
```

postcodes.io; cached in Firestore so a postcode is resolved once ever. Refuses
postcodes outside the West Midlands bounding box.

### `resolve_venue`

```ts
resolve_venue({ name, postcode, addressLines })
  → { venueId, match: "exact" | "fuzzy" | "none", candidates }
```

Matches against the venue registry on postcode + name similarity. `fuzzy` and
`none` are surfaced to the agent, which may propose a merge — but a merge is a
reviewer action.

### `find_duplicates`

```ts
find_duplicates({ candidate })
  → { matches: { listingId, score, reason }[] }
```

Fingerprint equality first, then title trigrams within 150 m. Advisory only; the
pipeline decides.

### `qualify_place`

Used only for the places layer (§14), never for sessions.

```ts
qualify_place({ placeId, queries })
  → { placeId, name, address, postcode, geo,
      signals: Signal[], decision: "strong" | "weak" | "none",
      checkedAt }
```

- Reads only aggregate evidence from Google Places: the editorial/generative
  summary and the review summary. Individual reviews are counted, never quoted.
- **Never returns Google's summary text.** It returns a decision plus the
  signal *type* and a confidence. Summary text stays out of our storage and out
  of the UI.
- Enforces the two-signal rule (§14) and refuses to qualify on a single review.
- Refuses any place outside the West Midlands bbox.

### `check_availability`

```ts
check_availability({ url })
  → { reachable, httpStatus, requiresAuth, looksMembersOnly, matchedTerms[] }
```

Cheap heuristics that feed the blocking rule on public availability: 401/403,
`sign in to view`, `members only`, `private group`. Anything positive forces
`needs_review` rather than guessing.

## 7. Agent briefs

One brief per source, versioned with the code, stored in `briefs/<sourceId>.md`.
The brief is the quality lever — more than the model choice.

Structure:

```md
---
sourceId: birmingham-forward-steps
sourceType: html-table
url: https://www.bhamcommunity.nhs.uk/bfs-hubs
scope: "ten 'Stay and Play Centres' district tables only"
notes: "ignore the family-hub directory table"
---

## What you are extracting
Stay-and-play sessions run by children's centres.

## Rules
- Use only text present in the document. Never infer a time, age, venue or price.
- Every field carries an evidence span: the exact substring it came from.
- Return null rather than a guess. Null is a valid answer.
- Split `Centre` into venue name and address. If the split is ambiguous,
  return both and set reviewReason.
- `Days and times` may list several sessions. Return one record per
  day-and-time pair. If the pairing is ambiguous, return one record with
  needsReview and explain.
- Contact details only if printed in the row. Do not look anything up.
- Tags: only from the supplied vocabulary.

## Do not
- Do not follow links.
- Do not merge rows.
- Do not rewrite descriptions; they are verbatim.
```

Output contract per record (in addition to the published shape):

```jsonc
{
  "venueName": "Little Dwellings",
  "addressLines": ["Four Dwellings Primary Academy, Quinton Road West, Quinton"],
  "postcode": "B32 1PJ",
  "recurrence": { "days": ["WE"], "start": "14:00", "end": "15:15" },
  "evidence": {
    "venueName": "Little Dwellings Four Dwellings Primary Academy",
    "postcode": "B32 1PJ",
    "schedule": "Wednesday 2.00 to 3.15"
  },
  "confidence": 0.92,
  "needsReview": false,
  "sourceRef": "table:edgbaston:row:1"
}
```

Rules that make this auditable: no evidence, no record. Confidence below the
threshold on a **blocking** field (venue, schedule, public availability) forces
review; low confidence anywhere else publishes and adds the record to the verify
queue. `sourceRef` ties the record to a row or card so a reviewer can see
exactly what the model saw.

### Evaluation

`eval/<sourceId>/expected.jsonl` — ~50 hand-checked records per source, built
once. `npm run eval` runs the brief against the stored document and reports
field-level precision/recall and the review rate. A brief change that moves
those numbers the wrong way is a regression, not a vibe.

## 8. Identity, dedupe and diffing

Stable identity is what makes weekly runs safe.

- `sourceRef` = `sourceId + document + table/card + row`. Used for evidence and
  review, never as a database key (rows reorder).
- `listingId` = hash of `canonicalVenueId | normalised(title) | weekday |
  startTime`. Stable across runs and across sources, so the same session found
  in two places collides and merges.
- Cross-source merge: fingerprint match, or title similarity ≥ 0.85 within
  150 m with the same weekday and overlapping times. Merged records keep every
  `sourceRef` in `mergedFrom`.
- `canonicalSource`: official provider > council/NHS > aggregator. The winner
  supplies the verbatim description; the others contribute contact details and
  enhance freshness.

Each run writes a diff against the previous run:

```jsonc
{ "runId": "...", "added": 4, "changed": 2, "missing": 1, "unchanged": 133,
  "reviewAdded": 7 }
```

`missing` does not delete. A record is only marked `expired` after **two
consecutive runs** fail to find it, so a transient fetch failure cannot wipe the
map.

## 9. Publication policy

**Publish by default.** A record that extracts cleanly goes live on the first
run, with no human involved. The gate exists to catch the handful of failures
that would send a parent to the wrong place, not to hold everything back.

### Blocking — `needs_review`, withheld from the map

| Condition | Why it blocks |
| --- | --- |
| Cannot be placed inside the West Midlands bbox | A pin in the wrong place is worse than no pin |
| No date or time **and** no contact details | Nothing confirms when it runs and nobody to ask |
| Public availability in doubt — login wall, members-only, ambiguous visibility | Never publish something we are not sure is public |
| Fetch came from an unregistered host or ignored robots | Provenance failure |
| Schema still invalid after one repair attempt | Malformed data must not reach the map |

### Non-blocking — `flagged`, published and queued for later confirmation

| Condition | Result |
| --- | --- |
| Postcode known, street address missing | Publish with `locationPrecision: "postcode"`; the detail card says so |
| No date or time, but a contact is printed | Publish with a visible "date and time not available, contact the organiser" warning |
| Age range missing | Publish with no age band and no age tags |
| Price missing | Publish, "check with the organiser" |
| Contact missing | Publish |
| Description thin or absent | Publish with venue and schedule only |
| Low confidence on a non-critical field | Publish, add to the verify queue |

### The two queues

- **`needs_review`** — blocks publication, requires a human.
- **`flagged`** — `status: "published"` with `flagged: true`. Visible to the
  public, quietly queued for the verifier or a reviewer, corrected in place so a
  fix does not need an outage.

Only `published` records reach the map, the KML and the counts — whether or not
they are flagged. `needs_review`, `expired` and `rejected` never do.

Lifecycle beyond the gate:

| Event | Result |
| --- | --- |
| Two consecutive runs miss the record | `expired` |
| Reviewer rejects | `rejected` (retained for audit) |
| Record returns after being marked expired | restored to `published` |

## 10. Data model

```text
sources/{sourceId}            url, type, licence, cadence, enabled,
                              briefVersion, lastRunAt, stats
documents/{docId}             sourceId, sha256, gcsPath, fetchedAt, httpStatus
listings/{listingId}          kind: "session" | "place", title, description,
                              schedule{} (null for a place), venueId,
                              locationText, price, bookingUrl, sourceUrl,
                              contact{}, tags[], ages{}, facilities[],
                              status, flagged, reviewFlags[], flagReasons[],
                              confidence, locationPrecision,
                              evidence{}, canonicalSource, mergedFrom[],
                              firstSeenAt, lastSeenAt, lastVerifiedAt,
                              deletedAt
venues/{venueId}              name, addressLines, postcode, geo, geohash,
                              placeRefs{}, verifiedAt
tags/{tagId}                  label, group, aliases[], approvedBy
runs/{runId}                  stage, counts, errors, duration, modelVersion
auditLog/{entryId}            actor, action, listingId, before, after, at
```

Review queue is **a query**, not a collection: `status == needs_review`. One
source of truth, no sync bugs. The verify queue is the same idea for
`flagged == true`.

Sessions and places share one collection. A café is a `kind: "place"` record
with a null schedule, which means the map, the KML export, the admin table and
the search all work on it without a second code path. The only branch in the UI
is how it renders: a different pin shape and no "next session" block.

## 11. Scheduling

| Job | Cadence | Work |
| --- | --- | --- |
| `ingest` | weekly | discovery sweep + fetch changed docs + extract |
| `verify` | nightly | link check, geocode re-check, address cross-check |
| `publish` | after ingest/verify | rebuild snapshot, deploy |
| `retag` | on vocabulary change | re-apply tags to the whole dataset |

Every job writes a `runs/{runId}` document and exits non-zero on failure.
Alerting: notify if `published` count drops >20% in one run, or if a run finds
zero records for a source that previously had some.

The agent is given one document per call. Concurrency is per-source, capped, so
a single bad source cannot starve the run.

## 12. Review queue and admin

Firebase Auth (Google), `admin` custom claim, App Check. All writes go through
callable functions with the shared schema — Firestore rules deny direct client
writes.

Screens:

- **Queue**: one card per `needs_review` record, with the original artefact
  beside the extracted fields and the evidence spans highlighted.
- **Diff**: added / changed / missing for the latest run.
- **Table**: filter by borough, source, status, tag; bulk approve.
- **Record**: edit, merge venues, set canonical source, hard delete.
- **Submissions**: organiser submissions and the magic-link claim flow.

GDPR operations, all audited: export a record as JSON, hard delete with snapshot
rebuild, and a takedown that expires immediately.

## 13. Public site and exports

The Next.js app already consumes exactly the snapshot shape
(`data/listings.json`). The publish job writes that same file plus:

- `listings.kml` — the "Download for Google Maps" layer.
- `feed.ics` — one subscription per listing and per venue (later).
- Per-listing pages at `/listing/[id]` for SEO.
- A `/whats-on/[borough]` page per borough.

Snapshot is immutable and content-hashed; the deploy swaps it atomically.

## 14. Places: baby-friendly cafés and restaurants

A second record type: venues rather than sessions. A place qualifies when it is
**explicitly** baby-friendly, not when one review happens to mention a highchair.

### What counts as evidence

| Signal | Weight | Notes |
| --- | --- | --- |
| The venue's own site or public bio says so | Strong | The only signal that needs no corroboration |
| Google's aggregate review summary or editorial summary states it | Strong | Aggregate, not a single review |
| OSM tags: `changing_table=yes`, `highchair=yes`, `kids_area=yes`, `baby_feeding=yes` | Strong | Free, storable, ODbL |
| Three or more independent reviews mention nappies, highchairs or buggy space | Supporting | Never sufficient alone |

**Rule: two independent signals from different sources, at least one of them
strong.** A single comment is not a listing. An explicit negative — "no
highchairs", "not child friendly" — excludes the place whatever else is found.
Reviews older than two years do not count.

### The Google constraint

Google's Maps Platform terms allow a `place_id` to be stored indefinitely but
restrict caching of other Places content (roughly 30 days) and impose attribution
and display requirements. So:

- Store `place_id`, our own decision and `checkedAt` — never the summary text,
  never a review quote, never a reviewer's name.
- Refresh monthly. If Google's signal disappears and no independent signal
  remains, the flag goes with it.
- Show "as seen on Google Maps · checked <date>" with a link out.
- Where OSM or the venue's own site supplies the fact, the record survives
  without Google at all.

Places API is billed per SKU and the review/summary fields sit in the higher
tiers, so this is the first part of the pipeline with a real per-run cost. It
runs monthly, not weekly, behind a hard budget guard.

### Data and display

- Same `listings` collection, `kind: "place"`, null schedule.
- Distinct pin shape, a Sessions / Places toggle, and a "Baby-friendly café"
  chip.
- The KML gets a second `<Folder>`, so Google My Maps shows it as a toggleable
  layer.
- The detail card shows the facilities found, the evidence type and the link
  out — not a reviewer's words.

### Coverage expectation

Start with Places Text Search per borough ("baby friendly cafe", "soft play
cafe", "changing facilities"), qualify what comes back, and expect a few dozen
per borough rather than hundreds.

## 15. Source registry

| Borough | Primary source | Type | Status |
| --- | --- | --- | --- |
| Birmingham | Forward Steps (`bhamcommunity.nhs.uk/bfs-hubs`) | HTML tables | Recon done |
| Sandwell | Family Hubs (`sandwellfamilyhubs.com/services`) | Service pages + JPEG flyers | Recon done |
| Coventry | TBD | TBD | Not checked |
| Dudley | TBD | TBD | Not checked |
| Solihull | TBD | TBD | Not checked |
| Walsall | TBD | TBD | Not checked |
| Wolverhampton | TBD | TBD | Not checked |

Secondary sources across all boroughs: local library rhyme times, leisure centre
swim sessions, franchise class pages (Baby Sensory, Water Babies, Tumble Tots),
NCT branches. National aggregators only if their terms allow it.

Cross-borough sources, not tied to a single council:

| Source | Use | Status |
| --- | --- | --- |
| OSM Overpass | Venues, playgrounds, cafés with `changing_table` / `highchair` / `kids_area` tags | Ready — free, storable (ODbL) |
| Google Places | Discovering cafés and restaurants, then aggregate qualification only | Needs an API key, a budget guard, and monthly cadence |

## 16. Legal and ethical posture

- **Public only.** No authenticated content, no private groups, no
  "friends-only" posts. The fetch tool enforces this.
- **robots.txt and crawl-delay honoured**, one polite pass per source.
- **No Meta scraping** at all. Facebook-only groups are reached through the
  organiser submission flow.
- **Verbatim copy**, short factual extracts, attribution and a canonical link on
  every record. No mirroring of whole pages.
- **Contact details only when printed on the source.** No enrichment.
- **Copyright and database right**: extract facts, link to origin, honour
  takedowns within 48 hours. OSM-derived venue data stays separable (ODbL).
- **UK GDPR**: legitimate-interests assessment, retention rules (raw snapshots
  90 days, rejected records purged, expired listings 12 months), erasure that
  also rebuilds the snapshot, cookieless analytics, ICO registration, DPIA.
- **No images or identifying details of children**, ever.

## 17. Milestones

| # | Milestone | Effort | Done when |
| --- | --- | --- | --- |
| M0 | UI spike | S | **Complete** — map, filters, KML, responsive layout |
| M1 | Tool layer, schema, briefs, Birmingham + Sandwell extraction | M | Both sources produce records that pass validation; golden sets exist; review rate measured |
| M2 | Firestore, diffing, publish job, snapshot deploy | M | A re-run six days later produces a clean diff with no false churn |
| M3 | Review queue and admin | M | A reviewer can fix a Sandwell flyer record without touching the database |
| M4 | Verifier agent | M | Link rot and wrong-address injection are caught in a seeded test |
| M5 | Tagger and vocabulary | S–M | Every published record has ≥1 tag or none, with evidence |
| M6 | Remaining five boroughs | M total | Coverage table per borough with review rates |
| M7 | Organiser submissions and claims | M | A group can add and update itself without human mediation |
| M8 | Scheduling, monitoring, budgets | S | Unattended weekly run for a month with no silent failure |
| M9 | Launch hardening | M | SEO pages, ICS, accessibility pass, privacy notice, ICO registration |
| M10 | Places: baby-friendly cafés | M | Every published place has two independent signals; Google content is never stored |

M1 and M2 together are the critical path; everything after is additive.

### Progress

- **M0 complete** — map, layout, filters, KML and responsive layout.
- **M1 shipped, browser-agent first.** `lib/schema.ts` is the single contract;
  the deterministic layer owns robots parsing, cached fetch/content hashes,
  geocoding, stable ids, the publication gate and cost estimation. The
  **browser agent** (`pipeline/agent-browser.ts`) is the default extractor for
  new sources: Playwright + tool calls (`open_url`, `click_item`, `click_items`,
  `view_image`, `read_page`), hidden-text filtering, lazy-load scrolling,
  form-control items, link snapshots including result-card header links, Ionic
  listing cards, embedded timetable/booking-widget frame text (whitespace
  normalised, frame URLs not directly openable) and safe interaction with
  booking forms/timetables (tabs, category/age choices, date selectors, "More
  info"/"Select"/"Tickets") while refusing controls that book, reserve,
  confirm, pay, check out, register, complete, continue or submit; batched
  clicks auto-return after navigating detail pages and capture the detail text.
  Booking links may be opened for missing details (source first, robots checked,
  checkout/payment/login paths blocked, max four external opens, no personal
  details, no booking/purchase actions). It runs on DeepSeek `deepseek-flash`
  at `https://api.deepseek.com/v1`; cost is recorded per run from peak/off-peak
  token rates. Outstanding: golden-set eval harness and MCP transport.
- **M2 complete** — `Store` interface with JSON-file and Firestore backends,
  overrides/review preservation, two-miss expiry with restore, per-run diffs,
  snapshot publishing from the store.
- **M3 shipped, with follow-ups.** Firestore + deny-all rules, static export on
  Firebase Hosting (<https://wm-baby-groups.web.app>), email/password admin
  auth and `config/admins`. Admin has three screens: Listings (`/admin` — all
  records, needs-review filter, shared list filters, source filter/deep link,
  stored review reasons, source selector, address/postcode autocomplete to fill
  fields, optional free-text booking links, manual create, submissions inbox),
  Sources (`/admin/sources` — CRUD, descriptions as agent hints, manual run,
  recent runs with cost/tokens, log links and Published deep links) and New
  record (`/admin/new`). Every mutation is audited; edits become overrides.
  Public `/submit` suggestion form (with venue/address/postcode fields, honeypot
  and per-IP limit) is live. Outstanding: Google sign-in (OAuth client in
  console), diff view, organiser claim/self-service update flow.
- **M4 shipped** — `pipeline/verify.ts` checks source URL + postcode within
  500 m; flags on one failure, withholds for review after three, restores on
  pass; runs recorded in `verifyRuns`.
- **M5 shipped** — deterministic vocabulary tagging from approved tags in
  `lib/tags.ts` (including `Breastfeeding support`) plus factual tags (Free,
  Booking required, Term time only); evidence-based.
- **M6 in progress — all seven boroughs now have dedicated sources.** As of
  22 Dec 2026: 53 enabled sources (50 browser-agent, 1 deterministic
  Birmingham, 1 agent flyer, 1 specialised New Beginnings) plus 6 disabled
  sources documented in the registry. 212 listings were published across
  **4 boroughs** on the last run — Birmingham 165, Sandwell 43, Walsall 3,
  Solihull 1; 26 needs review. Dedicated sources added and probed for the five
  under-covered boroughs: Coventry Family Hubs Stay Together Play Together (9
  sessions) and Bump, Baby and Beyond / Baby and Me (8), Dudley Family Hubs
  What's On (18), Wolverhampton Family Hubs Stay & Plays on Eequ (6), Walsall
  Family Hubs newsletter PDF (65), Solihull Family Hubs monthly timetable PDFs
  (37), plus additional providers: Baby Sensory
  Sutton Coldfield/Coventry/Dudley/Solihull/Walsall, Toddler Sense Walsall,
  Music Bugs Halesowen, Better Dudley Libraries Rhyme Time, Tumble Tots
  Stourbridge (ClassForKids), Hartbeeps Wolverhampton, Sing & Sign Coventry &
  Kenilworth, and Walsall Libraries Rhyme Time events. Later additions probed
  22 Dec: babyballet Halesowen/Kidderminster/Stourbridge/Birmingham West (19
  records, Dudley/Birmingham venues only) and babyballet Stratford/Knowle/
  Solihull (10 records, Solihull venues only) via embedded timetable frames;
  The Bridge House, Stourbridge on Bookaby (5 classes with term and PAYG
  prices and every weekday slot); NCT Walsall and NCT Wolverhampton (source
  descriptions copied verbatim from NCT Sutton Coldfield — Walsall currently
  lists no events; Wolverhampton branch pages yield local support groups);
  Solihull Spydus libraries events (added by the owner); Wolverhampton
  Libraries (checks the What's On and Libraries pages, currently adult-only so
  returns no records, assumes free unless stated). Browser-agent sources can
  read linked PDFs via `pdfjs-dist`. Blocked and left disabled in the registry:
  Tots Play x5 (bookthatin.com `robots.txt` disallows `/BookingWidget`) and WIN
  Playgroups (Cloudflare security verification blocks service pages after the
  first load, so no postcodes/times can be read). Coventry Rocks remains a dud
  (directory with no schedules). Next nightly run publishes; then review
  review-rates per borough.
- **M7 partial** — public submission form + admin inbox + manual add shipped;
  organiser claims / self-service updates outstanding.
- **M8 shipped, including alerting.** Pipeline container on Cloud Run Jobs
  (`wm-baby-groups-pipeline`, 4 GiB/2 vCPU, 5-way concurrency, 60-min timeout,
  `max-retries=1`) runs nightly at **05:00 Europe/London** (off-peak year-round)
  via Cloud Scheduler: ingest → verify → publish to the data bucket. Deterministic
  failures are logged as `failed, not retried` without retrying; transient
  failures exit non-zero for a retry; per-source >20% drop anomalies and
  records-to-none drops are reported. Run cost/duration are stored (plus the
  Cloud Run execution name on new runs). Alerting wired: email notification
  channel to the project owner; a log-based alert policy on each run's
  `WM_ALERT` summary (one notification per flagged run with execution, affected
  sources and reasons, no recovery email), plus failed Cloud Run job execution
  alerts. The admin Runs page (`/admin/runs`) lists all runs paginated at 30,
  grouped by date, with all-time spend, average cost per source run and per
  all-runs invocation, text search and ordering. Outstanding: review/cleanup
  of dead or noisy sources and golden-set evals.
- **M9 not started** — SEO per-listing pages, ICS export, accessibility,
  privacy notice/DPIA/ICO registration, retention/takedown jobs.
- **M10 not started** — baby-friendly places layer.

Other shipped details worth remembering: `schedule.slots` / `slotsByDay` and
monthly recurrence (`FREQ=MONTHLY;BYDAY=2FR` / `BYMONTHDAY=N`); slots and
`durationMins` may omit the end when a source prints only a start time (UI and
KML then show just the start); contextual title rules for thin row labels
(“Sing & Sign Babes”, “Baby Sensory 1.30 Class”); day/time consolidation;
48-month age cap; `bookingUrl` accepts URLs or free text such as
“Pay on arrival”; address autocomplete is proxied through `geocodeAddress`
(Photon + Nominatim fallback) to avoid CORS, with postcodes.io for postcodes;
map detail popup scrolls within viewport; Recent runs totals show estimated
token cost (compute not included).

## 18. Cost

| Item | Monthly |
| --- | --- |
| Firebase Hosting, Firestore, Auth | £0 (free tier) |
| Cloud Run Jobs + Scheduler | £1–3 |
| Model tokens (7 boroughs, weekly) | £2–8 |
| Google Places (monthly sweep) | £1–4, budget-capped |
| postcodes.io / web fonts / tiles | £0 |
| Domain | ~£1 |
| **Infrastructure total** | **under £20** |

The honest cost is **reviewer attention**, not compute. The design's job is to
keep the review queue small and high-signal.

## 19. Risks

| Risk | Mitigation |
| --- | --- |
| Agent output drifts week to week | Stable IDs + diffing; `unchanged` is the default state |
| Confident transcription errors (image flyers) | Evidence spans, confidence threshold, verifier sees the original artefact |
| Review queue becomes unmanageable | Review rate is a tracked metric per source; a source that cannot get below ~20% gets narrowed or dropped |
| Venue drift (`St Mary's Hall` in three places) | Venue registry, fuzzy match surfaced to reviewer, merges are human actions |
| Source redesign breaks extraction | Golden set catches it on the next run; brief update is a versioned change |
| Terms of service change | Source registry records licence and review date; fetch tool refuses unregistered hosts |
| Caching Google Places content | Store `place_id` and our own decision only, refresh monthly, never persist summaries or reviews |
| A place is wrongly qualified as baby-friendly | Two independent signals, explicit negatives exclude, reviewer can unflag |
| Source postcodes are mistyped or stale | Positional repair for lookalikes, postcodes.io validation, unresolved postcodes reported rather than guessed |
| Copyright complaint | Verbatim excerpts only, attribution, 48h takedown path |

## 20. Open questions

1. **Do places share the main layer?** Proposed: yes, with a Sessions / Places
   toggle and distinct pins, so a parent looking for "somewhere to go now" sees
   both.
2. **Coventry, Dudley, Solihull, Walsall, Wolverhampton** — shape unknown. If
   most are image sources, the review tooling (M3) moves ahead of breadth (M6).
2. **Model choice** — pin per source type, record `modelVersion` on every
   record so retagging and re-extraction are reproducible.
3. **Review rate tolerance** — what fraction of `needs_review` is acceptable
   before a source is reconsidered? Proposed: 20% sustained.
4. **Aggregator terms** — Happity/Hoop/Netmums permissible use still unverified
   (`needs_review` on the registry).
5. **Duplicate ownership** — when two sources describe the same session, which
   description wins? Proposed: canonical source order, with the loser's contact
   details merged in.
