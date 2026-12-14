# Source recon

Field notes from checking what Birmingham and Sandwell actually publish.
Recorded so the architecture is justified by evidence rather than assumption.
Re-check before the source registry is finalised — council sites change.

Method: public pages only, one request per URL, no query-string traversal, no
authenticated content. Raw bodies not retained.

## Birmingham

### Dead end: the council site

`birmingham.gov.uk/fis` returns 200 but is a signpost page — no activity
listings. Its content points to Forward Steps, the Local Offer, Family Hubs and
"Bring it on Brum".

`robots.txt`:

```
User-agent: *
Disallow: /images
Disallow: /javascript
Disallow: /jadu
Disallow: /blogAdmin
Disallow: /preview
Disallow: /search
Disallow: /site_search
Disallow: /site/scripts/search_results.php
```

So the council's own search is off limits. `sitemap.xml` is 6.6 MB and usable
for discovery, but there is nothing to discover here.

### The real source: Forward Steps

`bhamforwardsteps.co.uk` redirects to `bhamcommunity.nhs.uk/bfs` (Birmingham
Community Healthcare NHS Trust). The activity data lives on one page:
`/bfs-hubs`.

Structure:

- **Table 1** — 10 districts, each listing its family hubs and children's
  centres with address, postcode, phone, email and a Facebook handle. 16 centre
  email addresses.
- **Tables 2–11** — one per district (Edgbaston, Erdington, Hall Green, Hodge
  Hill, Ladywood, Northfield, Perry Barr, Selly Oak, Sutton Coldfield, Yardley),
  headed `Stay and Play Centres: <district>`. 137 data rows total.
- Columns: `Centre | Age range | Days and times | Contact`.

Observed facts: 11 `<table>` elements, 158 `<tr>`, 158 postcode-like strings
(144 unique) — postcodes are effectively universal.

Robots (`www.bhamcommunity.nhs.uk/robots.txt`):

```
User-agent: *
crawl-delay: 10
Disallow: /*?*
Disallow: /*/day-*/month-*/year-*
Disallow: /page-1*
Disallow: /download/doc
```

One static path is all that is needed, so the crawl-delay and the query-string
ban cost nothing.

### Data quality issues

- **Name and address share a cell**, but the split is in the markup: each
  `Centre` cell is two `<p>` elements — the group name, then the venue and
  address. Flattening the cell to a single line loses that split, which is why
  `toText()` now preserves block boundaries as newlines.
- **`Days and times` is free text and inconsistent**: `Wednesday 2.00 to 3.15`,
  `Friday 10.00 to 11.30`, `Tuesday, Thursday 10.00 to 11.30, 1.00 to 2:30`.
  Dots instead of colons, no leading zeros, and two time formats in one cell.
- Age range sometimes blank; contact sometimes phone + email in one cell, often
  blank.
- **Postcodes are mistyped in the source**: Cyrillic lookalikes pasted from a
  document (`B18 4АН`), the letter `O` where a zero belongs (`B44 OEW`), and at
  least one postcode that postcodes.io no longer recognises (`B32 2EJ`, a
  terminated code). Positional repair plus postcodes.io validation is what makes
  these visible instead of silent.
- **No stated licence.** Facts + attribution + link, as planned.

## Sandwell

### Layer 1: `fis.sandwell.gov.uk`

`sandwell.gov.uk/fis` redirects to a dedicated FIS subsite. It is a Jadu
directory, but a **childcare provider** search — categories are
`Childcare Type | Location | Schools | Vacancies`, and keywords are required. It
indexes nurseries and childminders, not activities. Not a source for groups.

No `robots.txt` (404), so no published restrictions. Politeness still applies.

### Layer 2: `sandwellfamilyhubs.com/services/`

A real filterable directory: category (Courses / Services / Sessions),
parent-journey stage, postcode search, paginated. 15 entries across 2 pages, of
which 5 are hub address pages — roughly **10 service types** (`Baby Club`,
`Baby Massage`, `Changes Antenatal`, `Breastfeeding Drop-in`, …).

Each service page gives a description and an age range. **No day or time
appears in the HTML.**

### Layer 3: the timetable is a JPEG

Every service page links a designed flyer:

- `https://www.sandwellfamilyhubs.com/upload/Baby%20Club%2026.jpg` (261 KB)
- `https://www.sandwellfamilyhubs.com/upload/sessions/Baby massage.jpg`

The Baby Club flyer contains: day headings as rotated yellow pills (Monday to
Thursday), one card per day with hub name, town, postcode and time
(`Rowley Family Hub, Dudley Road, B65 8JY, 10 - 11am`), some cards holding two
venues, and mixed time formats (`11 - 12noon`, `1.30 - 2.30pm`).

Hubs observed: Rowley (B65 8JY), Oldbury (DY4 7SD), Smethwick (B66 3PX),
West Bromwich Central (B70 9EZ), Tipton (DY4 0TB), Wednesbury (WS10 0JG).

Postcodes are printed on the flyer, which is what makes geocoding and
venue cross-checking viable despite the image source.

### Layer 4: New Beginnings Community (independent hub, Smethwick)

`newbeginningscommunity.co.uk` is an independent family hub and a Sandwell
Family Hub "spoke" at St Mark's Community Hall, Thimblemill Road, Smethwick
B67 6LP (postcodes.io: Sandwell / Smethwick). It is **not** in the Family Hubs
`/services/` catalogue — the Family Hubs site only carries a partner page with
an address and contact, no timetable — so the flyer crawler never reaches it.
The `?googsrc=` parameter is a campaign tag; the canonical page is
`/under-5-s-sessions`.

`robots.txt` allows everything except lightbox query strings, gallery partials
and PetalBot. `Crawl-delay: 10` applies only to DotBot and AhrefsBot. A Wix
sitemap index lists 18 pages.

Schedules are **plain text**, all on `/under-5-s-sessions`:

| Session | When | Ages | Cost |
| --- | --- | --- | --- |
| Little Fish Baby & Toddler Group | Thursdays 10.00am – 12.00pm, term time | up to 5 years | £2.50 per child over 6 months, £1 under 6 months, £1 extra sibling |
| Baby and Parent Session | Mondays 10.00am – 11.00am, term time | up to 2 years | Free, no booking |
| Little Chefs (Sandwell Changes) | Mondays 10.00am – 11.00pm | 12 months – 5 years | Free, booking required |
| Baby & Me (Sandwell Changes) | Mondays 11.30am – 12.30pm, term time | up to 2 years | Free, booking required |
| Sensory Play for Babies (Sandwell Changes) | Tuesdays 10.00am – 11.00am | birth – 1 year | Free, booking required |
| Messy Play (Sandwell Changes) | Wednesdays 10.00am – 11.00am | birth – 4 years | Free, booking required |

Every session prints the venue as "New Beginnings Community, St Mark's
Community Hall, Smethwick"; the postcode appears in the footer and on
`/copy-of-under-5-s-sessions`, which repeats Little Fish with slightly different
price wording. `/events` and `/book-online` are empty ("Nothing to book right
now"); `/inquiry-services-page` is unused template copy.

Data quality notes:

- `Little Chefs` is printed as `10.00am – 11.00pm`, a thirteen-hour slot. Record
  it as printed and flag it; do not silently correct it to 11.00am.
- Four sessions are "Sandwell Changes Programme" and book through
  `sandwellchanges.co.uk/section/changes-activities`, the portal already
  scraped. The weekly pattern here and a dated one-off row there produce
  different ids, so the same session can appear twice.
- Times are prose with dots (`10.00am`) and en dashes, not tables, and term-time
  only is stated in brackets after the day.

Extraction: one page, server-rendered Wix HTML (~5.4 KB of text), no timetable
images and no PDFs. An agent brief over the page body fits; a table parser has
nothing to parse.

## Conclusions

1. **Neither borough publishes a feed, API or open dataset.**
2. The two boroughs are opposites: clean HTML tables vs photographed flyers.
3. Traversal is trivial in both; the difficulty is interpreting content.
4. Venue identity stays manageable: 16 centres in Birmingham, 6 hubs in
   Sandwell, postcodes present in both.
5. Expect the remaining five boroughs to be prose-and-PDF sources, not
   structured data. Treat any structured source as a bonus.
6. A deterministic-only pipeline leaves at least one known source with no
   viable implementation, which is why the plan is agent-first with
   deterministic plumbing.
7. Coverage is not only borough sites: independent hubs publish the clearest
   schedules of any source seen so far. New Beginnings Community in Smethwick
   lists six sessions with day, time, ages, price and postcode in plain text,
   with no image or PDF in sight.
