---
sourceId: sandwell-family-hubs
sourceType: image-flyer
url: https://www.sandwellfamilyhubs.com/services/
scope: "one flyer per service; the schedule lives only in the image"
notes: "pages carry the description and age range; the JPEG carries the timetable"
---

# What you are extracting

Weekly sessions across six Sandwell family hubs: Rowley, Oldbury, Smethwick,
West Bromwich Central, Tipton and Wednesbury.

Each timetable flyer is a designed image. The layout is not consistent: day
headings are rotated pills, a single day card may hold two venues, and times are
written in several styles (`10 - 11am`, `11 - 12noon`, `1.30 - 2.30pm`).

# Rules

- Read the image. Do not guess at text you cannot see clearly.
- One record per venue per day. If a day card holds two venues, return two
  records.
- Return the hub name, town, postcode and time exactly as printed.
- The postcode on the card is the only reliable way to place the venue; if it is
  unreadable, return the record with `needsReview: true` and do not invent one.
- Times: return 24-hour `HH:MM`. `11 - 12noon` is 11:00–12:00. `1 - 2pm` is
  13:00–14:00. `1.30 - 2.30pm` is 13:30–14:30.
- If a card's time is ambiguous or partially obscured, return your best reading
  and set `needsReview: true` with the reason.
- Take `description` and `ages` from the service page text, not the flyer, and
  only if they are present there.
- Price is usually in the page prose, not on the flyer: "free sessions",
  "£2 per family", "donations welcome". Put the source's own wording in
  `price.label` and set `price.isFree` only when it says it is free.
- Confidence is your own estimate: 0.9+ only when the text is crisp and
  unambiguous.

# Tags

Return an empty tag list. Tags are applied later from an approved vocabulary.

# Do not

- Do not infer a session that is not printed.
- Do not carry a session from one flyer onto another.
- Do not "tidy" venue names: `West Bromwich Central Family Hub` stays as written.

