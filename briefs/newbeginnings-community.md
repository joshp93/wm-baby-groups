---
sourceId: newbeginnings-community
sourceType: directory
url: https://www.newbeginningscommunity.co.uk/under-5-s-sessions
scope: "one page of prose; each session states day, time, ages, cost and venue"
notes: "independent family hub in Smethwick; venue address and postcode are in the page footer"
---

# What you are extracting

Weekly under-5 sessions at New Beginnings Community, St Mark's Community Hall,
Thimblemill Road, Smethwick B67 6LP. The page presents each session as a block:
a heading, then `When`, `Who`, `Cost`, `Location` and `Booking` lines, then a
short description.

# Rules

- Return one record per session block, including the Sandwell Changes
  programme ones. The pipeline removes those by name, so keep the heading
  exactly as printed, parenthetical included.
- `title` is the session heading exactly as printed, including any
  parenthetical, e.g. `Little Chefs (Sandwell Changes Programme)`.
- The `When` line gives a weekday and a time range, e.g.
  `Mondays, 10.00am – 11.00am (term time)`. Return the day as an RRULE code
  (`MO`, `TU`, `WE`, `TH`, `FR`, `SA`, `SU`) and the times as 24-hour `HH:MM`.
- `(term time)` on the `When` line means `termTimeOnly: true`.
- The blocks name the venue as "New Beginnings Community, St Mark's Community
  Hall, Smethwick". Use `venueName: "St Mark's Community Hall"`,
  `addressLines: ["Thimblemill Road", "Smethwick"]` and the postcode printed in
  the page footer, `B67 6LP`.
- Take `ages` from the `Who` line when it states a range: `up to 2 years` is
  0–24 months, `up to 5 years` is 0–60, `birth to 1 year` is 0–12,
  `12 months to 5 years` is 12–60. Leave it null only when the line names an
  audience without a range.
- Put the `Cost` block into `price.label` exactly as printed, and set
  `price.isFree` only when it says Free.
- `description` is the prose under the block, verbatim and unedited.
- `bookingUrl` is `https://sandwellchanges.co.uk/section/changes-activities`
  when the block says booking is required through the Changes programme;
  otherwise leave it out.
- Confidence is 0.9+ only when every field is unambiguous.

# Do not

- Do not drop the Sandwell Changes programme sessions yourself; the pipeline
  does that deterministically.
- Do not attempt to correct the printed `10.00am – 11.00pm` on Little Chefs;
  that session is discarded downstream.
- Do not guess a postcode, an age range or a time that is not printed.
- Do not carry a session from another page or from an earlier run.
