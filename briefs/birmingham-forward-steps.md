---
sourceId: birmingham-forward-steps
sourceType: html-table
url: https://www.bhamcommunity.nhs.uk/bfs-hubs
scope: "the ten 'Stay and Play Centres' district tables"
notes: "the first table is a family-hub directory, not sessions — ignore it"
---

# What you are extracting

Stay-and-play sessions run by children's centres across Birmingham's districts.
Each table row is one venue running one or more weekly sessions.

The columns are:

| Column | Contains |
| --- | --- |
| Centre | Venue name **and** street address **and** postcode, with no delimiter |
| Age range | e.g. `0 to 4`, `0 to 5`, sometimes blank |
| Days and times | Free text, e.g. `Wednesday 2.00 to 3.15` |
| Contact | Phone and email run together, often blank |

# Rules

- Use only text present in the row. Never infer a time, an age, a venue or a
  price.
- Return `null` rather than a guess. Null is a valid answer.
- Every field you return carries an evidence string: the exact text you read it
  from. If you cannot quote it, do not return it.
- Split the `Centre` cell into venue name, address lines and postcode. The
  postcode is the last postcode in the cell. Put the name before the address; if
  the boundary is genuinely unclear, choose the most likely split and say so in
  `reviewReasons`.
- The `Days and times` cell may hold more than one time range. If a row lists
  several ranges and several days, the pairing is not knowable: return one
  record per range, all with `needsReview: true` and the reason
  `schedule pairing unclear`.
- Times use dots and no leading zeros (`2.00 to 3.15`, `1.00 to 2:30`). Return
  24-hour `HH:MM`. Times without am/pm below 8 are afternoon.
- If the cell says "term time", set `termTimeOnly: true`.
- Contact details only if printed in the row. Do not look anything up.
- Set `title` to `Stay and Play` — it is the source's own name for the activity.
- Leave `description` empty. There is no description on the page and you must
  not write one.

# Tags

Return an empty tag list. Tags are applied later from an approved vocabulary.

# Do not

- Do not follow links.
- Do not merge rows, even when two rows name the same venue.
- Do not translate "0 to 4" into anything other than 0–48 months.
- Do not correct spelling in venue names.
