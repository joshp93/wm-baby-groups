#!/bin/sh
set -eu

: "${WM_PROJECT_ID:?WM_PROJECT_ID must be set}"

# Space-separated; defaults to Birmingham only so a new source has to be turned
# on deliberately.
SOURCES="${WM_SOURCES:-birmingham-forward-steps}"

for SOURCE in $SOURCES; do
  echo "ingest: $SOURCE"
  npx tsx pipeline/run.ts --source="$SOURCE" --store=firestore --project="$WM_PROJECT_ID"
done

echo "verify"
npx tsx pipeline/verify.ts --store=firestore --project="$WM_PROJECT_ID"

echo "publish"
npx tsx pipeline/publish.ts --upload --store=firestore --project="$WM_PROJECT_ID"
